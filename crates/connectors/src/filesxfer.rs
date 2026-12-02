//! The file sync's exchange, over the sealed connections of `files.rs` and the messages of `filemsg.rs`: no disk and no
//! shell here, only two drivers and the three things they ask of their caller (`Source`, `Sink`, `Ask`) and one they get
//! from it (`Flows`).
//!
//! - The sender offers its list in pages (`Offer`, `Page`), the receiver asks its user (`Ask`) and answers with the hashes
//!   it wants (`Want`, `WantEnd`) or `Declined`. While it waits, a ping goes both ways every few seconds, or the
//!   connection would be cut for its silence.
//! - Then up to 4 data flows (opened by whoever opened the control: `Flows` hides which side dials and which accepts).
//!   On each, the receiver asks for one file at a time (`Get`), the sender answers `Sending` and the bytes in raw frames,
//!   or `Gone`. The sender opens only a hash of its own last offer, through `Source`, never a path it was sent.
//! - The receiver hashes what it receives (a resumed file's kept part is read and hashed again), then says `Got` or `Bad`
//!   on the control. A `Bad` file is asked once more from the start. A flow that is cut is never resumed: the receiver
//!   takes another and asks from the offset it kept. A sender whose file changed while it was sent stops the flow
//!   cleanly (`Done` before the last byte): the receiver throws the file away.
//! - The end: each flow finishes, then the control, after the last `Got`.

use crate::filemsg::{Entry, MAX_FILES, Message, Stopped, Why};
use crate::files::{Channel, Cut, FRAME_MAX, Reader, Writer};
use anyhow::{Result, anyhow, bail, ensure};
use async_trait::async_trait;
use music_core::filesync::census::s2_name;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet, VecDeque};
use std::io;
use std::sync::Arc;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::time::Duration;
use tokio::io::{AsyncRead, AsyncReadExt, AsyncWrite, ReadHalf, WriteHalf};
use tokio::sync::{Mutex, mpsc, watch};
use tokio::task::{JoinHandle, JoinSet};
use tokio::time::{Instant, MissedTickBehavior, interval, sleep, sleep_until, timeout, timeout_at};

/// A flow carries this many bytes, then the receiver takes another: a key is not used for hundreds of gigabytes.
pub const FLOW_BYTES: u64 = 100 << 30;

/// The timings and limits of an exchange (a test shortens them).
#[derive(Debug, Clone, Copy)]
pub struct Settings {
    /// A ping goes on the control after this long without a message.
    pub ping: Duration,
    /// The receiver says its progress at most this often.
    pub progress: Duration,
    /// Data flows at once.
    pub flows: usize,
    /// Bytes on one flow before the receiver takes another.
    pub flow_bytes: u64,
    /// Cuts one file may suffer before the receiver gives it up.
    pub cuts: u32,
    /// The offer (its pages) is all there this long after it began: pings keep a control alive, not a peer that says
    /// nothing, so every phase has a deadline of its own.
    pub pages_wait: Duration,
    /// The user's answer: after this the receiver declines as busy (the sender waits a little longer than that).
    pub decision_wait: Duration,
    /// Less than `stall_bytes` of progress in this long is a stalled transfer: `Cancel { network }`.
    pub stall: Duration,
    pub stall_bytes: u64,
    /// What the receiver holds of an offer (the paths and hashes of its pages, as an estimate: the entries and the lists
    /// made from them weigh twice what the pages did) before it declines as busy.
    pub offer_bytes: u64,
}

impl Default for Settings {
    fn default() -> Settings {
        Settings {
            ping: Duration::from_secs(4),
            progress: Duration::from_secs(1),
            flows: 4,
            flow_bytes: FLOW_BYTES,
            cuts: 5,
            pages_wait: Duration::from_secs(60),
            decision_wait: Duration::from_secs(15 * 60),
            stall: Duration::from_secs(2 * 60),
            stall_bytes: 4096,
            offer_bytes: 32 << 20,
        }
    }
}

/// A file the sender can read: its bytes from an offset, and its size now.
pub struct Opened {
    pub reader: Box<dyn AsyncRead + Send + Unpin>,
    pub size: u64,
}

/// What the sender reads its offered files through. Only ever asked for a hash of its own last offer.
#[async_trait]
pub trait Source: Send + Sync {
    /// The file offered under `hash`, from `offset`; None when it is gone or is no longer the file that was offered.
    async fn open(&self, hash: &str, offset: u64) -> Result<Option<Opened>>;
}

/// What a file the receiver already has part of looks like.
pub struct Begun {
    /// Bytes of it kept from an earlier try (0 = none).
    pub kept: u64,
    /// Those bytes, to be read and hashed again (never trusted unread).
    pub prefix: Option<Box<dyn AsyncRead + Send + Unpin>>,
}

/// Where the receiver puts what it receives.
#[async_trait]
pub trait Sink: Send {
    async fn begin(&mut self, entry: &Entry) -> Result<Begun>;
    async fn write(&mut self, hash: &str, bytes: &[u8]) -> Result<()>;
    /// The whole file is there and its hash is right: put it in its place.
    async fn commit(&mut self, hash: &str) -> Result<()>;
    /// What was kept of it is of no use (a wrong hash, a changed file): throw it away.
    async fn discard(&mut self, hash: &str) -> Result<()>;
}

/// What the receiver is offered.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Offered {
    pub files: u32,
    pub bytes: u64,
    pub entries: Vec<Entry>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum Decision {
    /// These hashes, and no others (only an offered one counts).
    Want(Vec<String>),
    Declined(Why),
}

/// The receiver's user, asked. It may take as long as it takes: the control is kept alive meanwhile.
#[async_trait]
pub trait Ask: Send {
    async fn decide(&mut self, offered: &Offered) -> Decision;
}

/// The data flows of a session, as the caller gets them: dialed by the device that opened the control, accepted by the
/// other. Asked for again when a flow was cut or has carried its bytes.
#[async_trait]
pub trait Flows<S>: Send {
    async fn next(&mut self) -> Result<Channel<S>>;
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub struct Cancelled {
    pub why: Stopped,
    /// The other device said it, not this one.
    pub by_peer: bool,
}

#[derive(Debug, Default)]
pub struct SendReport {
    /// Entries left out of the offer: a hash, a path or a size the receiver would refuse the whole page for.
    pub skipped: usize,
    /// Files the receiver said it has.
    pub got: Vec<String>,
    pub bad: Vec<String>,
    pub declined: Option<Why>,
    pub cancelled: Option<Cancelled>,
}

#[derive(Debug, Default)]
pub struct ReceiveReport {
    pub got: Vec<String>,
    /// A wrong hash, twice.
    pub bad: Vec<String>,
    /// The sender no longer had the file, or stopped sending it: nothing of it is kept.
    pub gone: Vec<String>,
    /// Cut too often, or an error that is not the network's (the disk, the other side's words).
    pub failed: Vec<String>,
    pub declined: Option<Why>,
    pub cancelled: Option<Cancelled>,
}

/// Has a flow carried enough bytes that the receiver takes another?
pub fn flow_is_spent(carried: u64, limit: u64) -> bool {
    carried >= limit
}

// ---------------------------------------------------------------------------------------------------------------------
// The control connection: a reader task that never gets cancelled, a writer task that pings.

struct Control {
    out: mpsc::UnboundedSender<Message>,
    incoming: mpsc::Receiver<Result<Option<Message>>>,
    writer: JoinHandle<()>,
    reader: JoinHandle<()>,
}

impl Control {
    fn start<S: AsyncRead + AsyncWrite + Unpin + Send + 'static>(channel: Channel<S>, ping: Duration) -> Control {
        let (mut reader, mut writer) = channel.split();
        let (out, mut queue) = mpsc::unbounded_channel::<Message>();
        let writer = tokio::spawn(async move {
            loop {
                let next = tokio::select! {
                    message = queue.recv() => message,
                    () = sleep(ping) => Some(Message::Ping {}),
                };
                // The queue closed: everything sent, now the sealed Done.
                let Some(message) = next else {
                    let _ = writer.finish().await;
                    return;
                };
                let Ok(raw) = message.encode() else { return };
                if writer.send(&raw).await.is_err() {
                    return;
                }
            }
        });
        let (forward, incoming) = mpsc::channel(64);
        let reader = tokio::spawn(async move {
            loop {
                let item = match reader.recv().await {
                    Ok(Some(raw)) => match Message::decode(raw) {
                        Ok(Message::Ping {}) => continue,
                        Ok(message) => Ok(Some(message)),
                        Err(error) => Err(error),
                    },
                    Ok(None) => Ok(None),
                    Err(error) => Err(error),
                };
                let last = !matches!(item, Ok(Some(_)));
                if forward.send(item).await.is_err() || last {
                    return;
                }
            }
        });
        Control { out, incoming, writer, reader }
    }

    fn send(&self, message: Message) {
        let _ = self.out.send(message);
    }

