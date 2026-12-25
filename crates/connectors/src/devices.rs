//! Your devices on the same network, the wire (Sync Mode v2, `docs/sync-mode.md`): a hello in clear, SPAKE2 from the
//! 6-digit code (pairing) or from the pair key (trusted), then sealed messages: both intros, both snapshots, an ack.
//! Presence over mDNS (`_legato._tcp`). Kinds and rules: `music_core::devices`; shell: `src-tauri` `devices.rs`.

use crate::nearby::{MAX_TRIES, read_frame_max, write_frame};
use anyhow::{Context, Result, anyhow, bail, ensure};
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{ChaCha20Poly1305, Nonce};
use mdns_sd::{DaemonEvent, Receiver, ServiceDaemon, ServiceEvent, ServiceInfo};
use music_core::devices::{Card, Heard, heard};
use music_core::remote::private;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use spake2::{Ed25519Group, Identity, Password, Spake2};
use std::collections::{HashMap, HashSet};
use std::fmt;
use std::net::{IpAddr, SocketAddr};
use std::sync::Mutex;
use std::time::{Duration, Instant};
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt};
use tokio::net::TcpStream;
use tokio::sync::Notify;
use tokio::task::JoinSet;
use tokio::time::{error::Elapsed, timeout};

pub const SERVICE: &str = "_legato._tcp.local.";
/// Listened on when free; another port else (mDNS and the QR code say which).
pub const PORT: u16 = 47822;
const VERSION: u32 = 2;
const PAIR_ID: &[u8] = b"legato-pair-v2";
const HELLO_MAX: u32 = 1024;
const SPAKE_MAX: u32 = 256;
const INTRO_MAX: u32 = 4096;
const SNAPSHOT_MAX: u32 = 64 << 20;
/// A live push (one change, its songs): a bigger one waits for the round.
pub const LIVE_MAX: u32 = 1 << 20;
const TAG: u32 = 16;
const STEP: Duration = Duration::from_secs(10);
const SWAP: Duration = Duration::from_secs(60);
/// A device on this network answers a hello well within this, one lost packet included.
const ANSWER: Duration = Duration::from_secs(3);
/// Addresses tried of one device showing a code: a computer with a few virtual networks has as many.
const ADDRS_TRIED: usize = 12;
const UNREACHABLE: &str = "Unreachable";
/// The listener's word after a hello: go on; not you (unknown device, or no code shown); not the device asked for.
pub(crate) const GO: u8 = 1;
const NO: u8 = 0;
const ELSE: u8 = 2;

/// Sealed, each side's first message.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Intro {
    pub card: Card,
    /// Where it listens; 0 = not listening.
    pub port: u16,
    /// Trusts the other (pairing): a pair key is kept only when both do.
    pub trust: bool,
    /// The file sync wire it speaks (`files.rs`, `Hello::Files`): 0 = off here, or an app that never says it. An older app
    /// ignores the word; `Hello::Files` only ever goes to a device that said 1 or more.
    #[serde(default)]
    pub files: u32,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "op", rename_all = "lowercase")]
pub enum Hello {
    Pair,
    Sync { from: String, to: String },
    /// A trusted device's change, just made: the same handshake as `Sync`, then one push and an ack. Older apps can't read
    /// the hello and drop it (the round still syncs them).
    Live { from: String, to: String },
    /// A trusted device's file sync, one connection each (`files.rs`): the same handshake as `Sync`, an id of its own. Older
    /// apps can't read the hello and drop it (their syncs go on).
    Files { from: String, to: String },
}

#[derive(Serialize, Deserialize)]
struct Envelope {
    v: u32,
    #[serde(flatten)]
    hello: Hello,
}

/// The code was wrong (pairing): the offer counts a try.
#[derive(Debug)]
pub struct WrongCode;

/// The device doesn't know this one any more (it forgot it), or shows no code now.
#[derive(Debug)]
pub struct Refused;

impl fmt::Display for WrongCode {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("Wrong code")
    }
}

impl fmt::Display for Refused {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("The other device said no")
    }
}

impl std::error::Error for WrongCode {}
impl std::error::Error for Refused {}

/// A step with the other device over: out of time, or the connection gone (its app closed, its Wi-Fi off), is said in
/// words, never the system's own ("unexpected end of file"), which stays as the cause.
fn answered<T>(step: std::result::Result<Result<T>, Elapsed>) -> Result<T> {
    const STOPPED: &str = "The other device stopped answering";
    step.map_err(|_| anyhow!(STOPPED))?.map_err(|e| if e.is::<std::io::Error>() { e.context(STOPPED) } else { e })
}

/// A connection opened, or `Unreachable`: refused, no route, no answer in time are one thing to the user (the system's
/// own words stay as the cause).
pub(crate) fn reached(step: std::result::Result<std::io::Result<TcpStream>, Elapsed>) -> Result<TcpStream> {
    step.map_err(|_| anyhow!(UNREACHABLE))?.context(UNREACHABLE)
}

/// A sealed session: one key, a counter nonce per direction.
pub struct Session {
    s: TcpStream,
    cipher: ChaCha20Poly1305,
    server: bool,
    sent: u64,
    got: u64,
}

