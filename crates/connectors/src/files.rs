//! The file sync's wire, its sealed frames (design: plan-v2 "Sync Mode carries every local file", `docs/sync-mode.md`).
//! Nothing here knows what a message means (a list, a `Get`, a file's bytes): that is the next layer's. This one makes a
//! connection between two trusted devices that is sealed, ordered, bounded and that says when it was cut.
//!
//! - One connection = one SPAKE2 from the pair key (an identity of its own, not `Sync`'s), so one fresh key: a cut flow is
//!   never resumed, a new connection has another key, and no (key, nonce) pair can come back.
//! - Two subkeys by HKDF-SHA256, one per direction (a frame sent back to its sender never opens), and a counter nonce per
//!   direction that refuses to overflow (a frame replayed, dropped or swapped never opens).
//! - Each side says in a first sealed message whether it has AES in hardware: AES-256-GCM when both do, else
//!   ChaCha20-Poly1305, both from ring. The message is sealed, so nobody lowers the choice; the data keys are derived
//!   again for the chosen cipher.
//! - A frame is 4 bytes of length, the sealed message (at most 256 KiB), the length in the authenticated data. A direction
//!   ends with a sealed `Done`: the end of the stream without it is a cut. 10 seconds without a byte is a cut.
//! - The first connection of a session, the control, is given a 16-byte random token; every data flow starts with it,
//!   or is closed. The device that opened the control opens the flows.
//! - Sockets, on the dialer and on every accepted one: `IP_TTL = 1` and `IPV6_UNICAST_HOPS = 1` (a packet dies at the first
//!   router: the one thing that keeps a full VPN's tunnel out of it on Linux, Android and macOS, where binding an address
//!   does not pin the route), the dialer binds on the interface's address before it connects (`link::link` says which),
//!   and once connected, on both ends, `same_link(local, peer)` is asked again: refused, the connection is closed. The
//!   caller gives its list of interfaces (`Interfaces`, listed again at each question) and the rule is run here: no caller
//!   can pass a rule of its own.
//!   Not here: `SO_BINDTODEVICE`, `IP_BOUND_IF`, Android's `Network.bindSocket`.

use crate::devices::{GO, Hello, Incoming, greet, pair_id, reached, spake};
use anyhow::{Result, anyhow, bail, ensure};
use music_core::filesync::link::{Interface, same_link};
use ring::aead::{AES_256_GCM, Aad, Algorithm, CHACHA20_POLY1305, LessSafeKey, Nonce, UnboundKey};
use ring::hkdf::{HKDF_SHA256, KeyType, Salt};
use ring::rand::{SecureRandom, SystemRandom};
use socket2::SockRef;
use std::collections::HashSet;
use std::fmt;
use std::io;
use std::net::SocketAddr;
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, AsyncWriteExt, ReadHalf, WriteHalf};
use tokio::net::{TcpSocket, TcpStream};
use tokio::time::timeout;

/// Bytes of payload in one frame, at most.
pub const FRAME_MAX: usize = 256 << 10;
const TAG: usize = 16;
/// No byte for this long: the connection is cut. Also the handshake's whole time.
const IDLE: Duration = Duration::from_secs(10);
const LABEL: &str = "legato-files-v1";
const DATA: u8 = 0;
const DONE: u8 = 1;
const CONTROL: u8 = 0;
const FLOW: u8 = 1;
const DEAD: &str = "The channel is dead after an error";

/// The connection ended, or went silent, before the other side said `Done`.
#[derive(Debug)]
pub struct Cut;

impl fmt::Display for Cut {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("The connection was cut")
    }
}

impl std::error::Error for Cut {}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Cipher {
    Aes,
    ChaCha,
}

impl Cipher {
    fn algorithm(self) -> &'static Algorithm {
        match self {
            Cipher::Aes => &AES_256_GCM,
            Cipher::ChaCha => &CHACHA20_POLY1305,
        }
    }

    fn name(self) -> &'static str {
        match self {
            Cipher::Aes => "aes-256-gcm",
            Cipher::ChaCha => "chacha20-poly1305",
        }
    }
}

/// Does this device have AES in hardware (a software AES is slower than ChaCha20 and leaks by its timing)?
pub fn has_aes() -> bool {
    #[cfg(any(target_arch = "x86", target_arch = "x86_64"))]
    {
        is_x86_feature_detected!("aes") && is_x86_feature_detected!("pclmulqdq")
    }
    #[cfg(target_arch = "aarch64")]
    {
        std::arch::is_aarch64_feature_detected!("aes") && std::arch::is_aarch64_feature_detected!("pmull")
    }
    #[cfg(not(any(target_arch = "x86", target_arch = "x86_64", target_arch = "aarch64")))]
    {
        false
    }
}

struct Len32;

impl KeyType for Len32 {
    fn len(&self) -> usize {
        32
    }
}

/// One of the two keys of a connection: the stage (`hello` for the first exchange, `data` after), the cipher chosen for
/// it and the direction (`up` = from the device that dialed), so no two keys of a connection are alike.
fn derive(secret: &[u8], stage: &str, cipher: Cipher, up: bool) -> [u8; 32] {
    let direction = if up { "up" } else { "down" };
    let mut key = [0u8; 32];
    Salt::new(HKDF_SHA256, &[]).extract(secret).expand(&[LABEL.as_bytes(), stage.as_bytes(), cipher.name().as_bytes(), direction.as_bytes()], Len32).expect("32 bytes of SHA-256 output").fill(&mut key).expect("32 bytes");
    key
}

/// One direction: its key and the counter of the next frame, never used twice and never past the end.
struct Half {
    key: LessSafeKey,
    next: u64,
}

impl Half {
    fn new(cipher: Cipher, key: &[u8; 32]) -> Half {
        Half { key: LessSafeKey::new(UnboundKey::new(cipher.algorithm(), key).expect("a 32-byte key")), next: 0 }
    }

    /// The nonce of the next frame. The last counter is never used: a connection that long is closed instead.
    fn nonce(&mut self) -> Result<Nonce> {
        let now = self.next;
        self.next = now.checked_add(1).ok_or_else(|| anyhow!("Too many frames on one connection"))?;
        let mut bytes = [0u8; 12];
        bytes[4..].copy_from_slice(&now.to_be_bytes());
        Ok(Nonce::assume_unique_for_key(bytes))
    }
}

/// An I/O error as the caller will act on it: the connection going away (the end of the stream, a reset, an abort, a
/// broken pipe, a timeout, an unreachable host or network: a Wi-Fi that drops) is `Cut`, which a resume answers; anything else is told as it is.
fn cut_or(error: io::Error) -> anyhow::Error {
    match error.kind() {
        io::ErrorKind::UnexpectedEof
        | io::ErrorKind::ConnectionReset
        | io::ErrorKind::ConnectionAborted
        | io::ErrorKind::BrokenPipe
        | io::ErrorKind::TimedOut
        | io::ErrorKind::HostUnreachable
        | io::ErrorKind::NetworkUnreachable
        | io::ErrorKind::NetworkDown
        | io::ErrorKind::NotConnected => anyhow!(Cut),
        _ => error.into(),
    }
}

/// The receiving direction of a connection: its key and counter, and the frame being read (so a read that is dropped
/// half way, the losing branch of a `select!`, goes on where it was).
struct ReadState {
    open: Half,
    /// Length, sealed message: one buffer for every frame.
    buf: Vec<u8>,
    /// Bytes of `buf[..target]` already read; `target` is 0 between two frames, 4 for a length, then the whole frame.
    have: usize,
    target: usize,
    got_done: bool,
    dead: bool,
    idle: Duration,
    /// When a byte last came: the silence is counted from here, not from the start of each call, so that a `recv` dropped
    /// and called again by a faster heartbeat still sees a peer that has gone.
    last_byte: tokio::time::Instant,
}

impl ReadState {
    fn new(cipher: Cipher, key: &[u8; 32]) -> ReadState {
        ReadState { open: Half::new(cipher, key), buf: Vec::with_capacity(4096), have: 0, target: 0, got_done: false, dead: false, idle: IDLE, last_byte: tokio::time::Instant::now() }
    }