    /// The next message; None when the other side said `Done`; `Cut` when the connection went before.
    async fn recv(&mut self) -> Result<Option<Message>> {
        match self.incoming.recv().await {
            Some(item) => item,
            None => Err(anyhow!(Cut)),
        }
    }

    /// Everything sent, then the sealed `Done`.
    async fn finish(self) {
        drop(self.out);
        let _ = self.writer.await;
        self.reader.abort();
    }

    /// Nothing more is said (an error, or the other side's own cancel).
    fn abort(self) {
        self.writer.abort();
        self.reader.abort();
    }

    /// This side cancelled: its `Cancel` is sent first (a second at most), so that the other side hears why and not a cut.
    async fn stop(self, cancelled: Cancelled) {
        if cancelled.by_peer {
            return self.abort();
        }
        let mut writer = self.writer;
        drop(self.out);
        if timeout(Duration::from_secs(1), &mut writer).await.is_err() {
            // Still writing after a second: the peer is not reading. The task would live on for the idle limit.
            writer.abort();
        }
        self.reader.abort();
    }
}

enum Event {
    Message(Message),
    /// The other side said `Done`.
    End,
    Cancelled(Cancelled),
}

/// The next thing on the control, or this side's own cancel (said to the other side on the way).
async fn next(control: &mut Control, cancel: &mut watch::Receiver<Option<Stopped>>) -> Result<Event> {
    let mut watching = true;
    loop {
        if let Some(why) = *cancel.borrow_and_update() {
            control.send(Message::Cancel { why });
            return Ok(Event::Cancelled(Cancelled { why, by_peer: false }));
        }
        tokio::select! {
            incoming = control.recv() => return Ok(match incoming? {
                Some(Message::Cancel { why }) => Event::Cancelled(Cancelled { why, by_peer: true }),
                Some(message) => Event::Message(message),
                None => Event::End,
            }),
            changed = cancel.changed(), if watching => watching = changed.is_ok(),
        }
    }
}

/// `next`, or None when `deadline` comes first.
async fn next_by(control: &mut Control, cancel: &mut watch::Receiver<Option<Stopped>>, deadline: Instant) -> Result<Option<Event>> {
    match timeout_at(deadline, next(control, cancel)).await {
        Ok(event) => Ok(Some(event?)),
        Err(_) => Ok(None),
    }
}

/// A phase went past its deadline, or a transfer stalled: said to the other side as `Cancel { network }`.
async fn give_up(control: Control) -> Cancelled {
    let cancelled = Cancelled { why: Stopped::Network, by_peer: false };
    control.send(Message::Cancel { why: cancelled.why });
    control.stop(cancelled).await;
    cancelled
}

/// A disk that is full (or a quota that is used): no file can go on, whatever the next one is.
fn is_space_error(error: &anyhow::Error) -> bool {
    error.chain().filter_map(|cause| cause.downcast_ref::<io::Error>()).any(|cause| matches!(cause.kind(), io::ErrorKind::StorageFull | io::ErrorKind::QuotaExceeded))
}

// ---------------------------------------------------------------------------------------------------------------------
// The sender.

/// The offer as pages: each a message of one frame.
fn pages(entries: &[Entry]) -> Result<Vec<Message>> {
    let mut pages = Vec::new();
    let mut current: Vec<Entry> = Vec::new();
    let mut weight = 0;
    for entry in entries {
        let size = serde_json::to_vec(entry)?.len() + 1;
        if weight + size > FRAME_MAX - 1024 && !current.is_empty() {
            pages.push(Message::Page { index: pages.len() as u32, entries: std::mem::take(&mut current) });
            weight = 0;
        }
        current.push(entry.clone());
        weight += size;
    }
    if !current.is_empty() {
        pages.push(Message::Page { index: pages.len() as u32, entries: current });
    }
    for page in &pages {
        page.encode()?;
    }
    Ok(pages)
}

/// Offers `entries` over `control` and gives the receiver what it wants, over the flows `flows` gives, from `source`.
pub async fn send<S, F>(control: Channel<S>, flows: F, entries: Vec<Entry>, source: Arc<dyn Source>, mut cancel: watch::Receiver<Option<Stopped>>, settings: Settings) -> Result<SendReport>
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
    F: Flows<S> + 'static,
{
    let listed = entries.len();
    let entries: Vec<Entry> = entries.into_iter().filter(Entry::listable).collect();
    ensure!(entries.len() <= MAX_FILES as usize, "Too many files");
    let mut control = Control::start(control, settings.ping);
    let offered: Arc<HashMap<String, Entry>> = Arc::new(entries.iter().map(|entry| (entry.hash.clone(), entry.clone())).collect());
    let pages = pages(&entries)?;
    control.send(Message::Offer { files: entries.len() as u32, bytes: entries.iter().map(|entry| entry.size).sum(), pages: pages.len() as u32 });
    for page in pages {
        control.send(page);
    }
    let mut report = SendReport { skipped: listed - entries.len(), ..SendReport::default() };
    let mut wanted = HashSet::new();
    // The user may take the whole time the receiver gives them, and the receiver's own pages a little more.
    let deadline = Instant::now() + settings.decision_wait + settings.pages_wait;
    loop {
        let Some(event) = next_by(&mut control, &mut cancel, deadline).await? else {
            report.cancelled = Some(give_up(control).await);
            return Ok(report);
        };
        match event {
            Event::Cancelled(cancelled) => {
                report.cancelled = Some(cancelled);
                control.stop(cancelled).await;
                return Ok(report);
            }
            Event::Message(Message::Want { hashes }) => {
                for hash in hashes {
                    ensure!(offered.contains_key(&hash), "A file that was not offered");
                    ensure!(wanted.insert(hash), "A file asked for twice");
                }
            }
            Event::Message(Message::WantEnd { files, .. }) => {
                ensure!(files as usize == wanted.len(), "The request does not add up");
                break;
            }
            Event::Message(Message::Declined { why }) => {
                report.declined = Some(why);
                control.finish().await;
                return Ok(report);
            }
            Event::Message(_) => bail!("Unexpected message"),
            Event::End => bail!(Cut),
        }
    }
    let sent = Arc::new(AtomicU64::new(0));
    let flows = Arc::new(Mutex::new(flows));
    let wanted = Arc::new(wanted);
    let mut slots = JoinSet::new();
    for _ in 0..wanted.len().min(settings.flows) {
        slots.spawn(serving(flows.clone(), offered.clone(), wanted.clone(), source.clone(), sent.clone(), settings.stall));
    }
    // Less than `stall_bytes` really sent in `stall` is a transfer that has stopped (what the receiver says of its progress
    // is its word, not a measure).
    let (mut window, mut window_seen) = (Instant::now(), 0u64);
    loop {
        let Some(event) = next_by(&mut control, &mut cancel, window + settings.stall).await? else {
            let now = sent.load(Ordering::Relaxed);
            if now.saturating_sub(window_seen) < settings.stall_bytes {
                report.cancelled = Some(give_up(control).await);
                slots.abort_all();
                return Ok(report);
            }
            (window, window_seen) = (Instant::now(), now);
            continue;
        };
        match event {
            Event::Cancelled(cancelled) => {
                report.cancelled = Some(cancelled);
                slots.abort_all();
                control.stop(cancelled).await;
                return Ok(report);
            }
            Event::Message(Message::Got { hash }) => report.got.push(hash),
            Event::Message(Message::Bad { hash }) => report.bad.push(hash),
            Event::Message(Message::Progress { .. }) => {}
            Event::Message(_) => bail!("Unexpected message"),
            // The receiver is done: its flows are finished, its last Got is in.
            Event::End => break,
        }
    }
    slots.abort_all();
    control.finish().await;
    Ok(report)
}

/// One slot of the sender: flow after flow, each served until the receiver finishes it or it is cut.
async fn serving<S, F>(flows: Arc<Mutex<F>>, offered: Arc<HashMap<String, Entry>>, wanted: Arc<HashSet<String>>, source: Arc<dyn Source>, sent: Arc<AtomicU64>, stall: Duration)
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
    F: Flows<S>,
{
    loop {
        let Ok(flow) = flows.lock().await.next().await else { return };
        let _ = serve(flow, &offered, &wanted, &*source, &sent, stall).await;
    }
}

