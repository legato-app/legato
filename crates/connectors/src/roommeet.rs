//! A room over the internet, both sides put together (`docs/rooms.md` › Over the internet): a UDP socket and its
//! addresses (`stun`), the offer and answer through a relay (`roomsignal`), the data channel as a stream (`roomlink`)
//! the room's own wire then runs on.

use crate::roomsignal::{Invite, Listening, Offer, RELAYS, Relay, connect};
use crate::{roomlink, roomsignal, stun};
use anyhow::{Result, anyhow};
use std::collections::VecDeque;
use std::net::{IpAddr, SocketAddr};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use str0m::Candidate;
use tokio::io::{AsyncRead, AsyncWrite, DuplexStream};
use tokio::net::{TcpStream, UdpSocket};
use tokio::sync::{Semaphore, mpsc};
use tokio::time::Instant;
use tokio_rustls::client::TlsStream;

/// Data channels being opened at once: an offer past it is left unanswered.
const AT_ONCE: usize = 4;
/// The host waits for offers as long as the room is open: its task is dropped with the room.
const FOREVER: Duration = Duration::from_secs(365 * 24 * 3600);

/// A relay's connection, as `connect` makes it.
pub type Tls = TlsStream<TcpStream>;

/// The host's: listening on this relay for the invite's offers.
pub async fn listen(relay: &str, invite: Invite) -> Result<Listening<Tls>> {
    Listening::start(connect(relay).await?, invite).await
}

/// Every public relay that answers, reached at once: the offer goes through all of them, since the host may have
/// reached only one.
pub async fn relays() -> Result<Vec<Relay<Tls>>> {
    let reached: Vec<Relay<Tls>> = futures_util::future::join_all(RELAYS.map(connect)).await.into_iter().filter_map(Result::ok).collect();
    if reached.is_empty() {
        return Err(anyhow!("No relay reachable"));
    }
    Ok(reached)
}

/// The offers a host already took, by event id: a listener's offer comes through every relay, answered once.
#[derive(Clone, Default)]
pub struct Heard(Arc<Mutex<VecDeque<String>>>);

impl Heard {
    /// Ids kept: far more than offers in flight at once.
    const KEPT: usize = 64;

    /// True the first time `id` is heard.
    pub fn first(&self, id: &str) -> bool {
        let mut ids = self.0.lock().unwrap();
        if ids.iter().any(|known| known == id) {
            return false;
        }
        if ids.len() == Self::KEPT {
            ids.pop_front();
        }
        ids.push_back(id.to_string());
        true
    }
}