    /// See `Reader::recv`.
    async fn recv<'a, R: AsyncRead + Unpin>(&'a mut self, io: &mut R) -> Result<Option<&'a [u8]>> {
        let idle = self.idle;
        self.recv_within(io, idle).await
    }

    /// See `Reader::recv_within`.
    async fn recv_within<'a, R: AsyncRead + Unpin>(&'a mut self, io: &mut R, idle: Duration) -> Result<Option<&'a [u8]>> {
        ensure!(!self.dead, DEAD);
        if self.got_done {
            return Ok(None);
        }
        let plain = match self.read_and_open(io, idle).await {
            Ok(plain) => plain,
            Err(error) => {
                self.dead = true;
                return Err(error);
            }
        };
        match self.buf[4] {
            DATA => Ok(Some(&self.buf[5..4 + plain])),
            DONE if plain == 1 => {
                self.got_done = true;
                Ok(None)
            }
            _ => {
                self.dead = true;
                bail!("Bad frame")
            }
        }
    }

    /// One frame read whole and opened in `buf`: the plaintext's length. Cancel-safe up to the opening: what was read is
    /// kept in `have`, and a call that comes after a dropped one reads on.
    async fn read_and_open<R: AsyncRead + Unpin>(&mut self, io: &mut R, idle: Duration) -> Result<usize> {
        if self.target == 0 {
            self.buf.clear();
            self.buf.resize(4, 0);
            (self.have, self.target) = (0, 4);
            // A new wait begins now: the time spent between two frames (a disk that hashes, a user who thinks) is not
            // silence. Calls dropped and made again within one wait keep this start, so a faster heartbeat still sees a
            // peer that went.
            self.last_byte = tokio::time::Instant::now();
        }
        loop {
            while self.have < self.target {
                self.have += read_some(io, &mut self.buf[self.have..self.target], &mut self.last_byte, idle).await?;
            }
            if self.target > 4 {
                break;
            }
            let sealed = u32::from_be_bytes([self.buf[0], self.buf[1], self.buf[2], self.buf[3]]) as usize;
            ensure!((1 + TAG..=FRAME_MAX + 1 + TAG).contains(&sealed), "Frame too big or too small");
            self.target = 4 + sealed;
            self.buf.resize(self.target, 0);
        }
        self.target = 0;
        let length = [self.buf[0], self.buf[1], self.buf[2], self.buf[3]];
        let nonce = self.open.nonce()?;
        Ok(self.open.key.open_in_place(nonce, Aad::from(length), &mut self.buf[4..]).map_err(|_| anyhow!("Bad frame"))?.len())
    }
}

/// The sending direction of a connection.
struct WriteState {
    seal: Half,
    buf: Vec<u8>,
    sent_done: bool,
    dead: bool,
    idle: Duration,
}

impl WriteState {
    fn new(cipher: Cipher, key: &[u8; 32]) -> WriteState {
        WriteState { seal: Half::new(cipher, key), buf: Vec::with_capacity(4096), sent_done: false, dead: false, idle: IDLE }
    }

    /// See `Writer::send`.
    async fn send<W: AsyncWrite + Unpin>(&mut self, io: &mut W, payload: &[u8]) -> Result<()> {
        ensure!(payload.len() <= FRAME_MAX, "Too big for a frame");
        self.frame(io, DATA, payload).await
    }

    /// See `Writer::finish`.
    async fn finish<W: AsyncWrite + Unpin>(&mut self, io: &mut W) -> Result<()> {
        self.frame(io, DONE, &[]).await?;
        self.sent_done = true;
        Ok(())
    }

    async fn frame<W: AsyncWrite + Unpin>(&mut self, io: &mut W, kind: u8, payload: &[u8]) -> Result<()> {
        ensure!(!self.dead, DEAD);
        ensure!(!self.sent_done, "Already finished");
        // Dead until the write is over: a call dropped half way leaves half a frame on the wire.
        self.dead = true;
        let sent = self.seal_and_write(io, kind, payload).await;
        self.dead = sent.is_err();
        sent
    }

    async fn seal_and_write<W: AsyncWrite + Unpin>(&mut self, io: &mut W, kind: u8, payload: &[u8]) -> Result<()> {
        let length = ((1 + payload.len() + TAG) as u32).to_be_bytes();
        self.buf.clear();
        self.buf.extend_from_slice(&length);
        self.buf.push(kind);
        self.buf.extend_from_slice(payload);
        let nonce = self.seal.nonce()?;
        let tag = self.seal.key.seal_in_place_separate_tag(nonce, Aad::from(length), &mut self.buf[4..]).map_err(|_| anyhow!("Encrypt failed"))?;
        self.buf.extend_from_slice(tag.as_ref());
        timeout(self.idle, io.write_all(&self.buf)).await.map_err(|_| anyhow!(Cut))?.map_err(cut_or)
    }
}

/// A sealed connection. `S` is a `TcpStream`; a test gives it any pair of pipes.
///
/// After any error from `send`, `finish` or `recv` (a cut, a frame out of step or altered, a counter at its end) the
/// channel is dead and every later call fails at once: a nonce is spent and the stream is out of step, so nothing more
/// can be read or sealed on it. A message too big for a frame is the caller's mistake and does not kill it.
/// `send` and `finish` are not cancel-safe (a write dropped half way leaves half a frame: the other side reads a bad
/// frame); `recv` is. To read and write at once, `split` it.
pub struct Channel<S> {
    io: S,
    cipher: Cipher,
    read: ReadState,
    write: WriteState,
}

impl<S: AsyncRead + AsyncWrite + Unpin> Channel<S> {
    /// A channel over a connection that already has its keys (a test of the exchange builds its own).
    #[cfg(test)]
    pub(crate) fn keyed_for_test(io: S, cipher: Cipher, send: &[u8; 32], receive: &[u8; 32]) -> Channel<S> {
        Channel::keyed(io, cipher, send, receive)
    }

    /// Both directions' silence limit, for a test that cannot wait 10 s.
    #[cfg(test)]
    pub(crate) fn set_idle(&mut self, idle: Duration) {
        (self.read.idle, self.write.idle) = (idle, idle);
    }

    fn keyed(io: S, cipher: Cipher, send: &[u8; 32], receive: &[u8; 32]) -> Channel<S> {
        Channel { io, cipher, read: ReadState::new(cipher, receive), write: WriteState::new(cipher, send) }
    }

    /// The same connection under other keys and nonces from zero (the first exchange said which cipher).
    fn rekeyed(self, cipher: Cipher, send: &[u8; 32], receive: &[u8; 32]) -> Channel<S> {
        Channel { cipher, read: ReadState::new(cipher, receive), write: WriteState::new(cipher, send), ..self }
    }

    pub fn cipher(&self) -> Cipher {
        self.cipher
    }

    /// The connection under the channel (its addresses, its socket options).
    pub fn get_ref(&self) -> &S {
        &self.io
    }

    /// One message of at most `FRAME_MAX` bytes. Not cancel-safe.
    pub async fn send(&mut self, payload: &[u8]) -> Result<()> {
        ensure!(!self.read.dead, DEAD);
        self.write.send(&mut self.io, payload).await
    }

    /// Says nothing more will come from here: the other side's `recv` gives None. Required, or it reads a cut. Not
    /// cancel-safe.
    pub async fn finish(&mut self) -> Result<()> {
        ensure!(!self.read.dead, DEAD);
        self.write.finish(&mut self.io).await
    }

    /// The next message, or None once the other side said `Done` (and then every time). A connection that ends before that,
    /// or stays silent, is `Cut`; a frame that is not the next one of this direction, altered or too big is an error.
    /// Cancel-safe: a call dropped half way (a `select!` that went another way) leaves the frame partly read, and the
    /// next call reads on.
    pub async fn recv(&mut self) -> Result<Option<&[u8]>> {
        ensure!(!self.write.dead, DEAD);
        self.read.recv(&mut self.io).await
    }

    /// The two directions apart, to read in one task and write in another. Each half is dead after its own errors: the
    /// reader's `recv` is cancel-safe, the writer's `send` and `finish` are not.
    pub fn split(self) -> (Reader<ReadHalf<S>>, Writer<WriteHalf<S>>) {
        let (read, write) = tokio::io::split(self.io);
        (Reader { io: read, state: self.read }, Writer { io: write, state: self.write })
    }
}

