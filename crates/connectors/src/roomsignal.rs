//! Listening rooms over the internet, the meeting (`docs/rooms.md` › Over the internet): the listener's WebRTC offer and
//! the host's answer, each sealed with a key from the room's id and code, swapped once through public Nostr relays.
//! Ephemeral events (relays pass them on, never keep them), tagged with a hash of the room's id, signed with a key made
//! for each meeting. The relays see that tag, both public addresses and the times; never the id, the code, an offer,
//! songs, names or reactions. The room's own wire (SPAKE2 on the code, sealed frames) then runs inside the data channel.

use anyhow::{Result, anyhow, bail};
use base64::Engine;
use base64::engine::general_purpose::STANDARD as B64;
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{ChaCha20Poly1305, Nonce};
use futures_util::{SinkExt, StreamExt};
use k256::schnorr::SigningKey;
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncWrite};
use tokio::time::{Instant, timeout_at};
use tokio_tungstenite::WebSocketStream;
use tokio_tungstenite::tungstenite::Message;

/// The public relays both sides use (the owner's choice, 2026-11-07).
pub const RELAYS: [&str; 2] = ["relay.damus.io", "nos.lol"];
/// An ephemeral kind (20000-29999): relays forward it to whoever listens, store nothing.
const KIND: u64 = 25_473;
/// A relay is reached by then, its handshakes included: one that takes the connection and says nothing holds up neither
/// the other relay nor the room.
const REACHED: Duration = Duration::from_secs(10);
/// A listener waits this long for the host's answer.
pub const WAIT: Duration = Duration::from_secs(30);
/// An offer or answer larger than this is not one (an SDP is a few KB).
const MAX: usize = 16 * 1024;
/// A relay quiet this long is pinged: some close an idle connection, and a host listens for hours.
const QUIET: Duration = Duration::from_secs(30);
/// How far behind the host's clock a listener's may be (seconds): PCs set theirs now and then, not always.
const SKEW: u64 = 15 * 60;

/// What both sides know: the room's random id (16 hex) and its 6-digit code (the invite link carries both).
#[derive(Debug, Clone)]
pub struct Invite {
    pub id: String,
    pub code: String,
}

impl Invite {
    /// What the relays see of the room: a hash of its id, never the id.
    pub fn tag(&self) -> String {
        hex::encode(&Sha256::new().chain_update(b"legato-room-tag-v1").chain_update(self.id.as_bytes()).finalize()[..16])
    }

    fn cipher(&self) -> ChaCha20Poly1305 {
        let key = Sha256::new().chain_update(b"legato-room-offer-v1").chain_update(self.id.as_bytes()).chain_update(b"\0").chain_update(self.code.as_bytes()).finalize();
        ChaCha20Poly1305::new_from_slice(&key[..]).expect("32 bytes")
    }

    /// A random nonce then the sealed text, in base64; `what` (offer or answer) bound in, so one can't pass for the other.
    fn seal(&self, what: &[u8], plain: &str) -> String {
        let n: [u8; 12] = rand::random();
        let sealed = self.cipher().encrypt(&Nonce::from(n), chacha20poly1305::aead::Payload { msg: plain.as_bytes(), aad: what }).expect("seal");
        B64.encode([&n[..], &sealed].concat())
    }

    /// None: not sealed with this room's id and code (another room, a wrong code, noise).
    fn open(&self, what: &[u8], text: &str) -> Option<String> {
        let raw = B64.decode(text).ok()?;
        if raw.len() < 12 || raw.len() > MAX + 28 {
            return None;
        }
        let (n, sealed) = raw.split_at(12);
        let n: [u8; 12] = n.try_into().ok()?;
        String::from_utf8(self.cipher().decrypt(&Nonce::from(n), chacha20poly1305::aead::Payload { msg: sealed, aad: what }).ok()?).ok()
    }
}

/// A signed Nostr event (NIP-01): id = SHA-256 of [0, pubkey, created_at, kind, tags, content], sig = BIP-340 on the id.
fn event(key: &SigningKey, created_at: u64, tags: Value, content: &str) -> Value {
    let pubkey = hex::encode(key.verifying_key().to_bytes());
    let id: [u8; 32] = Sha256::digest(json!([0, pubkey, created_at, KIND, tags, content]).to_string().as_bytes()).into();
    let sig = key.sign_raw(&id, &rand::random()).expect("sign");
    json!({ "id": hex::encode(id), "pubkey": pubkey, "created_at": created_at, "kind": KIND, "tags": tags, "content": content, "sig": hex::encode(sig.to_bytes()) })
}