/// Answers the `Get`s of one flow until the receiver finishes it.
async fn serve<S: AsyncRead + AsyncWrite + Unpin>(flow: Channel<S>, offered: &HashMap<String, Entry>, wanted: &HashSet<String>, source: &dyn Source, sent: &AtomicU64, stall: Duration) -> Result<()> {
    let (mut reader, mut writer) = flow.split();
    let mut block = vec![0u8; FRAME_MAX];
    loop {
        // The receiver may be busy for a long time before it asks (it reads again what it kept of a file, from a slow card):
        // a wait for the next Get is a stall's worth, not the network's 10 s.
        let Some(raw) = reader.recv_within(stall).await? else { return writer.finish().await };
        let Message::Get { hash, offset } = Message::decode(raw)? else { bail!("Expected a Get") };
        // Only a hash of the last offer, never a path.
        let entry = offered.get(&hash).ok_or_else(|| anyhow!("A file that was not offered"))?;
        ensure!(wanted.contains(&hash), "A file that was not asked for");
        ensure!(offset <= entry.size, "An offset past the end");
        let Some(Opened { reader: mut file, size }) = source.open(&hash, offset).await?.filter(|opened| opened.size == entry.size) else {
            writer.send(&Message::Gone { hash }.encode()?).await?;
            continue;
        };
        writer.send(&Message::Sending { size, offset }.encode()?).await?;
        let mut left = size - offset;
        while left > 0 {
            let wanted = left.min(FRAME_MAX as u64) as usize;
            match file.read(&mut block[..wanted]).await {
                Ok(read) if read > 0 => {
                    writer.send(&block[..read]).await?;
                    sent.fetch_add(read as u64, Ordering::Relaxed);
                    left -= read as u64;
                }
                // The file ended early, or cannot be read: it changed since it was offered. Stop cleanly: the receiver
                // reads a `Done` before the last byte and throws it away.
                _ => return writer.finish().await,
            }
        }
    }
}

// ---------------------------------------------------------------------------------------------------------------------
// The receiver.

/// The two halves of a data flow.
type Halves<S> = (Reader<ReadHalf<S>>, Writer<WriteHalf<S>>);

/// One file to fetch, and what has gone wrong so far.
struct Job {
    entry: Entry,
    /// Asked again from the start after a wrong hash.
    retried: bool,
    cuts: u32,
}

/// What a slot found, merged at the end.
#[derive(Default)]
struct Part {
    /// The disk is full: the session stops.
    space: bool,
    got: Vec<String>,
    bad: Vec<String>,
    gone: Vec<String>,
    failed: Vec<String>,
}

#[derive(Default)]
struct Progress {
    files: AtomicU32,
    bytes: AtomicU64,
    /// Bytes read again to check a kept part: work, not transfer, but not a stall either.
    rehashed: AtomicU64,
}

impl Progress {
    fn now(&self) -> (u32, u64) {
        (self.files.load(Ordering::Relaxed), self.bytes.load(Ordering::Relaxed))
    }

    /// Everything that moved: received and read again.
    fn moved(&self) -> u64 {
        self.bytes.load(Ordering::Relaxed).saturating_add(self.rehashed.load(Ordering::Relaxed))
    }
}

enum Fetched {
    Done,
    Mismatch,
    Gone,
    /// The sender stopped before the last byte.
    Stopped,
    Cut,
}

/// Receives what `ask` wants of the offer on `control`, over the flows `flows` gives, into `sink`.
pub async fn receive<S, F>(control: Channel<S>, flows: F, ask: &mut dyn Ask, sink: Arc<Mutex<dyn Sink>>, mut cancel: watch::Receiver<Option<Stopped>>, settings: Settings) -> Result<ReceiveReport>
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
    F: Flows<S> + 'static,
{
    let mut control = Control::start(control, settings.ping);
    let mut report = ReceiveReport::default();
    let offer_deadline = Instant::now() + settings.pages_wait;
    let Message::Offer { files, bytes, pages } = (match next_by(&mut control, &mut cancel, offer_deadline).await? {
        None => {
            report.cancelled = Some(give_up(control).await);
            return Ok(report);
        }
        Some(Event::Message(offer @ Message::Offer { .. })) => offer,
        Some(Event::Cancelled(cancelled)) => {
            report.cancelled = Some(cancelled);
            control.stop(cancelled).await;
            return Ok(report);
        }
        _ => bail!("Expected an offer"),
    }) else {
        bail!("Expected an offer")
    };
    let mut entries: Vec<Entry> = Vec::new();
    // What the offer holds so far, in memory: its entries, their sizes, the paths and hashes. Checked after every page,
    // so that a peer that lies about its size is stopped by the first page that goes past it.
    let (mut held, mut total) = (0u64, 0u64);
    for expected in 0..pages {
        let Some(event) = next_by(&mut control, &mut cancel, offer_deadline).await? else {
            report.cancelled = Some(give_up(control).await);
            return Ok(report);
        };
        match event {
            Event::Message(Message::Page { index, entries: page }) => {
                ensure!(index == expected, "A page out of order");
                ensure!(entries.len() + page.len() <= files as usize, "More entries than the offer said");
                for entry in &page {
                    total = total.checked_add(entry.size).filter(|total| *total <= bytes).ok_or_else(|| anyhow!("The offer does not add up"))?;
                    held += (entry.path.len() + entry.hash.len() + 48) as u64;
                }
                if held > settings.offer_bytes {
                    // Too much to hold: said, and the sender is done with.
                    control.send(Message::Declined { why: Why::Busy });
                    report.declined = Some(Why::Busy);
                    control.finish().await;
                    return Ok(report);
                }
                entries.extend(page);
            }
            Event::Cancelled(cancelled) => {
                report.cancelled = Some(cancelled);
                control.stop(cancelled).await;
                return Ok(report);
            }
            _ => bail!("Expected a page"),
        }
    }
    ensure!(entries.len() == files as usize && total == bytes, "The offer does not add up");
    let offered = Offered { files, bytes, entries };
    // The user may take minutes: the control's writer pings meanwhile, and a cancel from either side is still heard.
    let decision = tokio::select! {
        decision = timeout(settings.decision_wait, ask.decide(&offered)) => decision.unwrap_or(Decision::Declined(Why::Busy)),
        event = next(&mut control, &mut cancel) => match event? {
            Event::Cancelled(cancelled) => {
                report.cancelled = Some(cancelled);
                control.stop(cancelled).await;
                return Ok(report);
            }
            _ => bail!("Unexpected message"),
        },
    };
    let hashes = match decision {
        Decision::Declined(why) => {
            control.send(Message::Declined { why });
            report.declined = Some(why);
            control.finish().await;
            return Ok(report);
        }
        Decision::Want(hashes) => hashes.into_iter().collect::<HashSet<String>>(),
    };
    let mut seen = HashSet::new();
    let queue: VecDeque<Job> = offered.entries.iter().filter(|entry| hashes.contains(&entry.hash) && seen.insert(entry.hash.clone())).map(|entry| Job { entry: entry.clone(), retried: false, cuts: 0 }).collect();
    let wanted: Vec<String> = queue.iter().map(|job| job.entry.hash.clone()).collect();
    for chunk in wanted.chunks(1000) {
        control.send(Message::Want { hashes: chunk.to_vec() });
    }
    control.send(Message::WantEnd { files: wanted.len() as u32, bytes: queue.iter().map(|job| job.entry.size).sum() });
    let slots_wanted = queue.len().min(settings.flows);
    let queue = Arc::new(std::sync::Mutex::new(queue));
    let progress = Arc::new(Progress::default());
    let flows = Arc::new(Mutex::new(flows));
    let mut slots = JoinSet::new();
    for _ in 0..slots_wanted {
        slots.spawn(fetching(flows.clone(), queue.clone(), sink.clone(), control.out.clone(), progress.clone(), settings));
    }
    let mut ticker = interval(settings.progress);
    ticker.set_missed_tick_behavior(MissedTickBehavior::Delay);
    let mut last = (0, 0);
    let (mut window, mut window_bytes) = (Instant::now(), 0u64);
    loop {
        tokio::select! {
            joined = slots.join_next() => match joined {
                Some(Ok(part)) => {
                    let full = part.space;
                    report.got.extend(part.got);
                    report.bad.extend(part.bad);
                    report.gone.extend(part.gone);
                    report.failed.extend(part.failed);
                    if full {
                        // No file can go on: one Cancel, not a failure and a new handshake for every file.
                        let cancelled = Cancelled { why: Stopped::Space, by_peer: false };
                        control.send(Message::Cancel { why: cancelled.why });
                        report.cancelled = Some(cancelled);
                        slots.abort_all();
                        control.stop(cancelled).await;
                        return Ok(report);
                    }
                }
                Some(Err(_)) => {}
                None => break,
            },
            () = sleep_until(window + settings.stall) => {
                let now = progress.moved();
                if now.saturating_sub(window_bytes) < settings.stall_bytes {
                    slots.abort_all();
                    report.cancelled = Some(give_up(control).await);
                    return Ok(report);
                }
                (window, window_bytes) = (Instant::now(), now);
            }
            _ = ticker.tick() => {
                let now = progress.now();
                if now != last {
                    control.send(Message::Progress { files: now.0, bytes: now.1 });
                    last = now;
                }
            }
            event = next(&mut control, &mut cancel) => match event? {
                Event::Cancelled(cancelled) => {
                    report.cancelled = Some(cancelled);
                    slots.abort_all();
                    control.stop(cancelled).await;
                    return Ok(report);
                }
                Event::End => bail!(Cut),
                Event::Message(_) => {}
            },
        }
    }
    let now = progress.now();
    if now != last {
        control.send(Message::Progress { files: now.0, bytes: now.1 });
    }
    // After the last Got, which is queued ahead of it.
    control.finish().await;
    Ok(report)
}