/// The receiving half of a split channel.
pub struct Reader<R> {
    io: R,
    state: ReadState,
}

impl<R: AsyncRead + Unpin> Reader<R> {
    /// The next message, or None once the other side said `Done`. As `Channel::recv`; cancel-safe.
    pub async fn recv(&mut self) -> Result<Option<&[u8]>> {
        self.state.recv(&mut self.io).await
    }

    /// `recv`, with `idle` as the silence that is a cut for this wait instead of the usual 10 s: for the one that waits on
    /// a peer who may be busy with something other than the network.
    pub async fn recv_within(&mut self, idle: Duration) -> Result<Option<&[u8]>> {
        self.state.recv_within(&mut self.io, idle).await
    }
}

/// The sending half of a split channel.
pub struct Writer<W> {
    io: W,
    state: WriteState,
}

impl<W: AsyncWrite + Unpin> Writer<W> {
    /// One message of at most `FRAME_MAX` bytes. Not cancel-safe: finish the call, or drop the connection.
    pub async fn send(&mut self, payload: &[u8]) -> Result<()> {
        self.state.send(&mut self.io, payload).await
    }

    /// Says nothing more will come from here. Not cancel-safe.
    pub async fn finish(&mut self) -> Result<()> {
        self.state.finish(&mut self.io).await
    }
}

/// Reads at least a byte into `buf`; `idle` after the last byte that came is the limit, whatever the number of calls. The
/// end of the stream or silence is `Cut`.
async fn read_some<R: AsyncRead + Unpin>(io: &mut R, buf: &mut [u8], last_byte: &mut tokio::time::Instant, idle: Duration) -> Result<usize> {
    match tokio::time::timeout_at(*last_byte + idle, io.read(buf)).await {
        Ok(Ok(0)) | Err(_) => Err(anyhow!(Cut)),
        Ok(Ok(read)) => {
            *last_byte = tokio::time::Instant::now();
            Ok(read)
        }
        Ok(Err(error)) => Err(cut_or(error)),
    }
}

/// What a control connection gives: 16 random bytes that every data flow of the session starts with.
#[derive(Clone, Copy, PartialEq, Eq, Hash)]
pub struct Token([u8; 16]);

impl Token {
    fn random() -> Result<Token> {
        let mut bytes = [0u8; 16];
        SystemRandom::new().fill(&mut bytes).map_err(|_| anyhow!("No randomness"))?;
        Ok(Token(bytes))
    }
}

// Never in a log.
impl fmt::Debug for Token {
    fn fmt(&self, f: &mut fmt::Formatter) -> fmt::Result {
        f.write_str("Token(..)")
    }
}

/// The sessions this device serves, each by the device it is with and its token: a flow whose token is not here for the
/// device that sends it is closed (a token is of no use to another device, nor to another session).
#[derive(Clone, Default)]
pub struct Registry(Arc<Mutex<HashSet<(String, Token)>>>);

impl Registry {
    pub fn new() -> Registry {
        Registry::default()
    }

    fn tokens(&self) -> std::sync::MutexGuard<'_, HashSet<(String, Token)>> {
        self.0.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
    }
}

/// A session being served: its token is valid until this is dropped (the control connection is over).
pub struct Live {
    registry: Registry,
    peer: String,
    token: Token,
}

impl Live {
    pub fn token(&self) -> Token {
        self.token
    }

    /// The device the session is with.
    pub fn peer(&self) -> &str {
        &self.peer
    }
}

impl Drop for Live {
    fn drop(&mut self) {
        self.registry.tokens().remove(&(self.peer.clone(), self.token));
    }
}

/// What a connection that was accepted turned out to be.
pub enum Accepted<S = TcpStream> {
    /// The start of a session: its token was given to the other side, and holds as long as `live` does.
    Control { channel: Channel<S>, live: Live },
    /// One of a session's data flows, and the token of the session it belongs to (for the device that sent it).
    Flow { channel: Channel<S>, token: Token },
}

/// This device's interfaces, as the system and the platform say them (`music_core::filesync::link::Interface`), listed
/// again each time it is called (a network comes and goes). The only thing about the network a caller gives.
pub type Interfaces<'a> = &'a (dyn Fn() -> Vec<Interface> + Send + Sync);

/// Are these two socket addresses (this one's own, the other end's) on one local link? Only `on_link` makes the real one;
/// a test of this module gives its own, because loopback is never a link.
type OnLink<'a> = &'a (dyn Fn(SocketAddr, SocketAddr) -> bool + Send + Sync);

/// The rule of `same_link` over the interfaces `interfaces` lists.
fn on_link(interfaces: Interfaces<'_>) -> impl Fn(SocketAddr, SocketAddr) -> bool + Send + Sync + '_ {
    move |local, peer| same_link(local, peer, &interfaces())
}

/// What the file sync needs of a connection that is up: both ends on one link, as `on_link` says.
fn ensure_on_link(stream: &TcpStream, on_link: OnLink) -> Result<()> {
    // The sockets' own addresses: an IPv6 link-local one carries the interface it is on.
    ensure!(on_link(stream.local_addr()?, stream.peer_addr()?), "Not on the same local link");
    Ok(())
}

/// The trusted device on the other end, as the caller knows it.
pub struct Trusted<'a> {
    pub me: &'a str,
    pub peer: &'a str,
    /// The pair key kept for it.
    pub key: &'a [u8; 32],
    /// The `files` its last intro said: 0 and nothing is sent (an older app drops the hello).
    pub files: u32,
    /// This device's interfaces: both ends of every connection are asked about them (`same_link`).
    pub interfaces: Interfaces<'a>,
}

/// What the dialer asks for in its first sealed message.
#[derive(Clone, Copy)]
enum Request {
    Control,
    Flow(Token),
}

fn say(aes: bool, request: Option<Request>) -> Vec<u8> {
    let mut message = vec![u8::from(aes)];
    match request {
        Some(Request::Control) => message.push(CONTROL),
        Some(Request::Flow(token)) => {
            message.push(FLOW);
            message.extend_from_slice(&token.0);
        }
        None => {}
    }
    message
}

fn aes_said(message: &[u8]) -> Result<bool> {
    match message.first() {
        Some(0) => Ok(false),
        Some(1) => Ok(true),
        _ => bail!("Bad first message"),
    }
}

fn token_of(bytes: &[u8]) -> Result<Token> {
    Ok(Token(bytes.try_into().map_err(|_| anyhow!("Bad token"))?))
}

/// The dialer's side, from SPAKE2 on: the first exchange, then the data keys. `Some` token for a control.
async fn dial_over<S: AsyncRead + AsyncWrite + Unpin>(mut io: S, trusted: &Trusted<'_>, request: Request, aes: bool) -> Result<(Channel<S>, Option<Token>)> {
    timeout(IDLE, async {
        let secret = spake(&mut io, trusted.key, &pair_id(LABEL, trusted.me, trusted.peer)).await.map_err(|error| match error.downcast::<io::Error>() {
            Ok(error) => cut_or(error),
            Err(error) => error,
        })?;
        let mut first = Channel::keyed(io, Cipher::ChaCha, &derive(&secret, "hello", Cipher::ChaCha, true), &derive(&secret, "hello", Cipher::ChaCha, false));
        first.send(&say(aes, Some(request))).await?;
        let reply = first.recv().await?.ok_or_else(|| anyhow!(Cut))?;
        let both = aes && aes_said(reply)?;
        let token = match request {
            Request::Control => Some(token_of(reply.get(1..).unwrap_or_default())?),
            Request::Flow(_) => {
                ensure!(reply.len() == 1, "Bad reply");
                None
            }
        };
        let cipher = if both { Cipher::Aes } else { Cipher::ChaCha };
        Ok((first.rekeyed(cipher, &derive(&secret, "data", cipher, true), &derive(&secret, "data", cipher, false)), token))
    })
    .await
    .map_err(|_| anyhow!(Cut))?
}