fn new_key() -> SigningKey {
    loop {
        if let Ok(k) = SigningKey::from_bytes(&rand::random::<[u8; 32]>().into()) {
            return k;
        }
    }
}

fn now_s() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs())
}

/// One relay connection, its messages as JSON arrays.
pub struct Relay<S> {
    ws: WebSocketStream<S>,
    quiet: Duration,
}

/// The relay said no (`OK` false, `CLOSED`): the meeting ends there, never tried elsewhere sooner.
#[derive(Debug)]
pub struct Refused(pub String);

impl std::fmt::Display for Refused {
    fn fmt(&self, f: &mut std::fmt::Formatter) -> std::fmt::Result {
        write!(f, "The relay refused: {}", self.0)
    }
}

impl std::error::Error for Refused {}

/// A relay over wss: its name noted (Settings › Privacy) and resolved like every host the app reaches, TLS on rustls with
/// Mozilla's roots (every platform).
pub async fn connect(host: &str) -> Result<Relay<tokio_rustls::client::TlsStream<tokio::net::TcpStream>>> {
    music_core::netlog::note(host, music_core::netlog::Via::App, false);
    reach(host, (host, 443), REACHED).await
}

async fn reach(host: &str, address: impl tokio::net::ToSocketAddrs, limit: Duration) -> Result<Relay<tokio_rustls::client::TlsStream<tokio::net::TcpStream>>> {
    tokio::time::timeout(limit, shake_hands(host, address)).await.map_err(|_| anyhow!("Unreachable"))?
}

async fn shake_hands(host: &str, address: impl tokio::net::ToSocketAddrs) -> Result<Relay<tokio_rustls::client::TlsStream<tokio::net::TcpStream>>> {
    let tcp = tokio::net::TcpStream::connect(address).await?;
    let roots = rustls::RootCertStore::from_iter(webpki_roots::TLS_SERVER_ROOTS.iter().cloned());
    let config = rustls::ClientConfig::builder_with_provider(std::sync::Arc::new(rustls::crypto::ring::default_provider()))
        .with_safe_default_protocol_versions()?
        .with_root_certificates(roots)
        .with_no_client_auth();
    let name = rustls::pki_types::ServerName::try_from(host.to_string())?;
    let tls = tokio_rustls::TlsConnector::from(std::sync::Arc::new(config)).connect(name, tcp).await?;
    Relay::over(tls, host).await
}

impl<S: AsyncRead + AsyncWrite + Unpin> Relay<S> {
    /// Over a stream already open (TLS to the relay, or a test's socket).
    pub async fn over(stream: S, host: &str) -> Result<Relay<S>> {
        let (ws, _) = tokio_tungstenite::client_async(format!("wss://{host}/"), stream).await?;
        Ok(Relay { ws, quiet: QUIET })
    }

    async fn send(&mut self, v: Value) -> Result<()> {
        Ok(self.ws.send(Message::Text(v.to_string().into())).await?)
    }

    /// The next message, by `end`, the relay pinged when quiet. A refusal is an error; a notice or an unreadable frame is
    /// skipped.
    async fn next(&mut self, end: Instant) -> Result<Vec<Value>> {
        loop {
            let ping_at = (Instant::now() + self.quiet).min(end);
            let m = match timeout_at(ping_at, self.ws.next()).await {
                Ok(m) => m.ok_or_else(|| anyhow!("The relay closed"))??,
                Err(_) if ping_at < end => {
                    self.ws.send(Message::Ping(Default::default())).await?;
                    continue;
                }
                Err(_) => bail!("No answer from the room"),
            };
            let Message::Text(t) = m else { continue };
            if t.len() > 4 * MAX {
                continue;
            }
            let Ok(Value::Array(a)) = serde_json::from_str::<Value>(&t) else { continue };
            match a.first().and_then(Value::as_str) {
                Some("OK") if a.get(2) == Some(&Value::Bool(false)) => bail!(Refused(a.get(3).and_then(Value::as_str).unwrap_or("").chars().take(200).collect())),
                Some("CLOSED") => bail!(Refused(a.get(2).and_then(Value::as_str).unwrap_or("").chars().take(200).collect())),
                Some("EVENT") => return Ok(a),
                _ => {}
            }
        }
    }