/// A step of the meeting worth a diagnostics line: our own words and a detail, never a name.
pub type Note = Arc<dyn Fn(&'static str, &str) + Send + Sync>;

/// A socket on this device's address `local`, and what the other side may try: that address, and the public one `stun`
/// saw (none: the local network's only, noted when STUN was asked).
async fn socket(local: IpAddr, stun_server: Option<(&str, u16)>, note: &Note) -> Result<(UdpSocket, Vec<Candidate>)> {
    let socket = UdpSocket::bind(SocketAddr::new(local, 0)).await?;
    let public = match stun_server {
        Some(server) => stun::public_address(&socket, server).await.map_err(|e| note("no public address, only the local network can reach this side", &e.to_string())).ok(),
        None => None,
    };
    let candidates = roomlink::candidates(socket.local_addr()?, public);
    Ok((socket, candidates))
}

/// The listener's side: the stream to the invite's host, the offer sent through every relay given.
pub async fn join<S: AsyncRead + AsyncWrite + Unpin>(mut relays: Vec<Relay<S>>, invite: Invite, local: IpAddr, stun_server: Option<(&str, u16)>, note: Note) -> Result<DuplexStream> {
    let (socket, candidates) = socket(local, stun_server, &note).await?;
    let asked = note.clone();
    roomlink::dial(socket, candidates, |offer| async move {
        let answer = roomsignal::ask(&mut relays, &invite, &offer).await?;
        asked("the host answered, opening the direct link", "");
        Ok(answer)
    })
    .await
}

/// What a host's listening shares across its relays.
#[derive(Clone)]
pub struct Hosting {
    pub local: IpAddr,
    pub stun_server: Option<(&'static str, u16)>,
    /// Shared by the relays listened on, so an offer heard on two is answered once.
    pub heard: Heard,
    pub note: Note,
}

/// The host's side: answers every offer heard (once, whichever relay brought it), each stream opened handed to
/// `opened`, until the relay refuses or goes (the error says which). Each offer's address is asked for beside the others
/// (STUN takes seconds).
pub async fn host<S: AsyncRead + AsyncWrite + Unpin>(mut listening: Listening<S>, hosting: Hosting, opened: impl Fn(DuplexStream) + Clone + Send + 'static) -> anyhow::Error {
    let slots = Arc::new(Semaphore::new(AT_ONCE));
    // The answers come back here: the relay connection is this loop's alone.
    let (answered, mut answers) = mpsc::unbounded_channel::<(Offer, String)>();
    loop {
        tokio::select! {
            heard = listening.next(Instant::now() + FOREVER) => {
                let offer = match heard {
                    Ok(offer) => offer,
                    Err(e) => return e,
                };
                if !hosting.heard.first(offer.id()) {
                    continue;
                }
                let Ok(slot) = slots.clone().try_acquire_owned() else {
                    (hosting.note)("an offer was left unanswered, too many at once", "");
                    continue;
                };
                (hosting.note)("a listener's offer was heard", "");
                let (answered, opened, hosting) = (answered.clone(), opened.clone(), hosting.clone());
                tokio::spawn(async move {
                    // An offer that can't be answered is that listener's trouble, not the room's.
                    let (socket, candidates) = match socket(hosting.local, hosting.stun_server, &hosting.note).await {
                        Ok(made) => made,
                        Err(e) => return (hosting.note)("no socket for a listener", &e.to_string()),
                    };
                    let (answer, opening) = match roomlink::accept(socket, candidates, &offer.sdp) {
                        Ok(accepted) => accepted,
                        Err(e) => return (hosting.note)("a listener's offer couldn't be answered", &e.to_string()),
                    };
                    let _ = answered.send((offer, answer));
                    match opening.await {
                        Ok(stream) => {
                            (hosting.note)("the direct link to a listener opened", "");
                            opened(stream);
                        }
                        Err(e) => (hosting.note)("the direct link to a listener didn't open", &e.to_string()),
                    }
                    drop(slot);
                });
            }
            Some((offer, answer)) = answers.recv() => {
                if let Err(e) = listening.answer(&offer, &answer).await {
                    return e;
                }
            }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::rooms::{Host, SILENT, join_over};
    use crate::roomsignal::tests::{mock_relay, relay};
    use tokio::net::TcpListener;

    fn quiet() -> Note {
        Arc::new(|_, _| {})
    }

    fn hosting(stun_server: Option<(&'static str, u16)>, heard: Heard) -> Hosting {
        Hosting { local: "127.0.0.1".parse().unwrap(), stun_server, heard, note: quiet() }
    }

    fn invite() -> Invite {
        Invite { id: "0123456789abcdef".into(), code: "042917".into() }
    }

    fn room() -> Arc<Host> {
        let (events, kept) = mpsc::unbounded_channel();
        std::mem::forget(kept);
        let listener = std::net::TcpListener::bind("127.0.0.1:0").unwrap();
        listener.set_nonblocking(true).unwrap();
        Arc::new(Host::start(TcpListener::from_std(listener).unwrap(), "Salon".into(), "TOUR".into(), "042917".into(), events))
    }

    #[tokio::test]
    async fn an_invite_leads_into_the_room_through_the_relay() {
        let relay_address = mock_relay(false).await;
        let room = room();
        let listening = Listening::start(relay(relay_address).await, invite()).await.unwrap();
        tokio::spawn(host(listening, hosting(None, Heard::default()), move |stream| room.take(stream)));
        tokio::time::sleep(Duration::from_millis(100)).await;
        let stream = join(vec![relay(relay_address).await], invite(), "127.0.0.1".parse().unwrap(), None, quiet()).await.unwrap();
        let joined = join_over(stream, "042917", "Far", SILENT).await.unwrap();
        assert_eq!(joined.welcome.people, vec!["Far".to_string()]);
    }

    #[tokio::test]
    async fn a_host_on_two_relays_answers_an_offer_sent_through_both_once() {
        let (first, second) = (mock_relay(false).await, mock_relay(false).await);
        let room = room();
        let heard = Heard::default();
        let opened = Arc::new(std::sync::atomic::AtomicUsize::new(0));
        for address in [first, second] {
            let listening = Listening::start(relay(address).await, invite()).await.unwrap();
            let (room, opened) = (room.clone(), opened.clone());
            tokio::spawn(host(listening, hosting(None, heard.clone()), move |stream| {
                opened.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
                room.take(stream);
            }));
        }
        tokio::time::sleep(Duration::from_millis(100)).await;
        let stream = join(vec![relay(first).await, relay(second).await], invite(), "127.0.0.1".parse().unwrap(), None, quiet()).await.unwrap();
        let joined = join_over(stream, "042917", "Far", SILENT).await.unwrap();
        assert_eq!(joined.welcome.people, vec!["Far".to_string()]);
        tokio::time::sleep(Duration::from_millis(300)).await;
        assert_eq!(opened.load(std::sync::atomic::Ordering::SeqCst), 1, "the offer was answered twice");
    }

    #[test]
    fn an_offer_is_heard_once_and_old_ones_are_forgotten() {
        let heard = Heard::default();
        assert!(heard.first("a"));
        assert!(!heard.first("a"));
        for n in 0..Heard::KEPT {
            assert!(heard.first(&n.to_string()));
        }
        assert!(heard.first("a"), "kept only the latest");
    }

    #[tokio::test]
    async fn a_second_guest_does_not_wait_for_the_first_ones_address() {
        let relay_address = mock_relay(false).await;
        // A STUN server that never answers: the host spends 3 s on each offer's public address.
        let silent = UdpSocket::bind("127.0.0.1:0").await.unwrap();
        let port = silent.local_addr().unwrap().port();
        let listening = Listening::start(relay(relay_address).await, invite()).await.unwrap();
        let stun_server: &'static str = "127.0.0.1";
        tokio::spawn(async move { host(listening, hosting(Some((stun_server, port)), Heard::default()), drop).await });
        tokio::time::sleep(Duration::from_millis(100)).await;
        let guest = || async { join(vec![relay(relay_address).await], invite(), "127.0.0.1".parse().unwrap(), None, quiet()).await };
        let started = Instant::now();
        let (first, second) = tokio::join!(guest(), guest());
        assert!(first.is_ok() && second.is_ok());
        assert!(started.elapsed() < Duration::from_secs(5), "{:?}", started.elapsed());
        drop(silent);
    }
}