/// The acceptor's side, from SPAKE2 on. A flow whose token `registry` does not hold is an error: the connection is dropped.
async fn accept_over<S: AsyncRead + AsyncWrite + Unpin>(mut io: S, me: &str, from: &str, key: &[u8; 32], registry: &Registry, aes: bool) -> Result<Accepted<S>> {
    timeout(IDLE, async {
        let secret = spake(&mut io, key, &pair_id(LABEL, me, from)).await?;
        let mut first = Channel::keyed(io, Cipher::ChaCha, &derive(&secret, "hello", Cipher::ChaCha, false), &derive(&secret, "hello", Cipher::ChaCha, true));
        let asked = first.recv().await?.ok_or_else(|| anyhow!(Cut))?;
        let both = aes && aes_said(asked)?;
        let (live, flow) = match asked.get(1..) {
            Some([CONTROL]) => {
                let token = Token::random()?;
                registry.tokens().insert((from.to_string(), token));
                (Some(Live { registry: registry.clone(), peer: from.to_string(), token }), None)
            }
            Some([FLOW, token @ ..]) => {
                let token = token_of(token)?;
                ensure!(registry.tokens().contains(&(from.to_string(), token)), "No such session");
                (None, Some(token))
            }
            _ => bail!("Bad first message"),
        };
        first.send(&say(aes, None).into_iter().chain(live.iter().flat_map(|live| live.token.0)).collect::<Vec<u8>>()).await?;
        let cipher = if both { Cipher::Aes } else { Cipher::ChaCha };
        let channel = first.rekeyed(cipher, &derive(&secret, "data", cipher, false), &derive(&secret, "data", cipher, true));
        match (live, flow) {
            (Some(live), _) => Ok(Accepted::Control { channel, live }),
            (None, Some(token)) => Ok(Accepted::Flow { channel, token }),
            (None, None) => bail!("Bad first message"),
        }
    })
    .await
    .map_err(|_| anyhow!(Cut))?
}

/// `IP_TTL = 1` and `IPV6_UNICAST_HOPS = 1`: a packet dies at the first router. The limit of the socket's own family must
/// be set; the other may be refused by the system (an IPv4 socket has no hop limit).
fn one_hop(socket: SockRef<'_>, v4: bool) -> io::Result<()> {
    let (own, other) = if v4 { (socket.set_ttl_v4(1), socket.set_unicast_hops_v6(1)) } else { (socket.set_unicast_hops_v6(1), socket.set_ttl_v4(1)) };
    let _ = other;
    own
}

/// `local` as the address to bind on: any port, and everything else kept (an IPv6 link-local address carries its
/// interface in its scope: without it the bind fails).
fn bind_address(mut local: SocketAddr) -> SocketAddr {
    local.set_port(0);
    local
}

/// A connection to `addr` from `local` (an interface's address, with its scope: its port is not used) with one hop to
/// live, both set before it connects.
async fn connect(addr: SocketAddr, local: SocketAddr) -> Result<TcpStream> {
    ensure!(addr.is_ipv4() == local.is_ipv4(), "Not the same kind of address");
    let socket = if addr.is_ipv4() { TcpSocket::new_v4()? } else { TcpSocket::new_v6()? };
    one_hop(SockRef::from(&socket), addr.is_ipv4())?;
    socket.bind(bind_address(local))?;
    reached(timeout(IDLE, socket.connect(addr)).await)
}

async fn dial(addr: SocketAddr, local: SocketAddr, trusted: &Trusted<'_>, request: Request, aes: bool, on_link: OnLink<'_>) -> Result<(Channel<TcpStream>, Option<Token>)> {
    ensure!(trusted.files >= 1, "That device does not say it syncs files");
    let hello = Hello::Files { from: trusted.me.into(), to: trusted.peer.into() };
    let stream = connect(addr, local).await?;
    // Up, and on one link on both ends: else closed before a word is said.
    ensure_on_link(&stream, on_link)?;
    let stream = greet(stream, hello).await?;
    dial_over(stream, trusted, request, aes).await
}

/// Opens a session with `trusted` at `addr`, from `local`: the control connection and the token its flows start with.
pub async fn control(addr: SocketAddr, local: SocketAddr, trusted: &Trusted<'_>) -> Result<(Channel<TcpStream>, Token)> {
    control_with(addr, local, trusted, &on_link(trusted.interfaces)).await
}

async fn control_with(addr: SocketAddr, local: SocketAddr, trusted: &Trusted<'_>, on_link: OnLink<'_>) -> Result<(Channel<TcpStream>, Token)> {
    let (channel, token) = dial(addr, local, trusted, Request::Control, has_aes(), on_link).await?;
    Ok((channel, token.ok_or_else(|| anyhow!("No token"))?))
}

/// One more data flow of the session `token` names, opened by the device that opened its control.
pub async fn flow(addr: SocketAddr, local: SocketAddr, trusted: &Trusted<'_>, token: Token) -> Result<Channel<TcpStream>> {
    flow_with(addr, local, trusted, token, &on_link(trusted.interfaces)).await
}

async fn flow_with(addr: SocketAddr, local: SocketAddr, trusted: &Trusted<'_>, token: Token, on_link: OnLink<'_>) -> Result<Channel<TcpStream>> {
    Ok(dial(addr, local, trusted, Request::Flow(token), has_aes(), on_link).await?.0)
}

/// A connection whose hello was `Hello::Files` (`Incoming::hello`), from the device `key` is kept for: said go, one hop to
/// live, the link asked again, then the handshake. The caller already checked the hello's `to` and that it knows the device.
pub async fn accept(incoming: Incoming, me: &str, key: &[u8; 32], registry: &Registry, interfaces: Interfaces<'_>) -> Result<Accepted> {
    accept_with(incoming, me, key, registry, &on_link(interfaces)).await
}