    /// Events of this kind and `filter`, on subscription `sub`; only those signed at `since` or later when given.
    async fn subscribe(&mut self, sub: &str, filter: Value, since: Option<u64>) -> Result<()> {
        let mut f = filter;
        f["kinds"] = json!([KIND]);
        if let Some(since) = since {
            f["since"] = json!(since);
        }
        self.send(json!(["REQ", sub, f])).await
    }
}

/// The listener's side: sends its offer on every relay given (the host may hear only one), waits for the host's answer
/// on any (`WAIT`). The SDP comes back opened.
pub async fn ask<S: AsyncRead + AsyncWrite + Unpin>(relays: &mut [Relay<S>], invite: &Invite, offer: &str) -> Result<String> {
    ask_by(relays, invite, offer, Instant::now() + WAIT, now_s()).await
}

async fn ask_by<S: AsyncRead + AsyncWrite + Unpin>(relays: &mut [Relay<S>], invite: &Invite, offer: &str, end: Instant, created_at: u64) -> Result<String> {
    if relays.is_empty() {
        bail!("No relay reachable");
    }
    // One event for all relays: the host, hearing it twice, knows it by its id.
    let ev = event(&new_key(), created_at, json!([["t", invite.tag()]]), &invite.seal(b"offer", offer));
    let waits = relays.iter_mut().map(|relay| Box::pin(answer_on(relay, invite, &ev, end)));
    // The first answer wins; all relays failing gives the last one's reason.
    Ok(futures_util::future::select_ok(waits).await?.0)
}

async fn answer_on<S: AsyncRead + AsyncWrite + Unpin>(relay: &mut Relay<S>, invite: &Invite, ev: &Value, end: Instant) -> Result<String> {
    // Answers to this offer only: they name it. No `since`: the id is new, and the host's clock may be behind ours.
    relay.subscribe("a", json!({ "#e": [ev["id"]] }), None).await?;
    relay.send(json!(["EVENT", ev])).await?;
    loop {
        let a = relay.next(end).await?;
        if let Some(sdp) = a.get(2).and_then(|e| e["content"].as_str()).and_then(|c| invite.open(b"answer", c)) {
            return Ok(sdp);
        }
    }
}

/// An offer the host heard, and how to answer it.
pub struct Offer {
    pub sdp: String,
    event: String,
}

impl Offer {
    /// The offer's event id: the same on every relay it went through.
    pub fn id(&self) -> &str {
        &self.event
    }
}

/// The host's side: listens for the room's offers until dropped.
pub struct Listening<S> {
    relay: Relay<S>,
    invite: Invite,
    key: SigningKey,
}

impl<S: AsyncRead + AsyncWrite + Unpin> Listening<S> {
    pub async fn start(mut relay: Relay<S>, invite: Invite) -> Result<Listening<S>> {
        // A listener's clock may be minutes behind ours: only a relay keeping old events (it shouldn't) is held off.
        relay.subscribe("o", json!({ "#t": [invite.tag()] }), Some(now_s().saturating_sub(SKEW))).await?;
        Ok(Listening { relay, invite, key: new_key() })
    }

    /// The next offer sealed with this room's id and code (others skipped), by `end`.
    pub async fn next(&mut self, end: Instant) -> Result<Offer> {
        loop {
            let a = self.relay.next(end).await?;
            let Some(e) = a.get(2) else { continue };
            if let (Some(sdp), Some(id)) = (e["content"].as_str().and_then(|c| self.invite.open(b"offer", c)), e["id"].as_str()) {
                return Ok(Offer { sdp, event: id.to_string() });
            }
        }
    }

    pub async fn answer(&mut self, offer: &Offer, sdp: &str) -> Result<()> {
        self.answer_at(offer, sdp, now_s()).await
    }