impl Session {
    fn new(s: TcpStream, key: &[u8], server: bool) -> Result<Session> {
        let cipher = ChaCha20Poly1305::new_from_slice(&Sha256::new().chain_update(b"legato-session-v2").chain_update(key).finalize()[..]).map_err(|_| anyhow!("Bad key"))?;
        Ok(Session { s, cipher, server, sent: 0, got: 0 })
    }

    fn nonce(from_server: bool, n: u64) -> Nonce {
        let mut b = [0u8; 12];
        b[0] = u8::from(!from_server);
        b[4..].copy_from_slice(&n.to_be_bytes());
        Nonce::from(b)
    }

    async fn send(&mut self, data: &[u8]) -> Result<()> {
        let sealed = self.cipher.encrypt(&Self::nonce(self.server, self.sent), data).map_err(|_| anyhow!("Encrypt failed"))?;
        self.sent += 1;
        write_frame(&mut self.s, &sealed).await
    }

    async fn recv(&mut self, max: u32) -> Result<Vec<u8>> {
        let sealed = read_frame_max(&mut self.s, max + TAG).await?;
        let data = self.cipher.decrypt(&Self::nonce(!self.server, self.got), sealed.as_slice()).map_err(|_| WrongCode)?;
        self.got += 1;
        Ok(data)
    }

    /// The other side's address.
    pub fn peer_addr(&self) -> Option<SocketAddr> {
        self.s.peer_addr().ok()
    }

    /// Both snapshots swapped: the listener's first, then the other's, then the listener's ack.
    pub async fn swap(mut self, mine: &[u8]) -> Result<Vec<u8>> {
        let done = timeout(SWAP, async {
            if self.server {
                self.send(mine).await?;
                let theirs = self.recv(SNAPSHOT_MAX).await?;
                self.s.write_u8(GO).await?;
                Ok(theirs)
            } else {
                let theirs = self.recv(SNAPSHOT_MAX).await?;
                self.send(mine).await?;
                ensure!(self.s.read_u8().await? == GO, "No ack");
                Ok(theirs)
            }
        });
        answered(done.await)
    }

    /// Live, the side that made the change: its push, then the listener's ack.
    pub async fn push(mut self, change: &[u8]) -> Result<()> {
        ensure!(change.len() as u32 <= LIVE_MAX, "Too big for a live push");
        let done = timeout(STEP, async {
            self.send(change).await?;
            ensure!(self.s.read_u8().await? == GO, "No ack");
            Ok(())
        });
        answered(done.await)
    }

    /// Live, the listener: the push, acked once read.
    pub async fn take(mut self) -> Result<Vec<u8>> {
        let done = timeout(STEP, async {
            let change = self.recv(LIVE_MAX).await?;
            self.s.write_u8(GO).await?;
            Ok(change)
        });
        answered(done.await)
    }
}

/// SPAKE2 both ways: the session's shared key.
pub(crate) async fn spake<S: AsyncRead + AsyncWrite + Unpin>(s: &mut S, password: &[u8], id: &[u8]) -> Result<Vec<u8>> {
    let (spake, msg) = Spake2::<Ed25519Group>::start_symmetric(&Password::new(password), &Identity::new(id));
    write_frame(s, &msg).await?;
    spake.finish(&read_frame_max(s, SPAKE_MAX).await?).map_err(|e| anyhow!("Handshake failed: {e:?}"))
}

/// The key kept for a trusted device: from the pairing's session key, one way.
fn pair_key(session_key: &[u8]) -> [u8; 32] {
    let mut k = [0u8; 32];
    k.copy_from_slice(&Sha256::new().chain_update(b"legato-pair-key-v2").chain_update(session_key).finalize()[..]);
    k
}

/// A trusted session's SPAKE2 identity: both ids, in order, under the label of what the session is for.
pub(crate) fn pair_id(label: &str, a: &str, b: &str) -> Vec<u8> {
    let (lo, hi) = if a < b { (a, b) } else { (b, a) };
    format!("{label}:{lo}:{hi}").into_bytes()
}

fn sync_id(a: &str, b: &str) -> Vec<u8> {
    pair_id("legato-sync-v2", a, b)
}

fn checked(raw: &[u8]) -> Result<Intro> {
    let intro: Intro = serde_json::from_slice(raw).context("Bad intro")?;
    let card = intro.card.checked().ok_or_else(|| anyhow!("Bad intro"))?;
    Ok(Intro { card, ..intro })
}

/// Pairing done: the session (snapshots next), the other's intro, the key to keep if both trust.
pub struct Paired {
    pub session: Session,
    pub theirs: Intro,
    pub key: [u8; 32],
}

/// A connection to this device's listener, its hello read.
pub struct Incoming {
    s: TcpStream,
    pub hello: Hello,
}

/// Reads a connection's hello (1 KB, 10 s at most).
pub async fn incoming(mut s: TcpStream) -> Result<Incoming> {
    let raw = timeout(STEP, read_frame_max(&mut s, HELLO_MAX)).await.map_err(|_| anyhow!("No hello"))??;
    let env: Envelope = serde_json::from_slice(&raw)?;
    ensure!(env.v == VERSION, "Another version");
    Ok(Incoming { s, hello: env.hello })
}

impl Incoming {
    /// A files hello: its connection and the device it comes from, nothing said yet (`files::accept` says go).
    pub(crate) fn into_files(self) -> Result<(TcpStream, String)> {
        match self.hello {
            Hello::Files { from, .. } => Ok((self.s, from)),
            _ => bail!("Not a files hello"),
        }
    }