async fn accept_with(incoming: Incoming, me: &str, key: &[u8; 32], registry: &Registry, on_link: OnLink<'_>) -> Result<Accepted> {
    let (mut stream, from) = incoming.into_files()?;
    one_hop(SockRef::from(&stream), stream.local_addr()?.is_ipv4())?;
    // Closed without a word (not even a refusal) when the other end is not on this device's link.
    ensure_on_link(&stream, on_link)?;
    stream.write_u8(GO).await?;
    accept_over(stream, me, &from, key, registry, has_aes()).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::devices::incoming;
    use crate::nearby::read_frame_max;
    use serde::{Deserialize, Serialize};
    use tokio::io::{DuplexStream, duplex};
    use tokio::time::timeout;
    use tokio::net::TcpListener;

    const A: &str = "0123456789abcdef0123456789abcdef";
    const B: &str = "fedcba9876543210fedcba9876543210";
    const KEY: [u8; 32] = [7u8; 32];

    /// No interface listed.
    fn none() -> Vec<Interface> {
        Vec::new()
    }

    /// No real network in a test: every pair is on one link, unless the test says otherwise.
    fn anywhere(_: SocketAddr, _: SocketAddr) -> bool {
        true
    }
    const UP: [u8; 32] = [1u8; 32];
    const DOWN: [u8; 32] = [2u8; 32];

    /// Two ends of one connection, keyed as the two sides of a session.
    fn linked(cipher: Cipher) -> (Channel<DuplexStream>, Channel<DuplexStream>) {
        let (x, y) = duplex(1 << 20);
        (Channel::keyed(x, cipher, &UP, &DOWN), Channel::keyed(y, cipher, &DOWN, &UP))
    }

    /// A sender, and the raw other end of its connection: what it wrote comes out of it as bytes.
    fn sender() -> (Channel<DuplexStream>, DuplexStream) {
        let (x, raw) = duplex(1 << 20);
        (Channel::keyed(x, Cipher::ChaCha, &UP, &DOWN), raw)
    }

    /// A receiver for that sender's frames, and the raw end that feeds it.
    fn receiver() -> (Channel<DuplexStream>, DuplexStream) {
        let (x, raw) = duplex(1 << 20);
        (Channel::keyed(x, Cipher::ChaCha, &DOWN, &UP), raw)
    }

    /// The raw frames `payloads` make on the wire, each with its length.
    async fn wire(payloads: &[&[u8]]) -> Vec<Vec<u8>> {
        let (mut from, mut raw) = sender();
        let mut frames = Vec::new();
        for payload in payloads {
            from.send(payload).await.unwrap();
            frames.push(raw_frame(&mut raw).await);
        }
        frames
    }

    /// The next frame on a raw connection, its length included.
    async fn raw_frame(raw: &mut DuplexStream) -> Vec<u8> {
        let mut length = [0u8; 4];
        raw.read_exact(&mut length).await.unwrap();
        let mut frame = length.to_vec();
        frame.resize(4 + u32::from_be_bytes(length) as usize, 0);
        raw.read_exact(&mut frame[4..]).await.unwrap();
        frame
    }

    #[tokio::test]
    async fn messages_arrive_in_order_with_either_cipher_and_a_done_ends_them() {
        for cipher in [Cipher::Aes, Cipher::ChaCha] {
            let (mut a, mut b) = linked(cipher);
            let big = vec![9u8; FRAME_MAX];
            a.send(b"").await.unwrap();
            a.send(b"one").await.unwrap();
            a.send(&big).await.unwrap();
            a.finish().await.unwrap();
            assert_eq!(b.recv().await.unwrap(), Some(&b""[..]));
            assert_eq!(b.recv().await.unwrap(), Some(&b"one"[..]));
            assert_eq!(b.recv().await.unwrap(), Some(big.as_slice()));
            assert_eq!(b.recv().await.unwrap(), None, "{cipher:?}");
            assert_eq!(b.recv().await.unwrap(), None, "and again");
            // And the other way, on its own key.
            b.send(b"back").await.unwrap();
            assert_eq!(a.recv().await.unwrap(), Some(&b"back"[..]));
            assert!(a.send(&vec![0; FRAME_MAX + 1]).await.is_err(), "too big for a frame");
            assert!(a.send(b"after done").await.is_err(), "nothing after Done");
        }
    }

    #[tokio::test]
    async fn a_replayed_frame_is_rejected() {
        let frames = wire(&[b"one", b"two"]).await;
        let (mut to, mut raw) = receiver();
        raw.write_all(&frames[0]).await.unwrap();
        raw.write_all(&frames[0]).await.unwrap();
        assert_eq!(to.recv().await.unwrap(), Some(&b"one"[..]));
        assert!(to.recv().await.is_err(), "the same frame twice");
    }

    #[tokio::test]
    async fn a_dropped_frame_is_rejected() {
        let frames = wire(&[b"one", b"two"]).await;
        let (mut to, mut raw) = receiver();
        raw.write_all(&frames[1]).await.unwrap();
        assert!(to.recv().await.is_err(), "the second without the first");
    }

    #[tokio::test]
    async fn two_frames_swapped_are_rejected() {
        let frames = wire(&[b"one", b"two"]).await;
        let (mut to, mut raw) = receiver();
        raw.write_all(&frames[1]).await.unwrap();
        raw.write_all(&frames[0]).await.unwrap();
        assert!(to.recv().await.is_err());
    }

    #[tokio::test]
    async fn a_truncated_frame_is_a_cut() {
        let frames = wire(&[b"one hundred bytes of music, more or less"]).await;
        for kept in [2, 4, 9, frames[0].len() - 1] {
            let (mut to, mut raw) = receiver();
            raw.write_all(&frames[0][..kept]).await.unwrap();
            drop(raw);
            let error = to.recv().await.unwrap_err();
            assert!(error.is::<Cut>(), "{kept} bytes: {error}");
        }
    }

    #[tokio::test]
    async fn a_frame_sent_back_to_its_sender_is_rejected() {
        let (mut from, mut raw) = sender();
        from.send(b"one").await.unwrap();
        let mut frame = vec![0u8; 4 + 1 + 3 + TAG];
        raw.read_exact(&mut frame).await.unwrap();
        raw.write_all(&frame).await.unwrap();
        assert!(from.recv().await.is_err(), "each direction has its own key");
    }

    #[tokio::test]
    async fn an_altered_frame_or_a_length_past_the_limit_is_rejected() {
        let frames = wire(&[b"one"]).await;
        for place in [4, 5, frames[0].len() - 1] {
            let (mut to, mut raw) = receiver();
            let mut altered = frames[0].clone();
            altered[place] ^= 1;
            raw.write_all(&altered).await.unwrap();
            assert!(to.recv().await.is_err(), "byte {place}");
        }
        // A length no frame may have: refused before any of it is read.
        let (mut to, mut raw) = receiver();
        raw.write_all(&((FRAME_MAX + 1 + TAG + 1) as u32).to_be_bytes()).await.unwrap();
        assert!(to.recv().await.unwrap_err().to_string().contains("too big"));
        let (mut to, mut raw) = receiver();
        raw.write_all(&(TAG as u32).to_be_bytes()).await.unwrap();
        assert!(to.recv().await.is_err(), "no room for a kind");
    }

    #[tokio::test]
    async fn the_end_of_the_stream_without_done_is_a_cut() {
        let (mut a, mut b) = linked(Cipher::ChaCha);
        a.send(b"one").await.unwrap();
        drop(a);
        assert_eq!(b.recv().await.unwrap(), Some(&b"one"[..]));
        assert!(b.recv().await.unwrap_err().is::<Cut>(), "a TCP end is not a Done");
    }

    #[tokio::test]
    async fn ten_seconds_without_a_byte_is_a_cut() {
        let (_a, mut b) = linked(Cipher::ChaCha);
        b.read.idle = Duration::from_millis(50);
        assert!(b.recv().await.unwrap_err().is::<Cut>());
    }

    #[tokio::test]
    async fn silence_is_a_cut_even_when_every_recv_is_dropped_by_a_faster_tick() {
        // The heartbeat's shape: recv raced against a tick that comes before the idle limit, again and again.
        let (_a, mut b) = linked(Cipher::ChaCha);
        b.read.idle = Duration::from_millis(100);
        let waiting = async {
            loop {
                tokio::select! {
                    received = b.recv() => return received.map(|message| message.map(<[u8]>::len)),
                    () = tokio::time::sleep(Duration::from_millis(40)) => {}
                }
            }
        };
        let error = timeout(Duration::from_secs(1), waiting).await.expect("a silent peer was never seen as cut").unwrap_err();
        assert!(error.is::<Cut>(), "{error}");
    }

    #[tokio::test]
    async fn time_spent_between_two_frames_is_not_silence() {
        // The reader is busy for longer than the limit (a disk that hashes), then waits for the next frame: the wait starts
        // when it begins, and the frame that comes 50 ms later is read, not cut.
        let (mut a, mut b) = linked(Cipher::ChaCha);
        b.read.idle = Duration::from_millis(100);
        a.send(b"one").await.unwrap();
        assert_eq!(b.recv().await.unwrap(), Some(&b"one"[..]));
        tokio::time::sleep(Duration::from_millis(250)).await;
        let late = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(50)).await;
            a.send(b"two").await.unwrap();
            a
        });
        assert_eq!(b.recv().await.unwrap(), Some(&b"two"[..]));
        late.await.unwrap();
    }

    #[tokio::test]
    async fn recv_within_waits_the_silence_it_is_given() {
        let (a, b) = linked(Cipher::ChaCha);
        let (mut reader, _) = b.split();
        let (_, mut writer) = a.split();
        let slow = tokio::spawn(async move {
            tokio::time::sleep(Duration::from_millis(300)).await;
            writer.send(b"late").await.unwrap();
            writer
        });
        assert_eq!(reader.recv_within(Duration::from_secs(5)).await.unwrap(), Some(&b"late"[..]));
        slow.await.unwrap();
        // And the limit it is given is a cut.
        let error = reader.recv_within(Duration::from_millis(50)).await.unwrap_err();
        assert!(error.is::<Cut>());
    }

    #[tokio::test]
    async fn a_send_dropped_half_way_kills_the_channel_at_once() {
        // Nobody reads the other end and its buffer is tiny: the write cannot finish.
        let (x, _y) = duplex(8);
        let mut a = Channel::keyed(x, Cipher::ChaCha, &UP, &DOWN);
        assert!(timeout(Duration::from_millis(30), a.send(&vec![7; 100_000])).await.is_err(), "dropped while writing");
        assert!(a.send(b"next").await.unwrap_err().to_string().contains("dead"), "half a frame is on the wire: nothing more may follow");
    }

    #[tokio::test]
    async fn a_counter_at_its_end_is_refused_in_both_directions() {
        let (mut a, mut tap) = sender();
        let (mut b, mut feed) = receiver();
        a.write.seal.next = u64::MAX - 1;
        b.read.open.next = u64::MAX - 1;
        a.send(b"last").await.unwrap();
        let last = raw_frame(&mut tap).await;
        feed.write_all(&last).await.unwrap();
        assert_eq!(b.recv().await.unwrap(), Some(&b"last"[..]));
        assert!(a.send(b"one too many").await.is_err(), "never wraps to a nonce already used");
        // Another frame whole on the wire: refused for its counter, not for a silence.
        feed.write_all(&last).await.unwrap();
        let error = b.recv().await.unwrap_err();
        assert!(!error.is::<Cut>() && error.to_string().contains("Too many frames"), "{error}");
    }

    /// A connection the network broke: every read and every write fails with `kind`.
    struct Broken(io::ErrorKind);

    impl AsyncRead for Broken {
        fn poll_read(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>, _: &mut tokio::io::ReadBuf<'_>) -> std::task::Poll<io::Result<()>> {
            std::task::Poll::Ready(Err(io::Error::from(self.0)))
        }
    }

    impl AsyncWrite for Broken {
        fn poll_write(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>, _: &[u8]) -> std::task::Poll<io::Result<usize>> {
            std::task::Poll::Ready(Err(io::Error::from(self.0)))
        }

        fn poll_flush(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>) -> std::task::Poll<io::Result<()>> {
            std::task::Poll::Ready(Ok(()))
        }

        fn poll_shutdown(self: std::pin::Pin<&mut Self>, _: &mut std::task::Context<'_>) -> std::task::Poll<io::Result<()>> {
            std::task::Poll::Ready(Ok(()))
        }
    }

    #[tokio::test]
    async fn a_reset_an_abort_or_a_broken_pipe_is_a_cut_like_the_end_of_the_stream() {
        for kind in [
            io::ErrorKind::ConnectionReset,
            io::ErrorKind::ConnectionAborted,
            io::ErrorKind::BrokenPipe,
            io::ErrorKind::TimedOut,
            io::ErrorKind::HostUnreachable,
            io::ErrorKind::NetworkUnreachable,
            io::ErrorKind::NetworkDown,
            io::ErrorKind::NotConnected,
        ] {
            let mut read = Channel::keyed(Broken(kind), Cipher::ChaCha, &UP, &DOWN);
            assert!(read.recv().await.unwrap_err().is::<Cut>(), "read {kind:?}");
            let mut write = Channel::keyed(Broken(kind), Cipher::ChaCha, &UP, &DOWN);
            assert!(write.send(b"one").await.unwrap_err().is::<Cut>(), "write {kind:?}");
        }
        // Another failure of the system is told as it is, not as a cut a resume would answer.
        let mut other = Channel::keyed(Broken(io::ErrorKind::PermissionDenied), Cipher::ChaCha, &UP, &DOWN);
        assert!(!other.recv().await.unwrap_err().is::<Cut>());
    }

    #[tokio::test]
    async fn a_recv_that_is_dropped_half_way_reads_on_where_it_was() {
        let frames = wire(&[b"one hundred bytes of music, more or less", b"two"]).await;
        let (mut to, mut raw) = receiver();
        // Inside the length, then inside the body: each time the call is dropped by its timeout, as a select! drops it.
        for part in [&frames[0][..2], &frames[0][2..9]] {
            raw.write_all(part).await.unwrap();
            assert!(timeout(Duration::from_millis(30), to.recv()).await.is_err(), "nothing whole yet");
        }
        raw.write_all(&frames[0][9..]).await.unwrap();
        raw.write_all(&frames[1]).await.unwrap();
        assert_eq!(to.recv().await.unwrap(), Some(&b"one hundred bytes of music, more or less"[..]), "the channel is not dead");
        assert_eq!(to.recv().await.unwrap(), Some(&b"two"[..]));
    }

    #[tokio::test]
    async fn the_two_halves_of_a_split_channel_work_at_once_and_each_dies_alone() {
        let (a, b) = linked(Cipher::Aes);
        let ((mut a_read, mut a_write), (mut b_read, mut b_write)) = (a.split(), b.split());
        let pinger = tokio::spawn(async move {
            for n in 0..20u8 {
                a_write.send(&[n]).await.unwrap();
            }
            a_write.finish().await.unwrap();
            a_write
        });
        let echo = tokio::spawn(async move {
            while let Some(message) = b_read.recv().await.unwrap() {
                let back = message.to_vec();
                b_write.send(&back).await.unwrap();
            }
            b_write.finish().await.unwrap();
        });
        for n in 0..20u8 {
            assert_eq!(a_read.recv().await.unwrap(), Some(&[n][..]));
        }
        assert_eq!(a_read.recv().await.unwrap(), None);
        echo.await.unwrap();
        let mut a_write = pinger.await.unwrap();
        // A half that failed is dead; the other half is not touched.
        assert!(a_write.send(b"after done").await.is_err());
    }

    #[tokio::test]
    async fn after_an_error_a_channel_is_dead_and_every_call_fails_at_once() {
        // Out of step: the nonce of that frame is spent, the stream cannot be read on.
        let frames = wire(&[b"one", b"two"]).await;
        let (mut to, mut raw) = receiver();
        raw.write_all(&frames[1]).await.unwrap();
        assert!(to.recv().await.is_err());
        raw.write_all(&frames[0]).await.unwrap();
        assert!(to.recv().await.unwrap_err().to_string().contains("dead"), "even the right frame is not read now");
        assert!(to.send(b"x").await.unwrap_err().to_string().contains("dead"), "nor anything sent");
        assert!(to.finish().await.unwrap_err().to_string().contains("dead"));
        // A cut is an error too.
        let (_a, mut b) = linked(Cipher::ChaCha);
        b.read.idle = Duration::from_millis(30);
        assert!(b.recv().await.unwrap_err().is::<Cut>());
        assert!(b.recv().await.unwrap_err().to_string().contains("dead"));
        // A message too big for a frame is the caller's mistake, not the connection's: it stays usable.
        let (mut a, mut c) = linked(Cipher::ChaCha);
        assert!(a.send(&vec![0; FRAME_MAX + 1]).await.is_err());
        a.send(b"fine").await.unwrap();
        assert_eq!(c.recv().await.unwrap(), Some(&b"fine"[..]));
    }

    /// An accepting end and a dialing end of one session, over pipes.
    async fn session(request: Request, dialer_aes: bool, acceptor_aes: bool, registry: &Registry) -> (Result<(Channel<DuplexStream>, Option<Token>)>, Result<Accepted<DuplexStream>>) {
        session_with(A, request, dialer_aes, acceptor_aes, registry).await
    }

    /// The same, the dialing device being `who` (B is always the accepting one).
    async fn session_with(who: &str, request: Request, dialer_aes: bool, acceptor_aes: bool, registry: &Registry) -> (Result<(Channel<DuplexStream>, Option<Token>)>, Result<Accepted<DuplexStream>>) {
        let (x, y) = duplex(1 << 20);
        let registry = registry.clone();
        let from = who.to_string();
        let acceptor = tokio::spawn(async move { accept_over(y, B, &from, &KEY, &registry, acceptor_aes).await });
        let trusted = Trusted { me: who, peer: B, key: &KEY, files: 1, interfaces: &none };
        let dialed = dial_over(x, &trusted, request, dialer_aes).await;
        (dialed, acceptor.await.unwrap())
    }

    #[tokio::test]
    async fn a_token_serves_only_the_device_that_was_given_it_and_a_flow_says_which_session_it_is_of() {
        const C: &str = "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa";
        let registry = Registry::new();
        // Two devices, a session each, alive together.
        let (_, from_a) = session_with(A, Request::Control, true, true, &registry).await;
        let (_, from_c) = session_with(C, Request::Control, true, true, &registry).await;
        let (Accepted::Control { live: live_a, .. }, Accepted::Control { live: live_c, .. }) = (from_a.unwrap(), from_c.unwrap()) else { panic!() };
        assert_eq!((live_a.peer(), live_c.peer()), (A, C));
        // A's token brought by A: its flow says which session it is of. Brought by C: closed.
        let (dialed, accepted) = session_with(A, Request::Flow(live_a.token()), true, true, &registry).await;
        assert!(dialed.is_ok());
        let Accepted::Flow { token, .. } = accepted.unwrap() else { panic!("not a flow") };
        assert_eq!(token, live_a.token());
        let (dialed, accepted) = session_with(C, Request::Flow(live_a.token()), true, true, &registry).await;
        assert!(accepted.is_err() && dialed.is_err(), "another device's token opens nothing");
        let (_, accepted) = session_with(C, Request::Flow(live_c.token()), true, true, &registry).await;
        let Accepted::Flow { token, .. } = accepted.unwrap() else { panic!("not a flow") };
        assert_eq!(token, live_c.token());
        // One session over: only its own token goes.
        drop(live_a);
        let (_, accepted) = session_with(A, Request::Flow(token), true, true, &registry).await;
        assert!(accepted.is_err());
        let (_, accepted) = session_with(C, Request::Flow(token), true, true, &registry).await;
        assert!(accepted.is_ok(), "the other session lives on");
    }

    #[tokio::test]
    async fn a_control_gives_a_token_and_a_flow_that_brings_it_is_let_in() {
        let registry = Registry::new();
        let (dialed, accepted) = session(Request::Control, true, true, &registry).await;
        let ((mut control, token), Accepted::Control { channel: mut served, live }) = (dialed.unwrap(), accepted.unwrap()) else { panic!("not a control") };
        let token = token.unwrap();
        assert_eq!(token, live.token());
        control.send(b"list").await.unwrap();
        assert_eq!(served.recv().await.unwrap(), Some(&b"list"[..]));
        let (dialed, accepted) = session(Request::Flow(token), true, true, &registry).await;
        let (mut flow, None) = dialed.unwrap() else { panic!("a flow is given no token") };
        let Accepted::Flow { channel: mut served, .. } = accepted.unwrap() else { panic!("not a flow") };
        flow.send(b"get").await.unwrap();
        assert_eq!(served.recv().await.unwrap(), Some(&b"get"[..]));
        // The session over (the control's end): its token no longer opens a flow.
        drop(live);
        let (dialed, accepted) = session(Request::Flow(token), true, true, &registry).await;
        assert!(accepted.is_err());
        assert!(dialed.is_err());
    }

    #[tokio::test]
    async fn a_flow_with_another_token_is_closed() {
        let registry = Registry::new();
        let (_dialed, accepted) = session(Request::Control, true, true, &registry).await;
        let Accepted::Control { live, .. } = accepted.unwrap() else { panic!() };
        let mut other = live.token();
        other.0[0] ^= 1;
        let (dialed, accepted) = session(Request::Flow(other), true, true, &registry).await;
        assert!(accepted.is_err(), "No such session");
        assert!(dialed.err().unwrap().is::<Cut>(), "the dialer sees a closed connection");
        // A new control has a token of its own.
        let (_, second) = session(Request::Control, true, true, &registry).await;
        let Accepted::Control { live: second, .. } = second.unwrap() else { panic!() };
        assert_ne!(second.token(), live.token());
    }

    #[tokio::test]
    async fn aes_is_used_only_when_both_say_they_have_it() {
        for (dialer, acceptor, expected) in [(true, true, Cipher::Aes), (true, false, Cipher::ChaCha), (false, true, Cipher::ChaCha), (false, false, Cipher::ChaCha)] {
            let (dialed, accepted) = session(Request::Control, dialer, acceptor, &Registry::new()).await;
            let (control, _) = dialed.unwrap();
            let Accepted::Control { channel, .. } = accepted.unwrap() else { panic!() };
            assert_eq!((control.cipher(), channel.cipher()), (expected, expected), "{dialer} {acceptor}");
        }
    }

    #[tokio::test]
    async fn another_pair_key_opens_nothing() {
        let (x, y) = duplex(1 << 20);
        let registry = Registry::new();
        let acceptor = tokio::spawn(async move { accept_over(y, B, A, &[8u8; 32], &registry, true).await });
        let trusted = Trusted { me: A, peer: B, key: &KEY, files: 1, interfaces: &none };
        assert!(dial_over(x, &trusted, Request::Control, true).await.is_err());
        assert!(acceptor.await.unwrap().is_err());
    }

    #[tokio::test]
    async fn a_connection_gone_as_the_session_opens_is_a_cut() {
        let (x, y) = duplex(1 << 20);
        drop(y);
        let trusted = Trusted { me: A, peer: B, key: &KEY, files: 1, interfaces: &none };
        assert!(dial_over(x, &trusted, Request::Control, true).await.err().unwrap().is::<Cut>(), "never the system's own words");
    }

    #[test]
    fn the_wire_names_are_not_the_syncs() {
        // A SPAKE2 identity of its own: the pair key never opens a Sync's exchange by mistake.
        assert_ne!(pair_id(LABEL, A, B), pair_id("legato-sync-v2", A, B));
        assert_eq!(pair_id(LABEL, A, B), pair_id(LABEL, B, A));
        assert_ne!(derive(&[1], "hello", Cipher::ChaCha, true), derive(&[1], "hello", Cipher::ChaCha, false), "one key per direction");
        assert_ne!(derive(&[1], "hello", Cipher::ChaCha, true), derive(&[1], "data", Cipher::ChaCha, true), "one per stage");
        assert_ne!(derive(&[1], "data", Cipher::Aes, true), derive(&[1], "data", Cipher::ChaCha, true), "one per cipher");
    }

    fn intro(id: &str, files: u32) -> crate::devices::Intro {
        use music_core::devices::{Card, Form, Os};
        crate::devices::Intro { card: Card { id: id.into(), name: "Tower".into(), os: Os::Windows, form: Form::Tower }, port: crate::devices::PORT, trust: true, files }
    }

    #[tokio::test]
    async fn over_tcp_a_session_binds_limits_its_hops_and_serves_its_flows() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let registry = Registry::new();
        let served = tokio::spawn(async move {
            let mut got = Vec::new();
            for _ in 0..2 {
                let inc = incoming(listener.accept().await.unwrap().0).await.unwrap();
                assert_eq!(inc.hello, Hello::Files { from: A.into(), to: B.into() });
                got.push(accept_with(inc, B, &KEY, &registry, &anywhere).await.unwrap());
            }
            got
        });
        let local: SocketAddr = "127.0.0.1:0".parse().unwrap();
        let trusted = Trusted { me: A, peer: B, key: &KEY, files: 1, interfaces: &none };
        let (mut control, token) = control_with(addr, local, &trusted, &anywhere).await.unwrap();
        let mut flow = flow_with(addr, local, &trusted, token, &anywhere).await.unwrap();
        assert_eq!(control.get_ref().local_addr().unwrap().ip(), local.ip(), "bound on the interface's address");
        assert_eq!(SockRef::from(control.get_ref()).ttl_v4().unwrap(), 1);
        assert_eq!(SockRef::from(flow.get_ref()).ttl_v4().unwrap(), 1);
        let mut got = served.await.unwrap();
        let (Accepted::Flow { channel: mut at_flow, .. }, Accepted::Control { channel: mut at_control, live }) = (got.pop().unwrap(), got.pop().unwrap()) else { panic!("control then flow") };
        assert_eq!(live.token(), token);
        assert_eq!(SockRef::from(at_flow.get_ref()).ttl_v4().unwrap(), 1, "the accepted side too");
        control.send(b"hello").await.unwrap();
        flow.send(b"bytes").await.unwrap();
        control.finish().await.unwrap();
        assert_eq!(at_control.recv().await.unwrap(), Some(&b"hello"[..]));
        assert_eq!(at_control.recv().await.unwrap(), None);
        assert_eq!(at_flow.recv().await.unwrap(), Some(&b"bytes"[..]));
    }

    #[tokio::test]
    async fn nothing_is_sent_to_a_device_that_did_not_say_it_syncs_files() {
        // No listener at all: a connection attempt would fail differently.
        let trusted = Trusted { me: A, peer: B, key: &KEY, files: 0, interfaces: &none };
        let error = control("127.0.0.1:9".parse().unwrap(), "127.0.0.1:0".parse().unwrap(), &trusted).await.err().unwrap();
        assert!(error.to_string().contains("does not say"), "{error}");
        // An address of another kind than the interface's.
        let trusted = Trusted { files: 1, ..trusted };
        assert!(control("127.0.0.1:9".parse().unwrap(), "[::1]:0".parse().unwrap(), &trusted).await.is_err());
    }

    /// Today's `Intro`, as an app without the file sync reads and writes it.
    #[derive(Serialize, Deserialize)]
    struct OldIntro {
        card: music_core::devices::Card,
        port: u16,
        trust: bool,
    }

    #[test]
    fn an_old_intro_is_read_by_the_new_and_the_new_by_the_old() {
        let new = intro(A, 1);
        let old: OldIntro = serde_json::from_slice(&serde_json::to_vec(&new).unwrap()).unwrap();
        assert_eq!((old.card.id.as_str(), old.port, old.trust), (A, crate::devices::PORT, true), "an old app ignores `files`");
        let written = serde_json::to_vec(&OldIntro { card: new.card.clone(), port: new.port, trust: true }).unwrap();
        let read: crate::devices::Intro = serde_json::from_slice(&written).unwrap();
        assert_eq!(read, intro(A, 0), "no `files` in it: off");
    }

    #[tokio::test]
    async fn an_old_listener_drops_a_files_hello_and_still_serves_a_sync_after() {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let served = tokio::spawn(async move {
            // The first connection: an app that does not know `files` cannot read the hello and drops it.
            #[derive(Deserialize)]
            #[serde(tag = "op", rename_all = "lowercase")]
            #[allow(dead_code)]
            enum Old {
                Pair,
                Sync { from: String, to: String },
                Live { from: String, to: String },
            }
            #[derive(Deserialize)]
            #[allow(dead_code)]
            struct OldEnvelope {
                v: u32,
                #[serde(flatten)]
                hello: Old,
            }
            let mut first = listener.accept().await.unwrap().0;
            let raw = read_frame_max(&mut first, 1024).await.unwrap();
            assert!(serde_json::from_slice::<OldEnvelope>(&raw).is_err());
            assert!(serde_json::from_slice::<OldEnvelope>(br#"{"v":2,"op":"sync","from":"a","to":"b"}"#).is_ok());
            drop(first);
            // The next one is a sync, served as ever.
            let inc = incoming(listener.accept().await.unwrap().0).await.unwrap();
            let (session, theirs) = inc.sync(B, &KEY, &intro(B, 0)).await.unwrap();
            (theirs.card.id, session.swap(b"tower").await.unwrap())
        });
        let local: SocketAddr = "127.0.0.1:0".parse().unwrap();
        let trusted = Trusted { me: A, peer: B, key: &KEY, files: 1, interfaces: &none };
        assert!(control_with(addr, local, &trusted, &anywhere).await.is_err(), "dropped");
        let (session, theirs) = crate::devices::sync(&[addr], A, B, &KEY, &intro(A, 0)).await.unwrap();
        assert_eq!(theirs.card.id, B);
        assert_eq!(session.swap(b"phone").await.unwrap(), b"tower");
        assert_eq!(served.await.unwrap(), (A.to_string(), b"phone".to_vec()));
    }

    /// A listener that serves one connection with `on_link` as its rule, and what its `accept` said.
    async fn listener_with(on_link: fn(SocketAddr, SocketAddr) -> bool) -> (SocketAddr, tokio::task::JoinHandle<Result<Accepted>>) {
        let listener = TcpListener::bind("127.0.0.1:0").await.unwrap();
        let addr = listener.local_addr().unwrap();
        let served = tokio::spawn(async move {
            let inc = incoming(listener.accept().await?.0).await?;
            accept_with(inc, B, &KEY, &Registry::new(), &on_link).await
        });
        (addr, served)
    }

    #[tokio::test]
    async fn a_dialer_that_finds_itself_off_the_link_closes_before_a_word_is_said() {
        let (addr, served) = listener_with(anywhere).await;
        let local: SocketAddr = "127.0.0.1:0".parse().unwrap();
        let off = |_: SocketAddr, _: SocketAddr| false;
        let trusted = Trusted { me: A, peer: B, key: &KEY, files: 1, interfaces: &none };
        let error = control_with(addr, local, &trusted, &off).await.err().unwrap();
        assert!(error.to_string().contains("same local link"), "{error}");
        assert!(served.await.unwrap().is_err(), "the listener never heard a hello");
    }

    #[tokio::test]
    async fn a_listener_that_finds_the_other_end_off_the_link_closes_without_a_word() {
        let (addr, served) = listener_with(|_, _| false).await;
        let local: SocketAddr = "127.0.0.1:0".parse().unwrap();
        let trusted = Trusted { me: A, peer: B, key: &KEY, files: 1, interfaces: &none };
        assert!(control_with(addr, local, &trusted, &anywhere).await.is_err(), "no go, no handshake");
        let error = served.await.unwrap().err().unwrap();
        assert!(error.to_string().contains("same local link"), "{error}");
    }

    #[tokio::test]
    async fn the_real_rule_refuses_loopback_and_asks_the_interfaces_each_time() {
        use music_core::filesync::link::Kind;
        let wifi = Interface { addr: "192.168.1.5".parse().unwrap(), prefix: 24, kind: Kind::Wifi, up: true, point_to_point: false, index: 1 };
        let asked = std::sync::atomic::AtomicUsize::new(0);
        let interfaces = || {
            asked.fetch_add(1, std::sync::atomic::Ordering::SeqCst);
            vec![wifi.clone()]
        };
        let rule = on_link(&interfaces);
        let ip = |text: &str| SocketAddr::new(text.parse().unwrap(), 0);
        assert!(rule(ip("192.168.1.5"), ip("192.168.1.9")));
        assert!(!rule(ip("192.168.1.5"), ip("8.8.8.8")), "the internet");
        assert!(!rule(ip("127.0.0.1"), ip("127.0.0.1")), "loopback is no link");
        assert_eq!(asked.load(std::sync::atomic::Ordering::SeqCst), 3, "the list is read at each question");
        // So over loopback, with the real rule, a session is refused, through the public call, with any list of
        // interfaces. A listener each: Linux resets a second dial to a listener that already gave up.
        let lists: [&(dyn Fn() -> Vec<Interface> + Send + Sync); 2] = [&none, &|| vec![Interface { addr: "127.0.0.1".parse().unwrap(), prefix: 8, kind: Kind::Ethernet, up: true, point_to_point: false, index: 1 }]];
        for interfaces in lists {
            let (addr, served) = listener_with(anywhere).await;
            let trusted = Trusted { me: A, peer: B, key: &KEY, files: 1, interfaces };
            let error = control(addr, "127.0.0.1:0".parse().unwrap(), &trusted).await.err().unwrap();
            assert!(error.to_string().contains("same local link"), "{error}");
            assert!(served.await.unwrap().is_err());
        }
    }

    #[test]
    fn the_dialer_binds_on_the_interface_address_scope_and_all_with_any_port() {
        let link_local = SocketAddr::V6(std::net::SocketAddrV6::new("fe80::1".parse().unwrap(), 4000, 0, 7));
        let bound = bind_address(link_local);
        assert_eq!((bound.port(), bound.ip()), (0, link_local.ip()));
        let SocketAddr::V6(bound) = bound else { panic!() };
        assert_eq!(bound.scope_id(), 7, "an fe80 bind without its interface fails");
        assert_eq!(bind_address("192.168.1.5:99".parse().unwrap()), "192.168.1.5:0".parse().unwrap());
    }

    #[tokio::test]
    async fn an_ipv6_socket_gets_its_hop_limit_on_both_ends() {
        // A machine without IPv6 loopback has nothing to try.
        let Ok(listener) = TcpListener::bind("[::1]:0").await else { return };
        let addr = listener.local_addr().unwrap();
        let registry = Registry::new();
        let served = tokio::spawn(async move {
            let inc = incoming(listener.accept().await.unwrap().0).await.unwrap();
            accept_with(inc, B, &KEY, &registry, &anywhere).await.unwrap()
        });
        let trusted = Trusted { me: A, peer: B, key: &KEY, files: 1, interfaces: &none };
        let (control, _) = control_with(addr, "[::1]:0".parse().unwrap(), &trusted, &anywhere).await.unwrap();
        assert_eq!(SockRef::from(control.get_ref()).unicast_hops_v6().unwrap(), 1);
        let Accepted::Control { channel, .. } = served.await.unwrap() else { panic!() };
        assert_eq!(SockRef::from(channel.get_ref()).unicast_hops_v6().unwrap(), 1);
    }
}