    async fn answer_at(&mut self, offer: &Offer, sdp: &str, created_at: u64) -> Result<()> {
        let ev = event(&self.key, created_at, json!([["t", self.invite.tag()], ["e", offer.event]]), &self.invite.seal(b"answer", sdp));
        self.relay.send(json!(["EVENT", ev])).await
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use k256::schnorr::{Signature, VerifyingKey};
    use tokio::net::{TcpListener, TcpStream};

    /// A relay on this machine: forwards each event to the subscriptions whose `#t` or `#e` it carries, says OK, or
    /// refuses every event when `refuse`.
    pub(crate) async fn mock_relay(refuse: bool) -> std::net::SocketAddr {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let (tx, _) = tokio::sync::broadcast::channel::<Value>(16);
        tokio::spawn(async move {
            while let Ok((s, _)) = l.accept().await {
                let tx = tx.clone();
                tokio::spawn(async move {
                    let mut ws = tokio_tungstenite::accept_async(s).await.unwrap();
                    let mut rx = tx.subscribe();
                    let mut subs: Vec<(String, Value)> = Vec::new();
                    loop {
                        tokio::select! {
                            m = ws.next() => {
                                let Some(Ok(Message::Text(t))) = m else { break };
                                let a: Vec<Value> = serde_json::from_str(&t).unwrap();
                                match a[0].as_str().unwrap() {
                                    "REQ" => subs.push((a[1].as_str().unwrap().into(), a[2].clone())),
                                    "EVENT" if refuse => { ws.send(Message::Text(json!(["OK", a[1]["id"], false, "blocked: no"]).to_string().into())).await.unwrap(); }
                                    "EVENT" => {
                                        ws.send(Message::Text(json!(["OK", a[1]["id"], true, ""]).to_string().into())).await.unwrap();
                                        let _ = tx.send(a[1].clone());
                                    }
                                    _ => {}
                                }
                            }
                            Ok(e) = rx.recv() => {
                                for (sub, f) in &subs {
                                    // As real relays do: an event older than the filter's `since` is not sent.
                                    if f["since"].as_u64().is_some_and(|since| e["created_at"].as_u64().unwrap() < since) {
                                        continue;
                                    }
                                    // A tag [k, v] matches a filter "#k" that lists v.
                                    if e["tags"].as_array().unwrap().iter().any(|t| f[format!("#{}", t[0].as_str().unwrap())].as_array().is_some_and(|w| w.contains(&t[1]))) {
                                        ws.send(Message::Text(json!(["EVENT", sub, e]).to_string().into())).await.unwrap();
                                    }
                                }
                            }
                        }
                    }
                });
            }
        });
        addr
    }

    pub(crate) async fn relay(addr: std::net::SocketAddr) -> Relay<TcpStream> {
        Relay::over(TcpStream::connect(addr).await.unwrap(), "relay.test").await.unwrap()
    }

    fn room(code: &str) -> Invite {
        Invite { id: "0123456789abcdef".into(), code: code.into() }
    }

    #[tokio::test]
    async fn an_offer_and_its_answer_meet_through_the_relay_sealed() {
        let addr = mock_relay(false).await;
        let mut host = Listening::start(relay(addr).await, room("123456")).await.unwrap();
        let host_side = tokio::spawn(async move {
            let offer = host.next(Instant::now() + Duration::from_secs(5)).await.unwrap();
            assert_eq!(offer.sdp, "v=0 offer");
            host.answer(&offer, "v=0 answer").await.unwrap();
        });
        tokio::time::sleep(Duration::from_millis(100)).await;
        let got = ask(&mut [relay(addr).await], &room("123456"), "v=0 offer").await.unwrap();
        assert_eq!(got, "v=0 answer");
        host_side.await.unwrap();
    }

    #[tokio::test]
    async fn a_wrong_code_is_never_heard_and_the_listener_gives_up_in_time() {
        let addr = mock_relay(false).await;
        let mut host = Listening::start(relay(addr).await, room("123456")).await.unwrap();
        let asker = relay(addr).await;
        let asked = tokio::spawn(async move { ask_by(&mut [asker], &room("654321"), "v=0 offer", Instant::now() + Duration::from_millis(500), now_s()).await });
        let heard = host.next(Instant::now() + Duration::from_millis(500)).await;
        assert_eq!(heard.err().unwrap().to_string(), "No answer from the room");
        assert_eq!(asked.await.unwrap().err().unwrap().to_string(), "No answer from the room");
    }

    /// Two PCs' clocks a few minutes apart (Windows sets its clock once a week).
    const BEHIND: u64 = 120;

    #[tokio::test]
    async fn a_host_whose_clock_is_behind_is_still_heard() {
        let addr = mock_relay(false).await;
        let mut host = Listening::start(relay(addr).await, room("123456")).await.unwrap();
        let host_side = tokio::spawn(async move {
            let offer = host.next(Instant::now() + Duration::from_secs(5)).await.unwrap();
            host.answer_at(&offer, "v=0 answer", now_s() - BEHIND).await.unwrap();
        });
        tokio::time::sleep(Duration::from_millis(100)).await;
        let got = ask_by(&mut [relay(addr).await], &room("123456"), "v=0 offer", Instant::now() + Duration::from_secs(5), now_s()).await;
        assert_eq!(got.unwrap(), "v=0 answer");
        host_side.await.unwrap();
    }

    #[tokio::test]
    async fn a_listener_whose_clock_is_behind_is_still_heard() {
        let addr = mock_relay(false).await;
        let mut host = Listening::start(relay(addr).await, room("123456")).await.unwrap();
        let host_side = tokio::spawn(async move {
            let offer = host.next(Instant::now() + Duration::from_secs(5)).await.unwrap();
            host.answer(&offer, "v=0 answer").await.unwrap();
        });
        tokio::time::sleep(Duration::from_millis(100)).await;
        let got = ask_by(&mut [relay(addr).await], &room("123456"), "v=0 offer", Instant::now() + Duration::from_secs(5), now_s() - BEHIND).await;
        assert_eq!(got.unwrap(), "v=0 answer");
        host_side.await.unwrap();
    }

    #[tokio::test]
    async fn an_offer_goes_out_on_every_relay_and_the_one_the_host_hears_answers() {
        let (unheard, heard) = (mock_relay(false).await, mock_relay(false).await);
        let mut host = Listening::start(relay(heard).await, room("123456")).await.unwrap();
        let host_side = tokio::spawn(async move {
            let offer = host.next(Instant::now() + Duration::from_secs(5)).await.unwrap();
            host.answer(&offer, "v=0 answer").await.unwrap();
        });
        tokio::time::sleep(Duration::from_millis(100)).await;
        let got = ask(&mut [relay(unheard).await, relay(heard).await], &room("123456"), "v=0 offer").await;
        assert_eq!(got.unwrap(), "v=0 answer");
        host_side.await.unwrap();
    }

    #[tokio::test]
    async fn a_quiet_relay_is_pinged_so_it_keeps_the_host_listening() {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        // Counts the pings, the connection kept open until the host goes.
        let relay_side = tokio::spawn(async move {
            let mut ws = tokio_tungstenite::accept_async(l.accept().await.unwrap().0).await.unwrap();
            let mut pings = 0;
            while let Some(Ok(m)) = ws.next().await {
                pings += usize::from(matches!(m, Message::Ping(_)));
            }
            pings
        });
        let mut quiet = relay(addr).await;
        quiet.quiet = Duration::from_millis(50);
        let mut host = Listening::start(quiet, room("123456")).await.unwrap();
        let heard = host.next(Instant::now() + Duration::from_millis(500)).await;
        assert_eq!(heard.err().unwrap().to_string(), "No answer from the room");
        drop(host);
        assert!(relay_side.await.unwrap() >= 2, "no ping sent");
    }

    #[tokio::test]
    async fn a_relay_that_takes_the_connection_and_says_nothing_is_given_up() {
        let silent = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let reached = reach("relay.test", silent.local_addr().unwrap(), Duration::from_millis(100));
        let given_up = tokio::time::timeout(Duration::from_secs(5), reached).await.expect("still waiting");
        assert_eq!(given_up.err().unwrap().to_string(), "Unreachable");
    }

    #[tokio::test]
    async fn a_refusal_ends_the_meeting_cleanly() {
        let addr = mock_relay(true).await;
        let e = ask(&mut [relay(addr).await], &room("123456"), "v=0 offer").await.err().unwrap();
        assert!(e.is::<Refused>(), "{e}");
    }

    #[test]
    fn the_relays_see_a_hash_of_the_id_and_a_valid_signature_never_the_offer() {
        let inv = room("123456");
        assert_eq!(inv.tag().len(), 32);
        assert!(!inv.tag().contains(&inv.id));
        let sealed = inv.seal(b"offer", "v=0 secret");
        assert!(!sealed.contains("secret"));
        assert_eq!(inv.open(b"offer", &sealed).as_deref(), Some("v=0 secret"));
        assert_eq!(inv.open(b"answer", &sealed), None, "an offer can't pass for an answer");
        assert_eq!(room("000000").open(b"offer", &sealed), None);
        let key = new_key();
        let e = event(&key, 1, json!([["t", inv.tag()]]), &sealed);
        let id = hex::decode(e["id"].as_str().unwrap()).unwrap();
        let pk: [u8; 32] = hex::decode(e["pubkey"].as_str().unwrap()).unwrap().try_into().unwrap();
        let pk = VerifyingKey::from_bytes(&pk.into()).unwrap();
        let sig = Signature::try_from(&hex::decode(e["sig"].as_str().unwrap()).unwrap()[..]).unwrap();
        pk.verify_raw(&id, &sig).unwrap();
    }
}