/// One slot of the receiver: files from the queue, over a flow it keeps until it is cut or spent.
async fn fetching<S, F>(flows: Arc<Mutex<F>>, queue: Arc<std::sync::Mutex<VecDeque<Job>>>, sink: Arc<Mutex<dyn Sink>>, control: mpsc::UnboundedSender<Message>, progress: Arc<Progress>, settings: Settings) -> Part
where
    S: AsyncRead + AsyncWrite + Unpin + Send + 'static,
    F: Flows<S>,
{
    let mut part = Part::default();
    let mut flow: Option<Halves<S>> = None;
    let mut carried = 0u64;
    loop {
        let Some(mut job) = queue.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).pop_front() else { break };
        if flow.is_none() {
            match flows.lock().await.next().await {
                Ok(channel) => (flow, carried) = (Some(channel.split()), 0),
                Err(_) => {
                    part.failed.push(job.entry.hash);
                    break;
                }
            }
        }
        let Some((reader, writer)) = flow.as_mut() else { break };
        let hash = job.entry.hash.clone();
        match fetch(&job.entry, reader, writer, &sink, &progress).await {
            Ok(Fetched::Done) => {
                progress.files.fetch_add(1, Ordering::Relaxed);
                control.send(Message::Got { hash: hash.clone() }).ok();
                part.got.push(hash);
                carried += job.entry.size;
                if flow_is_spent(carried, settings.flow_bytes)
                    && let Some((_, mut writer)) = flow.take()
                {
                    let _ = writer.finish().await;
                }
            }
            Ok(Fetched::Mismatch) => {
                control.send(Message::Bad { hash: hash.clone() }).ok();
                if job.retried {
                    part.bad.push(hash);
                } else {
                    job.retried = true;
                    queue.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).push_front(job);
                }
            }
            Ok(Fetched::Gone) => {
                let _ = sink.lock().await.discard(&hash).await;
                part.gone.push(hash);
            }
            Ok(Fetched::Stopped) => {
                // The sender finished the flow before the last byte: it is over, and so is the file.
                let _ = sink.lock().await.discard(&hash).await;
                part.gone.push(hash);
                flow = None;
            }
            Ok(Fetched::Cut) => {
                // What was kept stays: the next flow asks from there.
                flow = None;
                job.cuts += 1;
                if job.cuts > settings.cuts {
                    part.failed.push(hash);
                } else {
                    queue.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).push_front(job);
                }
            }
            Err(error) => {
                flow = None;
                part.failed.push(hash);
                if is_space_error(&error) {
                    part.space = true;
                    break;
                }
            }
        }
    }
    if let Some((_, mut writer)) = flow {
        let _ = writer.finish().await;
    }
    part
}