    /// Unknown device, or no code shown here: said, then closed.
    pub async fn refuse(mut self) {
        let _ = self.s.write_u8(NO).await;
    }

    /// Asked for another device (an old address): said, then closed.
    pub async fn not_me(mut self) {
        let _ = self.s.write_u8(ELSE).await;
    }

    /// Pairing with the code shown here. `WrongCode`: count a try.
    pub async fn pair(mut self, code: &str, mine: &Intro) -> Result<Paired> {
        timeout(STEP, async {
            self.s.write_u8(GO).await?;
            let key = spake(&mut self.s, code.as_bytes(), PAIR_ID).await?;
            let mut session = Session::new(self.s, &key, true)?;
            session.send(&serde_json::to_vec(mine)?).await?;
            // No intro back (wrong code on that side, or gone): a try all the same, it guessed.
            let theirs = checked(&session.recv(INTRO_MAX).await.map_err(|_| WrongCode)?)?;
            Ok(Paired { session, theirs, key: pair_key(&key) })
        })
        .await
        .map_err(|_| anyhow!(WrongCode))?
    }

    /// Trusted: `key` = the one kept for the hello's `from`.
    pub async fn sync(mut self, me: &str, key: &[u8; 32], mine: &Intro) -> Result<(Session, Intro)> {
        let (Hello::Sync { from, .. } | Hello::Live { from, .. }) = &self.hello else { bail!("Not a sync") };
        let (from, id) = (from.clone(), sync_id(me, from));
        let done = timeout(STEP, async {
            self.s.write_u8(GO).await?;
            let k = spake(&mut self.s, key, &id).await?;
            let mut session = Session::new(self.s, &k, true)?;
            session.send(&serde_json::to_vec(mine)?).await?;
            let theirs = checked(&session.recv(INTRO_MAX).await?)?;
            ensure!(theirs.card.id == from, "Another device");
            Ok((session, theirs))
        });
        answered(done.await)
    }
}

async fn connect(addr: SocketAddr) -> Result<TcpStream> {
    reached(timeout(STEP, TcpStream::connect(addr)).await)
}

async fn open(addr: SocketAddr, hello: Hello) -> Result<TcpStream> {
    greet(connect(addr).await?, hello).await
}

/// Says `hello` on a connection made by the caller (the file sync binds and limits its own socket) and reads the answer.
pub(crate) async fn greet(mut s: TcpStream, hello: Hello) -> Result<TcpStream> {
    let hello = serde_json::to_vec(&Envelope { v: VERSION, hello })?;
    let word = timeout(STEP, async {
        write_frame(&mut s, &hello).await?;
        Ok(s.read_u8().await?)
    });
    match answered(word.await)? {
        GO => Ok(s),
        NO => Err(Refused.into()),
        _ => bail!("Another device answers there"),
    }
}

async fn pair_on(connection: TcpStream, code: &str, mine: &Intro) -> Result<Paired> {
    let mut s = greet(connection, Hello::Pair).await?;
    let done = timeout(STEP, async {
        let key = spake(&mut s, code.as_bytes(), PAIR_ID).await?;
        let mut session = Session::new(s, &key, false)?;
        let theirs = checked(&session.recv(INTRO_MAX).await?)?;
        session.send(&serde_json::to_vec(mine)?).await?;
        Ok(Paired { session, theirs, key: pair_key(&key) })
    });
    answered(done.await)
}

/// Asks each device in turn, its addresses in turn: the first a typed code is right for. A wrong one is over with that
/// device (another of its addresses would only spend another try), not with the others, `MAX_TRIES` in all. The others at an
/// address that said wrong go last: one computer announcing many devices doesn't spend every try.
pub(crate) async fn right_one<T, F: Future<Output = Result<T>>>(devices: &[Vec<SocketAddr>], ask: impl Fn(SocketAddr) -> F) -> Result<T> {
    let mut last = anyhow!("No device is showing a code on this network");
    let mut wrong = 0;
    let mut said_wrong = HashSet::new();
    let mut left: Vec<&Vec<SocketAddr>> = devices.iter().collect();
    while !left.is_empty() {
        let next = left.iter().position(|addrs| !addrs.iter().any(|addr| said_wrong.contains(&addr.ip()))).unwrap_or(0);
        for addr in left.remove(next) {
            match ask(*addr).await {
                Ok(answer) => return Ok(answer),
                Err(e) if e.is::<WrongCode>() => {
                    wrong += 1;
                    said_wrong.insert(addr.ip());
                    break;
                }
                Err(e) => last = e,
            }
        }
        if wrong == MAX_TRIES {
            break;
        }
    }
    Err(if wrong > 0 { WrongCode.into() } else { last })
}

/// Connections to the devices showing a code, all tried at once: only where something listens, so that one that is gone
/// holds nobody up. Each is used once.
struct Listening {
    devices: Vec<Vec<SocketAddr>>,
    open: Mutex<HashMap<SocketAddr, TcpStream>>,
    since: Instant,
}

impl Listening {
    async fn among(devices: &[Vec<SocketAddr>]) -> Listening {
        let mut tries = JoinSet::new();
        let addrs: HashSet<SocketAddr> = devices.iter().flat_map(|addrs| addrs.iter().take(ADDRS_TRIED)).copied().collect();
        for addr in addrs {
            tries.spawn(async move { Some((addr, timeout(ANSWER, TcpStream::connect(addr)).await.ok()?.ok()?)) });
        }
        let open: HashMap<SocketAddr, TcpStream> = tries.join_all().await.into_iter().flatten().collect();
        let there = |addrs: &Vec<SocketAddr>| addrs.iter().filter(|addr| open.contains_key(addr)).copied().collect::<Vec<_>>();
        let devices = devices.iter().map(there).filter(|addrs| !addrs.is_empty()).collect();
        Listening { devices, open: Mutex::new(open), since: Instant::now() }
    }

    /// The connection to `addr`, a new one once the other side may have stopped waiting for a hello (`incoming`).
    async fn connection(&self, addr: SocketAddr) -> Result<TcpStream> {
        let kept = self.open.lock().unwrap().remove(&addr);
        match kept.filter(|_| self.since.elapsed() < STEP / 2) {
            Some(connection) => Ok(connection),
            None => connect(addr).await,
        }
    }
}

/// Pairs with the device showing `code`, among those showing one (each with its addresses).
pub async fn pair(devices: &[Vec<SocketAddr>], code: &str, mine: &Intro) -> Result<Paired> {
    if devices.len() < 2 {
        return right_one(devices, |addr| async move { pair_on(connect(addr).await?, code, mine).await }).await;
    }
    let listening = &Listening::among(devices).await;
    ensure!(!listening.devices.is_empty(), UNREACHABLE);
    right_one(&listening.devices, |addr| async move { pair_on(listening.connection(addr).await?, code, mine).await }).await
}

async fn sync_at(addr: SocketAddr, me: &str, peer: &str, key: &[u8; 32], mine: &Intro, live: bool) -> Result<(Session, Intro)> {
    let (from, to) = (me.into(), peer.into());
    let mut s = open(addr, if live { Hello::Live { from, to } } else { Hello::Sync { from, to } }).await?;
    let done = timeout(STEP, async {
        let k = spake(&mut s, key, &sync_id(me, peer)).await?;
        let mut session = Session::new(s, &k, false)?;
        // Its intro won't open: it kept another key (paired again elsewhere). As good as forgotten. Gone meanwhile isn't.
        let theirs = checked(&session.recv(INTRO_MAX).await.map_err(|e| if e.is::<WrongCode>() { Refused.into() } else { e })?)?;
        ensure!(theirs.card.id == peer, "Another device");
        session.send(&serde_json::to_vec(mine)?).await?;
        Ok((session, theirs))
    });
    answered(done.await)
}

/// Syncs with trusted `peer`, its addresses in turn. `Refused`: it forgot this device. Said at one address, the others are
/// tried all the same: another device may answer at an old one.
pub async fn sync(addrs: &[SocketAddr], me: &str, peer: &str, key: &[u8; 32], mine: &Intro) -> Result<(Session, Intro)> {
    reach(addrs, me, peer, key, mine, false).await
}

/// Opens a live push to trusted `peer` (`Session::push` next). Any failure: the round brings the change instead.
pub async fn live(addrs: &[SocketAddr], me: &str, peer: &str, key: &[u8; 32], mine: &Intro) -> Result<(Session, Intro)> {
    reach(addrs, me, peer, key, mine, true).await
}

async fn reach(addrs: &[SocketAddr], me: &str, peer: &str, key: &[u8; 32], mine: &Intro, live: bool) -> Result<(Session, Intro)> {
    let mut last = anyhow!("Not on this network");
    for addr in addrs {
        match sync_at(*addr, me, peer, key, mine, live).await {
            Ok(s) => return Ok(s),
            Err(e) if !last.is::<Refused>() => last = e,
            Err(_) => {}
        }
    }
    Err(last)
}

/// Is trusted `peer` there? Asked at all of `addrs` at once: the first that answers. Only a hello and its one-byte answer,
/// then closed: nothing of the library, and any version of the app answers it. No proof of who answers: a sync has its own.
pub async fn answers(addrs: &[SocketAddr], me: &str, peer: &str) -> Option<SocketAddr> {
    let mut asks = JoinSet::new();
    for addr in addrs.iter().copied() {
        let hello = Hello::Sync { from: me.into(), to: peer.into() };
        asks.spawn(async move {
            match timeout(ANSWER, open(addr, hello)).await {
                Ok(Ok(_)) => Some(addr),
                // There, and it forgot this device: the sync says so.
                Ok(Err(e)) if e.is::<Refused>() => Some(addr),
                _ => None,
            }
        });
    }
    while let Some(answer) = asks.join_next().await {
        if let Ok(Some(addr)) = answer {
            return Some(addr);
        }
    }
    None
}

/// This device on mDNS, and what it hears. Withdrawn on drop.
pub struct Presence {
    daemon: ServiceDaemon,
}

/// What mDNS said: a device heard (with its addresses), one gone (its id), or a new address of this one (another Wi-Fi, a
/// cable plugged in).
#[derive(Debug, PartialEq)]
pub enum Event {
    Heard(Heard, Vec<SocketAddr>),
    Gone(String),
    Moved,
}

fn instance(id: &str) -> String {
    format!("legato-{id}")
}