/// One file over one flow: ask, read, hash, and put it in place if the hash is the offered one.
async fn fetch<R: AsyncRead + Unpin, W: AsyncWrite + Unpin>(entry: &Entry, reader: &mut Reader<R>, writer: &mut Writer<W>, sink: &Arc<Mutex<dyn Sink>>, progress: &Progress) -> Result<Fetched> {
    let begun = sink.lock().await.begin(entry).await?;
    let mut hasher = Sha256::new();
    let mut offset = 0;
    if let (Some(mut prefix), true) = (begun.prefix, begun.kept > 0 && begun.kept <= entry.size) {
        // What was kept is read and hashed again: it is not believed because it is there.
        let mut left = begun.kept;
        let mut block = vec![0u8; 64 * 1024];
        while left > 0 {
            let take = left.min(block.len() as u64) as usize;
            let read = prefix.read(&mut block[..take]).await?;
            if read == 0 {
                break;
            }
            hasher.update(&block[..read]);
            progress.rehashed.fetch_add(read as u64, Ordering::Relaxed);
            left -= read as u64;
        }
        if left == 0 {
            offset = begun.kept;
        } else {
            hasher = Sha256::new();
            sink.lock().await.discard(&entry.hash).await?;
        }
    } else if begun.kept > 0 {
        sink.lock().await.discard(&entry.hash).await?;
    }
    let outcome = async {
        writer.send(&Message::Get { hash: entry.hash.clone(), offset }.encode()?).await?;
        let Some(raw) = reader.recv().await? else { return Ok(Fetched::Stopped) };
        match Message::decode(raw)? {
            Message::Gone { hash } if hash == entry.hash => return Ok(Fetched::Gone),
            Message::Sending { size, offset: from } => ensure!(size == entry.size && from == offset, "Not the file that was asked"),
            _ => bail!("Expected Sending or Gone"),
        }
        let mut left = entry.size - offset;
        while left > 0 {
            let Some(bytes) = reader.recv().await? else { return Ok(Fetched::Stopped) };
            ensure!(bytes.len() as u64 <= left && !bytes.is_empty(), "More bytes than the file has");
            hasher.update(bytes);
            sink.lock().await.write(&entry.hash, bytes).await?;
            progress.bytes.fetch_add(bytes.len() as u64, Ordering::Relaxed);
            left -= bytes.len() as u64;
        }
        Ok(if s2_name(&hasher.finalize_reset()) == entry.hash {
            sink.lock().await.commit(&entry.hash).await?;
            Fetched::Done
        } else {
            sink.lock().await.discard(&entry.hash).await?;
            Fetched::Mismatch
        })
    }
    .await;
    match outcome {
        Err(error) if error.is::<Cut>() => Ok(Fetched::Cut),
        other => other,
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use crate::files::Cipher;
    use std::io::Cursor;
    use std::pin::Pin;
    use std::sync::atomic::AtomicBool;
    use std::task::{Context, Poll};
    use tokio::io::{AsyncWriteExt, DuplexStream, ReadBuf, duplex};

    const UP: [u8; 32] = [1u8; 32];
    const DOWN: [u8; 32] = [2u8; 32];

    /// A connection that can be cut from outside: once the flag is set, every read and write fails as a reset.
    pub(crate) struct Cuttable {
        inner: DuplexStream,
        cut: Arc<AtomicBool>,
    }

    fn reset() -> std::io::Error {
        std::io::Error::from(std::io::ErrorKind::ConnectionReset)
    }

    impl AsyncRead for Cuttable {
        fn poll_read(mut self: Pin<&mut Self>, context: &mut Context<'_>, buf: &mut ReadBuf<'_>) -> Poll<std::io::Result<()>> {
            if self.cut.load(Ordering::SeqCst) {
                return Poll::Ready(Err(reset()));
            }
            Pin::new(&mut self.inner).poll_read(context, buf)
        }
    }

    impl AsyncWrite for Cuttable {
        fn poll_write(mut self: Pin<&mut Self>, context: &mut Context<'_>, buf: &[u8]) -> Poll<std::io::Result<usize>> {
            if self.cut.load(Ordering::SeqCst) {
                return Poll::Ready(Err(reset()));
            }
            Pin::new(&mut self.inner).poll_write(context, buf)
        }

        fn poll_flush(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<std::io::Result<()>> {
            Pin::new(&mut self.inner).poll_flush(context)
        }

        fn poll_shutdown(mut self: Pin<&mut Self>, context: &mut Context<'_>) -> Poll<std::io::Result<()>> {
            Pin::new(&mut self.inner).poll_shutdown(context)
        }
    }

    /// Two ends of one connection, cut together.
    fn connection() -> (Channel<Cuttable>, Channel<Cuttable>, Arc<AtomicBool>) {
        let (x, y) = duplex(1 << 20);
        let cut = Arc::new(AtomicBool::new(false));
        let a = Channel::keyed_for_test(Cuttable { inner: x, cut: cut.clone() }, Cipher::ChaCha, &UP, &DOWN);
        let b = Channel::keyed_for_test(Cuttable { inner: y, cut: cut.clone() }, Cipher::ChaCha, &DOWN, &UP);
        (a, b, cut)
    }

    /// The flows of a session, made in advance, handed out one by one; what is asked of it is counted.
    pub(crate) struct Pool {
        channels: VecDeque<Channel<Cuttable>>,
        taken: Arc<AtomicU32>,
    }

    #[async_trait]
    impl Flows<Cuttable> for Pool {
        async fn next(&mut self) -> Result<Channel<Cuttable>> {
            match self.channels.pop_front() {
                Some(channel) => {
                    self.taken.fetch_add(1, Ordering::SeqCst);
                    Ok(channel)
                }
                None => std::future::pending().await,
            }
        }
    }

    pub(crate) struct Rig {
        pub(crate) sender_control: Channel<Cuttable>,
        pub(crate) receiver_control: Channel<Cuttable>,
        pub(crate) sender_flows: Pool,
        pub(crate) receiver_flows: Pool,
        /// One switch per flow, in the order they are made.
        pub(crate) cuts: Vec<Arc<AtomicBool>>,
        pub(crate) taken: Arc<AtomicU32>,
    }

    pub(crate) fn session(flows: usize) -> Rig {
        let (sender_control, receiver_control, _) = connection();
        let (mut sender_pool, mut receiver_pool, mut cuts) = (VecDeque::new(), VecDeque::new(), Vec::new());
        let taken = Arc::new(AtomicU32::new(0));
        for _ in 0..flows {
            let (a, b, cut) = connection();
            sender_pool.push_back(a);
            receiver_pool.push_back(b);
            cuts.push(cut);
        }
        Rig {
            sender_control,
            receiver_control,
            sender_flows: Pool { channels: sender_pool, taken: Arc::new(AtomicU32::new(0)) },
            receiver_flows: Pool { channels: receiver_pool, taken: taken.clone() },
            cuts,
            taken,
        }
    }

    fn content(n: usize, len: usize) -> Vec<u8> {
        (0..len).map(|index| (index * 31 + n * 7 + (index >> 8)) as u8).collect()
    }

    fn entry_of(path: &str, bytes: &[u8]) -> Entry {
        Entry { hash: s2_name(&Sha256::digest(bytes)), size: bytes.len() as u64, path: path.into() }
    }

    /// The sender's disk: files by hash, what was asked of it, and a few ways to go wrong.
    #[derive(Default)]
    struct Disk {
        files: HashMap<String, Vec<u8>>,
        asked: std::sync::Mutex<Vec<(String, u64)>>,
        /// This many of the next opens flip a byte.
        corrupt: AtomicU32,
        /// The file ends this many bytes early.
        short: Option<usize>,
        /// The file is no longer there.
        vanished: HashSet<String>,
        /// A pause between 4 KiB, so that a transfer lasts.
        pace: Duration,
    }

    #[async_trait]
    impl Source for Disk {
        async fn open(&self, hash: &str, offset: u64) -> Result<Option<Opened>> {
            self.asked.lock().unwrap().push((hash.to_string(), offset));
            if self.vanished.contains(hash) {
                return Ok(None);
            }
            let mut data = self.files.get(hash).cloned().ok_or_else(|| anyhow!("Unknown"))?;
            let size = data.len() as u64;
            if self.corrupt.load(Ordering::SeqCst) > 0 && !data.is_empty() {
                self.corrupt.fetch_sub(1, Ordering::SeqCst);
                let last = data.len() - 1;
                data[last] ^= 1;
            }
            let mut data = data.split_off(offset as usize);
            if let Some(short) = self.short {
                data.truncate(data.len().saturating_sub(short));
            }
            if self.pace.is_zero() {
                return Ok(Some(Opened { reader: Box::new(Cursor::new(data)), size }));
            }
            let (mut writer, reader) = duplex(4096);
            let pace = self.pace;
            tokio::spawn(async move {
                for chunk in data.chunks(4096) {
                    if writer.write_all(chunk).await.is_err() {
                        return;
                    }
                    sleep(pace).await;
                }
            });
            Ok(Some(Opened { reader: Box::new(reader), size }))
        }
    }

    /// The receiver's disk: partial files, finished files, and a switch to cut a flow after some bytes.
    #[derive(Default)]
    struct Memory {
        partial: HashMap<String, Vec<u8>>,
        done: HashMap<String, Vec<u8>>,
        discarded: Vec<String>,
        written: usize,
        cut_after: Option<(usize, Arc<AtomicBool>)>,
        /// Once this many bytes are written, one write fails like this.
        fail: Option<(usize, std::io::ErrorKind)>,
        /// Starting a file that has a kept part takes this long, and reading it again 20 ms or so a block.
        begin_delay: Duration,
        slow_prefix: Duration,
    }

    #[async_trait]
    impl Sink for Memory {
        async fn begin(&mut self, entry: &Entry) -> Result<Begun> {
            let kept = self.partial.get(&entry.hash).cloned().unwrap_or_default();
            if !kept.is_empty() && !self.begin_delay.is_zero() {
                sleep(self.begin_delay).await;
            }
            let prefix: Option<Box<dyn AsyncRead + Send + Unpin>> = if kept.is_empty() {
                None
            } else if self.slow_prefix.is_zero() {
                Some(Box::new(Cursor::new(kept.clone())))
            } else {
                // Read again from a slow card: 8 KiB, then a pause.
                let (mut writer, reader) = duplex(8192);
                let (pace, bytes) = (self.slow_prefix, kept.clone());
                tokio::spawn(async move {
                    for chunk in bytes.chunks(8192) {
                        if writer.write_all(chunk).await.is_err() {
                            return;
                        }
                        sleep(pace).await;
                    }
                });
                Some(Box::new(reader))
            };
            Ok(Begun { kept: kept.len() as u64, prefix })
        }

        async fn write(&mut self, hash: &str, bytes: &[u8]) -> Result<()> {
            self.partial.entry(hash.to_string()).or_default().extend_from_slice(bytes);
            self.written += bytes.len();
            if let Some((after, kind)) = self.fail
                && self.written >= after
            {
                self.fail = None;
                return Err(std::io::Error::from(kind).into());
            }
            if let Some((limit, cut)) = &self.cut_after
                && self.written >= *limit
            {
                cut.store(true, Ordering::SeqCst);
            }
            Ok(())
        }

        async fn commit(&mut self, hash: &str) -> Result<()> {
            let bytes = self.partial.remove(hash).unwrap_or_default();
            self.done.insert(hash.to_string(), bytes);
            Ok(())
        }

        async fn discard(&mut self, hash: &str) -> Result<()> {
            self.partial.remove(hash);
            self.discarded.push(hash.to_string());
            Ok(())
        }
    }

    /// A user who answers at once (or after a while).
    struct User {
        decision: Decision,
        wait: Duration,
    }

    #[async_trait]
    impl Ask for User {
        async fn decide(&mut self, _: &Offered) -> Decision {
            sleep(self.wait).await;
            self.decision.clone()
        }
    }

    pub(crate) fn fast() -> Settings {
        Settings { ping: Duration::from_millis(20), progress: Duration::from_millis(20), ..Settings::default() }
    }

    struct Outcome {
        sent: Result<SendReport>,
        received: Result<ReceiveReport>,
        sink: Arc<Mutex<Memory>>,
    }

    /// Both drivers over the rig, to the end (or 20 s).
    async fn run(rig: Rig, entries: Vec<Entry>, disk: Arc<Disk>, sink: Memory, user: User, settings: Settings, cancels: (watch::Receiver<Option<Stopped>>, watch::Receiver<Option<Stopped>>)) -> Outcome {
        let sink = Arc::new(Mutex::new(sink));
        let dynamic: Arc<Mutex<dyn Sink>> = sink.clone();
        let mut user = user;
        let both = async {
            tokio::join!(send(rig.sender_control, rig.sender_flows, entries, disk, cancels.0, settings), receive(rig.receiver_control, rig.receiver_flows, &mut user, dynamic, cancels.1, settings))
        };
        let (sent, received) = tokio::time::timeout(Duration::from_secs(20), both).await.expect("the exchange never ended");
        Outcome { sent, received, sink }
    }

    pub(crate) fn never() -> (watch::Sender<Option<Stopped>>, watch::Receiver<Option<Stopped>>) {
        watch::channel(None)
    }

    fn library(count: usize, len: impl Fn(usize) -> usize) -> (Vec<Entry>, Arc<Disk>, HashMap<String, Vec<u8>>) {
        let mut disk = Disk::default();
        let mut entries = Vec::new();
        let mut by_hash = HashMap::new();
        for n in 0..count {
            let bytes = content(n, len(n));
            let entry = entry_of(&format!("Album {}/{n:04}.mp3", n % 7), &bytes);
            disk.files.insert(entry.hash.clone(), bytes.clone());
            by_hash.insert(entry.hash.clone(), bytes);
            entries.push(entry);
        }
        (entries, Arc::new(disk), by_hash)
    }

    fn wants(entries: &[Entry]) -> User {
        User { decision: Decision::Want(entries.iter().map(|entry| entry.hash.clone()).collect()), wait: Duration::ZERO }
    }

    #[tokio::test]
    async fn five_hundred_small_files_arrive_through_four_flows_each_acknowledged() {
        let (entries, disk, by_hash) = library(500, |n| 1 + n * 3 % 900);
        let rig = session(4);
        let taken = rig.taken.clone();
        let user = wants(&entries);
        let (_a, ra) = never();
        let (_b, rb) = never();
        let out = run(rig, entries.clone(), disk, Memory::default(), user, fast(), (ra, rb)).await;
        let (sent, received) = (out.sent.unwrap(), out.received.unwrap());
        assert_eq!((received.got.len(), received.bad.len(), received.gone.len(), received.failed.len()), (500, 0, 0, 0));
        assert_eq!(sent.got.len(), 500, "every Got reached the sender");
        assert_eq!(taken.load(Ordering::SeqCst), 4, "four flows, no more");
        let sink = out.sink.lock().await;
        assert_eq!(sink.done, by_hash, "every byte of every file");
        assert!(sink.partial.is_empty());
    }

    #[tokio::test]
    async fn a_flow_cut_in_the_middle_of_a_file_is_resumed_from_what_was_kept_on_another() {
        let (entries, disk, by_hash) = library(1, |_| 700_000);
        let hash = entries[0].hash.clone();
        let rig = session(2);
        let flow_cut = rig.cuts[0].clone();
        let taken = rig.taken.clone();
        let user = wants(&entries);
        let (_a, ra) = never();
        let (_b, rb) = never();
        let memory = Memory { cut_after: Some((300_000, flow_cut)), ..Memory::default() };
        let out = run(rig, entries, disk.clone(), memory, user, fast(), (ra, rb)).await;
        let received = out.received.unwrap();
        assert_eq!((received.got.clone(), received.failed.len()), (vec![hash.clone()], 0));
        assert_eq!(taken.load(Ordering::SeqCst), 2, "a second flow after the cut");
        let asked = disk.asked.lock().unwrap().clone();
        assert_eq!(asked.len(), 2);
        assert_eq!(asked[0].1, 0);
        assert!(asked[1].1 >= 300_000 && asked[1].1 < 700_000, "asked from the offset kept: {asked:?}");
        assert_eq!(out.sink.lock().await.done[&hash], by_hash[&hash], "the kept part and the rest make the file");
        assert!(out.sent.is_ok());
    }

    #[tokio::test]
    async fn a_changed_byte_is_bad_then_asked_again_once_from_the_start() {
        let (entries, disk, by_hash) = library(2, |_| 5000);
        disk.corrupt.store(1, Ordering::SeqCst);
        let rig = session(2);
        let user = wants(&entries);
        let (_a, ra) = never();
        let (_b, rb) = never();
        let out = run(rig, entries.clone(), disk.clone(), Memory::default(), user, fast(), (ra, rb)).await;
        let (sent, received) = (out.sent.unwrap(), out.received.unwrap());
        assert_eq!((received.got.len(), received.bad.len()), (2, 0), "the second try is right");
        assert_eq!(sent.bad.len(), 1, "the sender was told Bad once");
        assert_eq!(disk.asked.lock().unwrap().iter().filter(|(_, offset)| *offset == 0).count(), 3, "two files and one more try");
        assert_eq!(out.sink.lock().await.done, by_hash);
        // Twice wrong: Bad, and no third try.
        let (entries, disk, _) = library(1, |_| 5000);
        disk.corrupt.store(5, Ordering::SeqCst);
        let rig = session(1);
        let user = wants(&entries);
        let (_a, ra) = never();
        let (_b, rb) = never();
        let out = run(rig, entries.clone(), disk.clone(), Memory::default(), user, fast(), (ra, rb)).await;
        let received = out.received.unwrap();
        assert_eq!((received.got.len(), received.bad.clone()), (0, vec![entries[0].hash.clone()]));
        assert_eq!(disk.asked.lock().unwrap().len(), 2);
        assert!(out.sink.lock().await.done.is_empty() && out.sink.lock().await.partial.is_empty(), "nothing wrong is kept");
    }

    #[tokio::test]
    async fn a_declined_offer_opens_no_flow() {
        let (entries, disk, _) = library(3, |_| 100);
        let rig = session(4);
        let taken = rig.taken.clone();
        let user = User { decision: Decision::Declined(Why::Space), wait: Duration::ZERO };
        let (_a, ra) = never();
        let (_b, rb) = never();
        let out = run(rig, entries, disk.clone(), Memory::default(), user, fast(), (ra, rb)).await;
        assert_eq!(out.sent.unwrap().declined, Some(Why::Space));
        assert_eq!(out.received.unwrap().declined, Some(Why::Space));
        assert_eq!(taken.load(Ordering::SeqCst), 0);
        assert!(disk.asked.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn the_receiver_may_cancel_and_so_may_the_sender() {
        for from_receiver in [true, false] {
            let (entries, mut disk, _) = library(4, |_| 400_000);
            Arc::get_mut(&mut disk).unwrap().pace = Duration::from_millis(5);
            let rig = session(2);
            let user = wants(&entries);
            let (sender_cancel, sender_watch) = never();
            let (receiver_cancel, receiver_watch) = never();
            let stop = async {
                sleep(Duration::from_millis(150)).await;
                if from_receiver { receiver_cancel.send(Some(Stopped::User)).unwrap() } else { sender_cancel.send(Some(Stopped::Network)).unwrap() }
            };
            let (out, ()) = tokio::join!(run(rig, entries, disk, Memory::default(), user, fast(), (sender_watch, receiver_watch)), stop);
            let (sent, received) = (out.sent.unwrap(), out.received.unwrap());
            if from_receiver {
                assert_eq!(received.cancelled, Some(Cancelled { why: Stopped::User, by_peer: false }));
                assert_eq!(sent.cancelled, Some(Cancelled { why: Stopped::User, by_peer: true }));
            } else {
                assert_eq!(sent.cancelled, Some(Cancelled { why: Stopped::Network, by_peer: false }));
                assert_eq!(received.cancelled, Some(Cancelled { why: Stopped::Network, by_peer: true }));
            }
            assert!(received.got.len() < 4, "stopped before the end");
        }
    }

    #[tokio::test]
    async fn the_control_is_kept_alive_while_the_user_is_asked() {
        let (entries, disk, _) = library(2, |_| 100);
        let user = User { decision: Decision::Want(entries.iter().map(|entry| entry.hash.clone()).collect()), wait: Duration::from_millis(500) };
        let mut rig = session(2);
        // 150 ms of silence is a cut, and the user takes 500.
        rig.sender_control.set_idle(Duration::from_millis(150));
        rig.receiver_control.set_idle(Duration::from_millis(150));
        let (_a, ra) = never();
        let (_b, rb) = never();
        let out = run(rig, entries.clone(), disk, Memory::default(), user, fast(), (ra, rb)).await;
        assert_eq!(out.received.unwrap().got.len(), 2);
        assert!(out.sent.is_ok());
        // Without the pings, the same wait is a cut.
        let (entries, disk, _) = library(2, |_| 100);
        let user = User { decision: Decision::Want(entries.iter().map(|entry| entry.hash.clone()).collect()), wait: Duration::from_millis(500) };
        let mut rig = session(2);
        rig.sender_control.set_idle(Duration::from_millis(150));
        rig.receiver_control.set_idle(Duration::from_millis(150));
        let (_a, ra) = never();
        let (_b, rb) = never();
        let silent = Settings { ping: Duration::from_secs(60), ..fast() };
        let out = run(rig, entries, disk, Memory::default(), user, silent, (ra, rb)).await;
        assert!(out.received.is_err() || out.sent.is_err(), "a cut");
    }

    #[tokio::test]
    async fn a_file_that_changed_while_it_was_sent_is_thrown_away_and_the_others_go_on() {
        let (entries, mut disk, by_hash) = library(3, |_| 3000);
        let changed = entries[1].hash.clone();
        // The middle file is gone from the disk; another ends early.
        Arc::get_mut(&mut disk).unwrap().vanished.insert(changed.clone());
        let rig = session(3);
        let user = wants(&entries);
        let (_a, ra) = never();
        let (_b, rb) = never();
        let out = run(rig, entries.clone(), disk, Memory::default(), user, fast(), (ra, rb)).await;
        let received = out.received.unwrap();
        assert_eq!((received.got.len(), received.gone.clone()), (2, vec![changed.clone()]));
        assert!(!out.sink.lock().await.done.contains_key(&changed));
        assert_eq!(out.sink.lock().await.done.len(), 2);
        assert!(by_hash.contains_key(&changed));
        // One that ends early: the sender stops the flow cleanly, the receiver discards.
        let (entries, mut disk, _) = library(1, |_| 5000);
        Arc::get_mut(&mut disk).unwrap().short = Some(10);
        let rig = session(2);
        let user = wants(&entries);
        let (_a, ra) = never();
        let (_b, rb) = never();
        let out = run(rig, entries.clone(), disk, Memory::default(), user, fast(), (ra, rb)).await;
        let received = out.received.unwrap();
        assert_eq!((received.got.len(), received.gone), (0, vec![entries[0].hash.clone()]));
        assert!(out.sink.lock().await.partial.is_empty(), "nothing of it is kept");
    }

    #[tokio::test]
    async fn a_flow_that_has_carried_its_bytes_is_replaced_by_a_new_one() {
        assert!(!flow_is_spent(FLOW_BYTES - 1, FLOW_BYTES));
        assert!(flow_is_spent(FLOW_BYTES, FLOW_BYTES));
        let (entries, disk, by_hash) = library(4, |_| 1000);
        let rig = session(4);
        let taken = rig.taken.clone();
        let user = wants(&entries);
        let (_a, ra) = never();
        let (_b, rb) = never();
        // One slot, a flow that is spent after two files: two flows in all.
        let settings = Settings { flows: 1, flow_bytes: 1500, ..fast() };
        let out = run(rig, entries, disk, Memory::default(), user, settings, (ra, rb)).await;
        assert_eq!(out.received.unwrap().got.len(), 4);
        assert_eq!(taken.load(Ordering::SeqCst), 2);
        assert_eq!(out.sink.lock().await.done, by_hash);
    }

    fn some_hash() -> String {
        format!("s2:{}", "a".repeat(64))
    }

    /// What a hostile sender says on the control, then pings so that the connection never looks silent. What the receiver
    /// sent comes back in the task's result.
    fn hostile_sender(control: Channel<Cuttable>, say: Vec<Message>) -> tokio::task::JoinHandle<Vec<Message>> {
        tokio::spawn(async move {
            let (mut reader, mut writer) = control.split();
            for message in say {
                writer.send(&message.encode().unwrap()).await.unwrap();
            }
            let pinging = tokio::spawn(async move {
                while writer.send(&Message::Ping {}.encode().unwrap()).await.is_ok() {
                    sleep(Duration::from_millis(20)).await;
                }
            });
            let mut heard = Vec::new();
            while let Ok(Some(raw)) = reader.recv().await {
                if let Ok(message) = Message::decode(raw) {
                    heard.push(message);
                }
            }
            pinging.abort();
            heard
        })
    }

    async fn receive_from_hostile(say: Vec<Message>, settings: Settings) -> (Result<ReceiveReport>, Vec<Message>) {
        let rig = session(1);
        let (_a, cancel) = never();
        let hostile = hostile_sender(rig.sender_control, say);
        let mut user = User { decision: Decision::Declined(Why::User), wait: Duration::ZERO };
        let sink: Arc<Mutex<dyn Sink>> = Arc::new(Mutex::new(Memory::default()));
        let result = receive(rig.receiver_control, rig.receiver_flows, &mut user, sink, cancel, settings).await;
        (result, hostile.await.unwrap())
    }

    fn page_of(count: usize, size: u64) -> Message {
        Message::Page { index: 0, entries: (0..count).map(|n| Entry { hash: some_hash(), size, path: format!("{n}.mp3") }).collect() }
    }

    #[tokio::test]
    async fn an_offer_that_lies_about_its_size_is_stopped_by_the_first_page_that_goes_past_it() {
        // More entries than files: refused at the page, not after the last one.
        let (result, _) = receive_from_hostile(vec![Message::Offer { files: 2, bytes: 10, pages: 2 }, page_of(3, 1)], fast()).await;
        assert!(result.unwrap_err().to_string().contains("More entries"));
        // More bytes than the offer said, with sizes whose sum would overflow a u64: an error, not a panic.
        let (result, _) = receive_from_hostile(vec![Message::Offer { files: 3, bytes: 100, pages: 1 }, page_of(3, crate::filemsg::MAX_SIZE)], fast()).await;
        assert!(result.unwrap_err().to_string().contains("does not add up"));
    }

    #[tokio::test]
    async fn an_offer_too_big_to_hold_is_declined_as_busy() {
        let (entries, disk, _) = library(200, |_| 10);
        let rig = session(1);
        let (_a, ra) = never();
        let (_b, rb) = never();
        let small = Settings { offer_bytes: 2000, ..fast() };
        let out = run(rig, entries.clone(), disk.clone(), Memory::default(), wants(&entries), small, (ra, rb)).await;
        assert_eq!(out.received.unwrap().declined, Some(Why::Busy));
        assert_eq!(out.sent.unwrap().declined, Some(Why::Busy));
        assert!(disk.asked.lock().unwrap().is_empty());
    }

    #[tokio::test]
    async fn pages_that_never_come_are_given_up_on_although_the_pings_keep_coming() {
        let hostile = vec![Message::Offer { files: 1, bytes: 1, pages: 1 }];
        let started = Instant::now();
        let (result, heard) = receive_from_hostile(hostile, Settings { pages_wait: Duration::from_millis(150), ..fast() }).await;
        assert!(started.elapsed() < Duration::from_secs(2), "the deadline is the setting's");
        assert_eq!(result.unwrap().cancelled, Some(Cancelled { why: Stopped::Network, by_peer: false }));
        assert!(heard.contains(&Message::Cancel { why: Stopped::Network }), "the other side is told why: {heard:?}");
    }

    #[tokio::test]
    async fn a_user_who_never_answers_is_declined_as_busy_and_a_receiver_that_never_answers_is_given_up_on() {
        let (entries, disk, _) = library(2, |_| 100);
        let rig = session(1);
        let (_a, ra) = never();
        let (_b, rb) = never();
        let user = User { decision: Decision::Want(vec![]), wait: Duration::from_secs(30) };
        let settings = Settings { decision_wait: Duration::from_millis(100), pages_wait: Duration::from_millis(100), ..fast() };
        let started = Instant::now();
        let out = run(rig, entries.clone(), disk.clone(), Memory::default(), user, settings, (ra, rb)).await;
        assert!(started.elapsed() < Duration::from_secs(2), "declined at the setting's deadline, not the user's 30 s");
        assert_eq!(out.received.unwrap().declined, Some(Why::Busy));
        assert_eq!(out.sent.unwrap().declined, Some(Why::Busy));
        // A receiver that only pings.
        let rig = session(1);
        let (_c, rc) = never();
        let hostile = hostile_sender(rig.receiver_control, vec![]);
        let started = Instant::now();
        let report = send(rig.sender_control, rig.sender_flows, entries, disk, rc, settings).await.unwrap();
        assert!(started.elapsed() < Duration::from_secs(2));
        assert_eq!(report.cancelled, Some(Cancelled { why: Stopped::Network, by_peer: false }));
        assert!(hostile.await.unwrap().contains(&Message::Cancel { why: Stopped::Network }));
    }

    #[tokio::test]
    async fn a_transfer_that_crawls_is_cancelled_as_a_network_stall() {
        let (entries, mut disk, _) = library(1, |_| 400_000);
        Arc::get_mut(&mut disk).unwrap().pace = Duration::from_millis(50);
        let rig = session(1);
        let (_a, ra) = never();
        let (_b, rb) = never();
        let settings = Settings { stall: Duration::from_millis(200), stall_bytes: 1_000_000, ..fast() };
        let out = run(rig, entries.clone(), disk, Memory::default(), wants(&entries), settings, (ra, rb)).await;
        let (sent, received) = (out.sent.unwrap(), out.received.unwrap());
        assert_eq!(received.cancelled.map(|cancelled| cancelled.why), Some(Stopped::Network));
        assert_eq!(sent.cancelled.map(|cancelled| cancelled.why), Some(Stopped::Network));
        assert!(received.got.is_empty());
    }

    #[tokio::test]
    async fn a_full_disk_cancels_the_session_once_and_another_error_fails_only_its_file() {
        let (entries, disk, _) = library(10, |_| 1000);
        let rig = session(2);
        let taken = rig.taken.clone();
        let (_a, ra) = never();
        let (_b, rb) = never();
        let memory = Memory { fail: Some((3000, std::io::ErrorKind::StorageFull)), ..Memory::default() };
        let out = run(rig, entries.clone(), disk, memory, wants(&entries), Settings { flows: 2, ..fast() }, (ra, rb)).await;
        let (sent, received) = (out.sent.unwrap(), out.received.unwrap());
        assert_eq!(received.cancelled, Some(Cancelled { why: Stopped::Space, by_peer: false }));
        assert_eq!(sent.cancelled, Some(Cancelled { why: Stopped::Space, by_peer: true }));
        assert!(taken.load(Ordering::SeqCst) <= 2, "no new flow for every file: {}", taken.load(Ordering::SeqCst));
        // Any other error of the disk is that file's.
        let (entries, disk, _) = library(10, |_| 1000);
        let rig = session(4);
        let (_a, ra) = never();
        let (_b, rb) = never();
        let memory = Memory { fail: Some((3000, std::io::ErrorKind::PermissionDenied)), ..Memory::default() };
        let out = run(rig, entries.clone(), disk, memory, wants(&entries), Settings { flows: 2, ..fast() }, (ra, rb)).await;
        let received = out.received.unwrap();
        assert!(received.cancelled.is_none());
        assert_eq!((received.got.len(), received.failed.len()), (9, 1));
    }

    #[tokio::test]
    async fn a_file_that_was_offered_but_not_asked_for_is_not_served() {
        let (entries, disk, _) = library(2, |_| 100);
        let (wanted, other) = (entries[0].hash.clone(), entries[1].hash.clone());
        let rig = session(1);
        let (_a, ra) = never();
        let (sender_flows, receiver_flows) = (rig.sender_flows, rig.receiver_flows);
        let hostile = tokio::spawn(async move {
            let (mut control_reader, mut control_writer) = rig.receiver_control.split();
            let _ = control_reader.recv().await;
            control_writer.send(&Message::Want { hashes: vec![wanted] }.encode().unwrap()).await.unwrap();
            control_writer.send(&Message::WantEnd { files: 1, bytes: 100 }.encode().unwrap()).await.unwrap();
            let mut receiver_flows = receiver_flows;
            let (mut flow_reader, mut flow_writer) = receiver_flows.next().await.unwrap().split();
            flow_writer.send(&Message::Get { hash: other, offset: 0 }.encode().unwrap()).await.unwrap();
            let _ = flow_reader.recv().await;
            sleep(Duration::from_millis(100)).await;
        });
        let _ = timeout(Duration::from_secs(2), send(rig.sender_control, sender_flows, entries, disk.clone(), ra, fast())).await;
        assert!(disk.asked.lock().unwrap().is_empty(), "the file was never opened");
        hostile.await.unwrap();
    }

    #[tokio::test]
    async fn a_resume_whose_kept_part_takes_longer_than_the_silence_limit_to_read_still_resumes() {
        // The flows are cut for 150 ms of silence. The receiver reads its kept part again for 400 ms before it asks, so the
        // sender waits for a Get longer than that, and the receiver's own wait for the answer starts when it asked.
        let (entries, disk, by_hash) = library(1, |_| 700_000);
        let hash = entries[0].hash.clone();
        let mut rig = session(2);
        for channel in rig.sender_flows.channels.iter_mut().chain(rig.receiver_flows.channels.iter_mut()) {
            channel.set_idle(Duration::from_millis(150));
        }
        let flow_cut = rig.cuts[0].clone();
        let (_a, ra) = never();
        let (_b, rb) = never();
        let memory = Memory { cut_after: Some((300_000, flow_cut)), begin_delay: Duration::from_millis(400), ..Memory::default() };
        let out = run(rig, entries, disk.clone(), memory, wants(&entries_of(&hash)), fast(), (ra, rb)).await;
        let received = out.received.unwrap();
        assert_eq!((received.got.clone(), received.failed.len()), (vec![hash.clone()], 0), "a resume that outlasts the silence limit is not five cuts");
        assert!(disk.asked.lock().unwrap()[1].1 >= 300_000);
        assert_eq!(out.sink.lock().await.done[&hash], by_hash[&hash]);
    }

    fn entries_of(hash: &str) -> Vec<Entry> {
        vec![Entry { hash: hash.to_string(), size: 0, path: String::new() }]
    }

    #[tokio::test]
    async fn the_sender_counts_what_it_sends_and_not_what_the_receiver_says_it_received() {
        let (entries, disk, _) = library(1, |_| 100_000);
        let hash = entries[0].hash.clone();
        let rig = session(1);
        let (_a, ra) = never();
        // A receiver that asks for the file, never opens a flow, and reports more and more progress.
        let liar = tokio::spawn(async move {
            let (mut reader, mut writer) = rig.receiver_control.split();
            let _ = reader.recv().await;
            writer.send(&Message::Want { hashes: vec![hash] }.encode().unwrap()).await.unwrap();
            writer.send(&Message::WantEnd { files: 1, bytes: 100_000 }.encode().unwrap()).await.unwrap();
            for step in 1..200u64 {
                if writer.send(&Message::Progress { files: 0, bytes: step * 50_000 }.encode().unwrap()).await.is_err() {
                    return;
                }
                sleep(Duration::from_millis(20)).await;
            }
        });
        let settings = Settings { stall: Duration::from_millis(200), stall_bytes: 1000, ..fast() };
        let started = Instant::now();
        let report = send(rig.sender_control, rig.sender_flows, entries, disk, ra, settings).await.unwrap();
        assert_eq!(report.cancelled, Some(Cancelled { why: Stopped::Network, by_peer: false }), "its word is not a measure");
        assert!(started.elapsed() < Duration::from_secs(3));
        liar.abort();
    }

    #[tokio::test]
    async fn bytes_read_again_to_check_a_kept_part_are_progress_for_the_stall() {
        let (entries, disk, by_hash) = library(1, |_| 700_000);
        let hash = entries[0].hash.clone();
        let rig = session(2);
        let flow_cut = rig.cuts[0].clone();
        let memory = Memory { cut_after: Some((300_000, flow_cut)), slow_prefix: Duration::from_millis(20), ..Memory::default() };
        let sink = Arc::new(Mutex::new(memory));
        let dynamic: Arc<Mutex<dyn Sink>> = sink.clone();
        let (_a, ra) = never();
        let (_b, rb) = never();
        let mut user = wants(&entries);
        // The receiver's window is short, the sender's is not: a rehash is work, and the sender's measure is its own.
        let short = Settings { stall: Duration::from_millis(100), stall_bytes: 10_000, ..fast() };
        let both = async { tokio::join!(send(rig.sender_control, rig.sender_flows, entries, disk, ra, fast()), receive(rig.receiver_control, rig.receiver_flows, &mut user, dynamic, rb, short)) };
        let (sent, received) = tokio::time::timeout(Duration::from_secs(20), both).await.expect("never ended");
        let received = received.unwrap();
        assert_eq!(received.got, vec![hash.clone()], "{:?}", received.cancelled);
        assert!(sent.is_ok());
        assert_eq!(sink.lock().await.done[&hash], by_hash[&hash]);
    }

    #[tokio::test]
    async fn a_hash_asked_twice_ends_the_exchange() {
        let (entries, disk, _) = library(2, |_| 100);
        let hash = entries[0].hash.clone();
        let rig = session(1);
        let (_a, ra) = never();
        let hostile = tokio::spawn(async move {
            let (mut reader, mut writer) = rig.receiver_control.split();
            let _ = reader.recv().await;
            writer.send(&Message::Want { hashes: vec![hash.clone(), hash] }.encode().unwrap()).await.unwrap();
            writer.send(&Message::WantEnd { files: 2, bytes: 200 }.encode().unwrap()).await.unwrap();
            sleep(Duration::from_millis(200)).await;
        });
        let result = send(rig.sender_control, rig.sender_flows, entries, disk, ra, fast()).await;
        assert!(result.unwrap_err().to_string().contains("twice"));
        hostile.await.unwrap();
    }

    #[tokio::test]
    async fn a_get_past_the_size_closes_the_flow_and_a_file_that_cannot_be_listed_is_not_offered() {
        let (mut entries, disk, _) = library(1, |_| 100);
        let size = entries[0].size;
        let hash = entries[0].hash.clone();
        // A path the other side would refuse for the whole page: left out of the offer, said in the report.
        entries.push(Entry { path: "d/".repeat(40) + "a.mp3", ..entries[0].clone() });
        let rig = session(1);
        let (_a, ra) = never();
        let (sender_flow, receiver_flow) = (rig.sender_flows, rig.receiver_flows);
        let hostile = tokio::spawn(async move {
            let (mut control_reader, mut control_writer) = rig.receiver_control.split();
            let Some(Message::Offer { files, .. }) = control_reader.recv().await.unwrap().map(|raw| Message::decode(raw).unwrap()) else { panic!("an offer") };
            assert_eq!(files, 1, "the file that cannot be listed is not in the offer");
            control_writer.send(&Message::Want { hashes: vec![hash.clone()] }.encode().unwrap()).await.unwrap();
            control_writer.send(&Message::WantEnd { files: 1, bytes: size }.encode().unwrap()).await.unwrap();
            let mut receiver_flow = receiver_flow;
            let (mut flow_reader, mut flow_writer) = receiver_flow.next().await.unwrap().split();
            flow_writer.send(&Message::Get { hash, offset: size + 1 }.encode().unwrap()).await.unwrap();
            // The sender closes this flow: nothing comes back.
            let _ = flow_reader.recv().await;
            sleep(Duration::from_millis(100)).await;
        });
        let report = send(rig.sender_control, sender_flow, entries, disk.clone(), ra, fast());
        // The exchange itself ends when the hostile side drops the control.
        let _ = tokio::time::timeout(Duration::from_secs(2), report).await;
        assert!(disk.asked.lock().unwrap().is_empty(), "the file was never opened for an offset past its end");
        hostile.await.unwrap();
    }

    #[tokio::test]
    async fn a_request_for_a_file_that_was_not_offered_ends_the_exchange() {
        let (entries, disk, _) = library(1, |_| 100);
        let rig = session(1);
        let (_a, ra) = never();
        let hostile = tokio::spawn(async move {
            let (mut reader, mut writer) = rig.receiver_control.split();
            let _ = reader.recv().await;
            let stranger = format!("s2:{}", "0".repeat(64));
            writer.send(&Message::Want { hashes: vec![stranger] }.encode().unwrap()).await.unwrap();
            writer.send(&Message::WantEnd { files: 1, bytes: 1 }.encode().unwrap()).await.unwrap();
            sleep(Duration::from_millis(200)).await;
        });
        let result = send(rig.sender_control, rig.sender_flows, entries, disk, ra, fast()).await;
        assert!(result.unwrap_err().to_string().contains("not offered"));
        hostile.await.unwrap();
    }
}