impl Presence {
    /// Starts hearing the others: `hear` reads what is returned.
    pub fn start() -> Result<(Presence, Receiver<ServiceEvent>)> {
        Self::on(ServiceDaemon::new().context("Can't use the local network")?)
    }

    fn on(daemon: ServiceDaemon) -> Result<(Presence, Receiver<ServiceEvent>)> {
        let events = daemon.browse(SERVICE).context("Can't use the local network")?;
        Ok((Presence { daemon }, events))
    }

    /// Tells `said` what mDNS hears, until the presence ends. mDNS asks after the others less and less often (1 s, 2 s,
    /// 4 s... an hour): told `again`, it asks now and starts over.
    pub async fn hear(&self, mut events: Receiver<ServiceEvent>, again: &Notify, mut said: impl FnMut(Event)) -> Result<()> {
        let own = self.daemon.monitor()?;
        loop {
            tokio::select! {
                e = events.recv_async() => said_by(e?, &mut said),
                e = own.recv_async() => if moved(&e?) { said(Event::Moved) },
                () = again.notified() => {
                    let Ok(fresh) = self.daemon.browse(SERVICE) else { continue };
                    // The new one takes the old one's place, which ends: what it still held (a device gone) is told first.
                    while let Ok(e) = events.recv_async().await {
                        said_by(e, &mut said);
                    }
                    events = fresh;
                }
            }
        }
    }

    /// Device `id`, heard but not answering, asked after on mDNS: gone if it says nothing in `ANSWER`.
    pub fn check(&self, id: &str) {
        let _ = self.daemon.verify(format!("{}.{SERVICE}", instance(id)), ANSWER);
    }

    /// Announces this device, or its new words (same name: an update).
    pub fn announce(&self, id: &str, port: u16, words: &[(&'static str, String)]) -> Result<()> {
        let name = instance(id);
        let props: Vec<(&str, &str)> = words.iter().map(|(k, v)| (*k, v.as_str())).collect();
        self.daemon.register(ServiceInfo::new(SERVICE, &name, &format!("{name}.local."), "", port, &props[..])?.enable_addr_auto())?;
        Ok(())
    }

    /// No longer announced (still hearing).
    pub fn withdraw(&self, id: &str) {
        let _ = self.daemon.unregister(&format!("{}.{SERVICE}", instance(id)));
    }

    /// Says goodbye and ends. Waits for the goodbye to be out (a moment): the app is closing.
    pub fn leave(&self) {
        if let Ok(done) = self.daemon.shutdown() {
            let _ = done.recv_timeout(Duration::from_millis(300));
        }
    }
}

impl Drop for Presence {
    fn drop(&mut self) {
        let _ = self.daemon.shutdown();
    }
}

fn said_by(e: ServiceEvent, said: &mut impl FnMut(Event)) {
    if let Some(e) = event(e) {
        said(e);
    }
}

/// A new address of this device where the others can be (mdns-sd looks every 5 s).
fn moved(e: &DaemonEvent) -> bool {
    matches!(e, DaemonEvent::IpAdd(ip @ IpAddr::V4(v4)) if !v4.is_loopback() && private(*ip))
}

/// One mDNS event read. Private IPv4 addresses only.
pub fn event(e: ServiceEvent) -> Option<Event> {
    match e {
        ServiceEvent::ServiceResolved(r) => {
            let h = heard(|k| r.get_property_val_str(k).map(str::to_string))?;
            let mut addrs: Vec<SocketAddr> = r.get_addresses_v4().into_iter().filter(|ip| private(IpAddr::V4(*ip))).map(|ip| SocketAddr::from((ip, r.get_port()))).collect();
            addrs.sort();
            Some(Event::Heard(h, addrs))
        }
        ServiceEvent::ServiceRemoved(_, fullname) => {
            let id = fullname.strip_prefix("legato-")?.split('.').next()?;
            music_core::syncmode::device_file(id).map(|_| Event::Gone(id.to_string()))
        }
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};
    use mdns_sd::IfKind;
    use music_core::devices::{Form, Os};
    use tokio::net::TcpListener;

    const A: &str = "0123456789abcdef0123456789abcdef";
    const B: &str = "fedcba9876543210fedcba9876543210";

    fn intro(id: &str, name: &str, trust: bool) -> Intro {
        Intro { card: Card { id: id.into(), name: name.into(), os: Os::Windows, form: Form::Tower }, port: PORT, trust, files: 0 }
    }

    /// A listener answering one connection with `serve`.
    async fn listen<F, Fut, T>(serve: F) -> (SocketAddr, tokio::task::JoinHandle<T>)
    where
        F: FnOnce(Incoming) -> Fut + Send + 'static,
        Fut: std::future::Future<Output = T> + Send,
        T: Send + 'static,
    {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        (addr, tokio::spawn(async move { serve(incoming(l.accept().await.unwrap().0).await.unwrap()).await }))
    }

    #[tokio::test]
    async fn pairing_with_the_right_code_swaps_intros_snapshots_and_one_key() {
        let (addr, server) = listen(|inc| async move {
            assert_eq!(inc.hello, Hello::Pair);
            let p = inc.pair("042917", &intro(A, "Tower", true)).await.unwrap();
            let theirs = p.session.swap(b"tower snapshot").await.unwrap();
            (p.theirs, p.key, theirs)
        })
        .await;
        let p = pair(&[vec![addr]], "042917", &intro(B, "Phone", false)).await.unwrap();
        assert_eq!(p.theirs, intro(A, "Tower", true));
        let key = p.key;
        assert_eq!(p.session.swap(b"phone snapshot").await.unwrap(), b"tower snapshot");
        let (theirs, server_key, snapshot) = server.await.unwrap();
        assert_eq!(theirs, intro(B, "Phone", false), "its trust said as is: the shell keeps a key only when both trust");
        assert_eq!(server_key, key, "both sides derive the same pair key");
        assert_eq!(snapshot, b"phone snapshot");
    }

    #[tokio::test]
    async fn a_wrong_code_fails_on_both_sides() {
        let (addr, server) = listen(|inc| async move { inc.pair("042917", &intro(A, "Tower", true)).await.err().unwrap() }).await;
        let e = pair(&[vec![addr]], "111111", &intro(B, "Phone", true)).await.err().unwrap();
        assert!(e.is::<WrongCode>(), "{e}");
        assert!(server.await.unwrap().is::<WrongCode>(), "the listener counts a try");
    }

    #[tokio::test]
    async fn no_code_shown_is_a_refusal() {
        let (addr, server) = listen(|inc| inc.refuse()).await;
        let e = pair(&[vec![addr]], "042917", &intro(B, "Phone", true)).await.err().unwrap();
        assert!(e.is::<Refused>(), "{e}");
        server.await.unwrap();
    }

    #[tokio::test]
    async fn a_code_reaches_its_device_among_several_showing_one() {
        let (other, wrong) = listen(|inc| async move { inc.pair("111111", &intro(A, "Tower", true)).await.err() }).await;
        let (addr, server) = listen(|inc| async move { inc.pair("042917", &intro(A, "Laptop", true)).await.unwrap().theirs.card.name }).await;
        // The other one on two adapters: its second address is no second try.
        let p = pair(&[vec![other, other], vec![addr]], "042917", &intro(B, "Phone", true)).await.unwrap();
        assert_eq!((p.theirs.card.name.as_str(), server.await.unwrap().as_str()), ("Laptop", "Phone"));
        assert!(wrong.await.unwrap().unwrap().is::<WrongCode>());
    }

    #[tokio::test]
    async fn one_computer_announcing_many_devices_leaves_tries_for_the_others() {
        let at = |computer: u8, port: u16| vec![SocketAddr::from(([192, 168, 1, computer], port))];
        let mut devices: Vec<_> = (1..=60).map(|port| at(7, port)).collect();
        devices.push(at(9, PORT));
        let answer = |addr: SocketAddr| async move { if addr.port() == PORT { Ok(addr) } else { Err(WrongCode.into()) } };
        assert_eq!(right_one(&devices, answer).await.unwrap(), at(9, PORT)[0]);
        // Still `MAX_TRIES` in all, the same computer's other devices asked after everyone else's.
        let asked = AtomicUsize::new(0);
        let wrong = |_| {
            asked.fetch_add(1, Ordering::Relaxed);
            async { Err::<(), _>(WrongCode.into()) }
        };
        assert!(right_one(&devices, wrong).await.unwrap_err().is::<WrongCode>());
        assert_eq!(asked.into_inner(), MAX_TRIES);
    }

    #[tokio::test]
    async fn a_connection_gone_is_said_in_words() {
        // Regression guard: the pairing dialog showed Rust's own "unexpected end of file" (Dec 2026, Linux).
        let (addr, server) = listen(|inc| async move { drop(inc) }).await;
        let e = pair(&[vec![addr]], "042917", &intro(B, "Phone", true)).await.err().unwrap();
        assert_eq!(e.to_string(), "The other device stopped answering", "gone right after the hello");
        server.await.unwrap();
        let (addr, server) = listen(|inc| async move { drop(inc.pair("042917", &intro(A, "Tower", true)).await.unwrap()) }).await;
        let p = pair(&[vec![addr]], "042917", &intro(B, "Phone", true)).await.unwrap();
        server.await.unwrap();
        assert_eq!(p.session.swap(b"phone snapshot").await.unwrap_err().to_string(), "The other device stopped answering", "gone before its snapshot");
    }

    #[tokio::test]
    async fn a_port_nobody_listens_on_is_unreachable_in_words() {
        // Bound, then let go: the system refuses the connection.
        let addr = TcpListener::bind("127.0.0.1:0").await.unwrap().local_addr().unwrap();
        let e = pair(&[vec![addr]], "042917", &intro(B, "Phone", true)).await.err().unwrap();
        assert_eq!(e.to_string(), "Unreachable");
    }

    #[tokio::test]
    async fn a_code_with_no_device_showing_one_is_said_in_words() {
        let e = pair(&[], "042917", &intro(B, "Phone", true)).await.err().unwrap();
        assert_eq!(e.to_string(), "No device is showing a code on this network");
    }

    #[tokio::test]
    async fn trusted_devices_sync_with_their_key() {
        let key = [7u8; 32];
        let (addr, server) = listen(move |inc| async move {
            assert_eq!(inc.hello, Hello::Sync { from: B.into(), to: A.into() });
            let (session, theirs) = inc.sync(A, &key, &intro(A, "Tower", false)).await.unwrap();
            (theirs, session.swap(b"tower").await.unwrap())
        })
        .await;
        let (session, theirs) = sync(&[addr], B, A, &key, &intro(B, "Phone", false)).await.unwrap();
        assert_eq!(theirs.card.name, "Tower");
        assert_eq!(session.swap(b"phone").await.unwrap(), b"tower");
        let (theirs, snapshot) = server.await.unwrap();
        assert_eq!((theirs.card.id.as_str(), snapshot.as_slice()), (B, b"phone".as_slice()));
    }

    #[tokio::test]
    async fn a_live_push_is_one_sealed_change_and_an_ack() {
        let key = [7u8; 32];
        let (addr, server) = listen(move |inc| async move {
            assert_eq!(inc.hello, Hello::Live { from: B.into(), to: A.into() });
            let (session, _) = inc.sync(A, &key, &intro(A, "Tower", false)).await.unwrap();
            session.take().await.unwrap()
        })
        .await;
        let (session, theirs) = live(&[addr], B, A, &key, &intro(B, "Phone", false)).await.unwrap();
        assert_eq!(theirs.card.id, A);
        session.push(b"a like").await.unwrap();
        assert_eq!(server.await.unwrap(), b"a like");
        // Too big: never sent, the round takes it.
        let (addr, _server) = listen(move |inc| async move { inc.sync(A, &key, &intro(A, "Tower", false)).await.map(|_| ()) }).await;
        let (session, _) = live(&[addr], B, A, &key, &intro(B, "Phone", false)).await.unwrap();
        assert!(session.push(&vec![0; LIVE_MAX as usize + 1]).await.is_err());
    }

    #[tokio::test]
    async fn an_older_app_drops_a_live_hello() {
        // An app without `live`: its hello doesn't parse, the connection closes, the pusher fails (and leaves it to the round).
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let server = tokio::spawn(async move {
            let mut s = l.accept().await.unwrap().0;
            let raw = read_frame_max(&mut s, HELLO_MAX).await.unwrap();
            #[derive(Deserialize)]
            #[serde(tag = "op", rename_all = "lowercase")]
            #[allow(dead_code)]
            enum Old {
                Pair,
                Sync { from: String, to: String },
            }
            #[derive(Deserialize)]
            #[allow(dead_code)]
            struct OldEnvelope {
                v: u32,
                #[serde(flatten)]
                hello: Old,
            }
            assert!(serde_json::from_slice::<OldEnvelope>(&raw).is_err());
            assert!(serde_json::from_slice::<OldEnvelope>(br#"{"v":2,"op":"sync","from":"a","to":"b"}"#).is_ok());
        });
        assert!(live(&[addr], B, A, &[7u8; 32], &intro(B, "Phone", false)).await.is_err());
        server.await.unwrap();
    }

    #[tokio::test]
    async fn another_key_reads_as_forgotten() {
        let (addr, server) = listen(|inc| async move { inc.sync(A, &[1u8; 32], &intro(A, "Tower", false)).await.is_err() }).await;
        let e = sync(&[addr], B, A, &[2u8; 32], &intro(B, "Phone", false)).await.err().unwrap();
        assert!(e.is::<Refused>(), "{e}");
        assert!(server.await.unwrap());
    }

    #[tokio::test]
    async fn a_trusted_device_gone_midway_has_not_forgotten() {
        let (addr, server) = listen(|mut inc| async move {
            inc.s.write_u8(GO).await.unwrap();
            spake(&mut inc.s, &[7u8; 32], &sync_id(A, B)).await.unwrap();
        })
        .await;
        let e = sync(&[addr], B, A, &[7u8; 32], &intro(B, "Phone", false)).await.err().unwrap();
        assert!(!e.is::<Refused>(), "{e}");
        assert_eq!(e.to_string(), "The other device stopped answering");
        server.await.unwrap();
    }

    #[tokio::test]
    async fn an_unknown_device_is_refused_and_another_address_tried_past_a_stranger() {
        let (stranger, s1) = listen(|inc| inc.not_me()).await;
        let (forgot, s2) = listen(|inc| inc.refuse()).await;
        let e = sync(&[stranger, forgot], B, A, &[2u8; 32], &intro(B, "Phone", false)).await.err().unwrap();
        assert!(e.is::<Refused>(), "past the stranger, the right one refused: {e}");
        s1.await.unwrap();
        s2.await.unwrap();
    }

    #[tokio::test]
    async fn a_big_frame_before_the_code_is_never_read() {
        let l = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = l.local_addr().unwrap();
        let server = tokio::spawn(async move { incoming(l.accept().await.unwrap().0).await.err().unwrap() });
        let mut s = TcpStream::connect(addr).await.unwrap();
        s.write_u32(64 << 20).await.unwrap();
        assert!(server.await.unwrap().to_string().contains("too big"));
    }

    #[tokio::test]
    async fn a_no_at_one_address_does_not_hide_the_device_at_the_next() {
        let key = [7u8; 32];
        let (other, s1) = listen(|inc| inc.refuse()).await;
        let (addr, s2) = listen(move |inc| async move { inc.sync(A, &key, &intro(A, "Tower", true)).await.map(|(_, theirs)| theirs.card.id) }).await;
        let (_, theirs) = sync(&[other, addr], B, A, &key, &intro(B, "Phone", true)).await.unwrap();
        assert_eq!(theirs.card.id, A);
        s1.await.unwrap();
        assert_eq!(s2.await.unwrap().unwrap(), B);
    }

    #[tokio::test]
    async fn a_device_there_answers_a_question_whatever_it_makes_of_it() {
        // What every version since the first does with a hello it knows, then a connection closed on it.
        let (there, s1) = listen(|inc| async move { inc.sync(A, &[7u8; 32], &intro(A, "Tower", false)).await.is_err() }).await;
        assert_eq!(answers(&[there], B, A).await, Some(there));
        assert!(s1.await.unwrap(), "nothing given nor synced");
        let (forgot, s2) = listen(|inc| inc.refuse()).await;
        assert_eq!(answers(&[forgot], B, A).await, Some(forgot), "there, though it forgot this one");
        s2.await.unwrap();
        let (stranger, s3) = listen(|inc| inc.not_me()).await;
        assert_eq!(answers(&[stranger], B, A).await, None, "its old address, now another device's");
        s3.await.unwrap();
        assert_eq!(answers(&[], B, A).await, None);
    }

    #[tokio::test]
    async fn an_address_that_never_answers_holds_no_other_up() {
        // Accepts and says nothing, as a phone frozen by its system does.
        let frozen = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let (there, _server) = listen(|inc| inc.refuse()).await;
        let begun = std::time::Instant::now();
        assert_eq!(answers(&[frozen.local_addr().unwrap(), there], B, A).await, Some(there));
        assert!(begun.elapsed() < ANSWER, "{:?}", begun.elapsed());
        assert_eq!(answers(&[frozen.local_addr().unwrap()], B, A).await, None);
    }

    /// A presence on this computer's loopback only, on a port of its own: nothing reaches the network.
    fn on_loopback(port: u16) -> (Presence, Receiver<ServiceEvent>) {
        let daemon = ServiceDaemon::new_with_port(port).unwrap();
        daemon.disable_interface(IfKind::All).unwrap();
        daemon.enable_interface(IfKind::LoopbackV4).unwrap();
        Presence::on(daemon).unwrap()
    }

    /// How many times it asked after the others so far.
    async fn asked(p: &Presence) -> i64 {
        p.daemon.get_metrics().unwrap().recv_async().await.unwrap().get("browse").copied().unwrap_or(0)
    }

    #[tokio::test]
    async fn told_to_look_again_mdns_asks_at_once_and_loses_nothing() {
        let (p, events) = on_loopback(5461);
        let again = Notify::new();
        let mut said = Vec::new();
        // 1 s, 2 s, 4 s: the third question at 3 s, the fourth at 7 s, so none in between by itself.
        let (before, after) = tokio::select! {
            _ = p.hear(events, &again, |e| said.push(e)) => panic!("it stopped hearing"),
            counts = async {
                tokio::time::sleep(Duration::from_millis(3_500)).await;
                let before = asked(&p).await;
                again.notify_one();
                tokio::time::sleep(Duration::from_millis(1_500)).await;
                (before, asked(&p).await)
            } => counts,
        };
        assert!(after >= before + 2, "asked again at once, then a second later: {before}, {after}");
        assert_eq!(said, [], "nobody there");
    }

    #[tokio::test]
    async fn a_device_is_heard_as_it_arrives_and_gone_as_it_leaves() {
        let (stays, events) = on_loopback(5462);
        let again = Notify::new();
        let (said, mut hear) = tokio::sync::mpsc::unbounded_channel();
        let words = music_core::devices::txt(&intro(B, "Phone", true).card, false, true, None);
        let seen = async {
            let (arrives, _events) = on_loopback(5462);
            arrives.announce(B, PORT, &words).unwrap();
            let Some(Event::Heard(h, _)) = hear.recv().await else { panic!("not heard") };
            assert_eq!(h.card.id, B);
            arrives.leave();
            while let Some(e) = hear.recv().await {
                if e == Event::Gone(B.into()) {
                    return;
                }
            }
        };
        tokio::select! {
            _ = stays.hear(events, &again, |e| drop(said.send(e))) => panic!("it stopped hearing"),
            seen = timeout(STEP, seen) => seen.expect("heard, then gone, within seconds"),
        }
    }

    #[test]
    fn only_a_new_address_on_a_local_network_is_a_move() {
        for (ip, is) in [("192.168.1.20", true), ("10.0.0.7", true), ("127.0.0.1", false), ("8.8.8.8", false), ("fe80::1", false)] {
            assert_eq!(moved(&DaemonEvent::IpAdd(ip.parse().unwrap())), is, "{ip}");
        }
        assert!(!moved(&DaemonEvent::IpDel("192.168.1.20".parse().unwrap())), "one gone: mDNS drops who was heard there");
    }

    #[test]
    fn mdns_removals_name_the_device() {
        assert_eq!(event(ServiceEvent::ServiceRemoved(SERVICE.into(), format!("legato-{A}.{SERVICE}"))), Some(Event::Gone(A.into())));
        assert_eq!(event(ServiceEvent::ServiceRemoved(SERVICE.into(), format!("other-1.{SERVICE}"))), None);
        assert_eq!(event(ServiceEvent::ServiceRemoved(SERVICE.into(), format!("legato-nope.{SERVICE}"))), None);
    }
}
