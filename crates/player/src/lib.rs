//! Local file playback, and server songs over HTTP (`http.rs`). Engine thread owns audio device (cpal stream not Send everywhere).

pub mod export;
pub mod http;
pub mod key;
mod lengths;
pub mod level;
mod live;
#[cfg(feature = "detector")]
pub mod mic;
mod output;
mod queue;
pub mod shape;
pub mod silence;
pub mod tempo;

pub use level::{Known, SongLoudness};
pub use music_dsp::{Effects, Levels, Live as LiveSettings, tap::Tap, viz};
pub use output::devices as output_devices;
pub use queue::Queue;
pub use silence::Trim;

use anyhow::Result;
use output::{Output, Pulse};
use rodio::source::{SeekError, Zero};
use rodio::{Decoder, Source};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, VecDeque};
use std::fs::File;
use std::io::{Cursor, Read, Seek};
use std::panic::{AssertUnwindSafe, catch_unwind};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender, TryRecvError};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

/// An output that asks for no sound this long is stuck: a real one asks several times a second.
const STILL: Duration = Duration::from_secs(5);
/// One that said it stopped, on Windows: time for `unplug.rs` (src-tauri) to say headphones left.
const LEFT: Duration = Duration::from_secs(1);
/// A song without an output looks for one this often.
const OUTPUT_RETRY: Duration = Duration::from_secs(1);
/// A seek is answered within a block of sound; a server's bytes that take longer are not waited for.
const SEEK_WAIT: Duration = Duration::from_millis(500);
/// Server songs being opened at once, given up ones included: skips on a server that stalls don't pile up requests.
const OPENINGS: usize = 8;
/// Past `OPENINGS`, a song still wanted after this long opens all the same: it may not be on the server that stalls.
const OPENING_WAIT: Duration = Duration::from_secs(1);

#[derive(Debug, Deserialize, ts_rs::TS)]
#[serde(tag = "type", rename_all = "camelCase")]
#[ts(export, rename = "PlayerCommand")]
pub enum Command {
    /// `run`: the caller's number for these songs, given back in each status (a path can't tell two runs apart).
    Play { paths: Vec<PathBuf>, run: u64 },
    /// Rust-side only (preview bytes). `label` stands in for path in status.
    #[serde(skip)]
    PlayMemory { label: PathBuf, bytes: Arc<[u8]>, run: u64 },
    /// Skip the silence at the start of local songs (Settings › Playback), and report where the music ends.
    SkipSilence { on: bool },
    /// Rust-side only: measured silence of files (cache or fresh), used when they play.
    #[serde(skip)]
    Trims { list: Vec<(PathBuf, Trim)> },
    /// Rust-side only: how loud songs are (or the album each plays in), for Volume normalisation when they play.
    #[serde(skip)]
    Loudness { list: Vec<(PathBuf, Known)> },
    /// Rust-side only: how loud the songs measured so far usually are, LUFS, for the next ones nobody knows.
    #[serde(skip)]
    UsualLoudness { file: Option<f32>, server: Option<f32> },
    Toggle,
    Seek { ms: u64 },
    Next,
    Prev,
    Volume { value: f32 },
    /// Keep current file, drop the rest (shuffle turned on mid-run). Current plays on, no gap.
    Truncate,
    Stop,
    /// Rust-side only: who opens server songs (`http::PREFIX` paths), with their auth.
    #[serde(skip)]
    #[ts(skip)]
    Remote { fetch: http::Remote },
    /// Rust-side only: Windows' default output changed. What plays moves to it, same place, paused or not.
    #[serde(skip)]
    Reopen,
    /// The output device by name (None: the system's default); what plays moves to it as for `Reopen`.
    SetDevice { name: Option<String> },
}

#[derive(Debug, Clone, Default, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "PlayerStatus")]
pub struct Status {
    /// The number of the last run asked for (`Command::Play`), stopped or over included.
    pub run: u64,
    pub path: Option<PathBuf>,
    pub position_ms: u64,
    pub duration_ms: Option<u64>,
    pub paused: bool,
    /// Next files in queue (max 50).
    pub upcoming: Vec<PathBuf>,
    /// Last error that is no song's own (the output), cleared once read.
    pub error: Option<String>,
    /// Songs of this run that can't play, in the order met, each told once: often in advance, as the one before plays.
    pub refused: Vec<Refused>,
    /// Queue ran out on its own (not stopped): caller moves on.
    pub ended: bool,
    /// Skip silence on and the playing file's music ends here (ms), well before the file does: its early end.
    pub trim_end_ms: Option<u64>,
}

/// A song that can't play, or not to its end.
#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct Refused {
    pub path: PathBuf,
    /// For the user, a local file named first.
    pub why: String,
}

/// Handle to engine thread. Thread exits when handle dropped.
pub struct Player {
    tx: Sender<Command>,
    status: Arc<Mutex<Status>>,
    /// Live processing settings in, levels out (shared with every playing source).
    control: Arc<music_dsp::Control>,
}

impl Player {
    pub fn spawn() -> Self {
        let (tx, rx) = mpsc::channel();
        let status = Arc::new(Mutex::new(Status::default()));
        let shared = status.clone();
        let control = Arc::new(music_dsp::Control::default());
        let live = control.clone();
        std::thread::spawn(move || {
            let mut e = Engine { volume: 1.0, control: live, ..Default::default() };
            loop {
                // Timeout = tick: detect track ends, preload next; sooner while a song is being opened, to start it at once.
                // Nothing loaded: nothing to look at before the next command.
                let next = match e.round() {
                    Some(wait) => rx.recv_timeout(wait),
                    None => rx.recv().map_err(|_| RecvTimeoutError::Disconnected),
                };
                match next {
                    Ok(cmd) => {
                        // Before the command: a seek waits for an answer that a dead stream never gives.
                        e.follow_output();
                        if let Err(err) = e.handle(cmd) {
                            e.error = Some(format!("{err:#}"));
                        }
                    }
                    Err(RecvTimeoutError::Timeout) => {}
                    Err(RecvTimeoutError::Disconnected) => return,
                }
                e.tick();
                let mut st = shared.lock().unwrap();
                let (run, error, mut refused) = (st.run, st.error.take(), std::mem::take(&mut st.refused));
                *st = e.status();
                st.error = e.error.take().or(error);
                // Not read yet: kept, but not for another run's songs.
                if run != st.run {
                    refused.clear();
                }
                refused.append(&mut e.refused);
                st.refused = refused;
            }
        });
        Self { tx, status, control }
    }

    /// Live processing (Volume normalisation…): applies to what plays now and next.
    pub fn set_live(&self, live: LiveSettings) {
        self.control.set(live);
    }

    /// Live Editor settings: apply to what plays now and next, from the next block.
    pub fn set_effects(&self, effects: Effects) {
        self.control.set_effects(effects);
    }

    /// What plays now, as heard (meters, cover animation).
    pub fn levels(&self) -> Levels {
        self.control.levels()
    }

    /// A copy of what plays, for the visualizer (`music_dsp::viz`); empty until someone listens.
    pub fn tap(&self) -> Arc<music_dsp::tap::Tap> {
        self.control.tap().clone()
    }

    pub fn send(&self, cmd: Command) {
        let _ = self.tx.send(cmd);
    }

    pub fn status(&self) -> Status {
        let mut st = self.status.lock().unwrap();
        let out = st.clone();
        st.error = None;
        st.refused.clear();
        out
    }
}

/// Where a song's failure is said while it plays (the sink only sees its end), for the status.
type Failed = Arc<Mutex<Option<String>>>;

/// A song opened, ready for the sink.
struct Opened {
    source: Box<dyn Source + Send>,
    failed: Failed,
    /// A server song's bytes: they end with the song.
    stream: Option<http::Closer>,
}

/// A seek asked of a song, done by the sound thread, and where it answers.
type SeekOrder = Arc<Mutex<Option<(Duration, Sender<Result<(), SeekError>>)>>>;

/// A song in the sink.
struct Loaded {
    duration_ms: Option<u64>,
    /// Set = source ends at once, sink moves past it.
    stop: Arc<AtomicBool>,
    /// How loud it is, read by its source block by block.
    loudness: live::FileLoudness,
    seek: SeekOrder,
    failed: Failed,
    _stream: Option<http::Closer>,
}

#[derive(Default)]
struct Engine {
    /// Opened on first play: no audio device needed until then.
    device: Option<Output>,
    /// The output left and the current song waits for another, paused (true) or not: its place is `seek_to`.
    stranded: Option<bool>,
    /// When an output was last looked for by this thread itself.
    output_tried: Option<Instant>,
    /// Whether the output still asks `player` for sound.
    pulse: Option<Pulse>,
    /// Outputs opened again in a row because the one before went still (`revive`).
    revived: u32,
    /// When this output, stopped, was paused until the user says so (`hold`).
    held: Option<Instant>,
    /// The output device the user picked (None: the system's default).
    device_name: Option<String>,
    player: Option<rodio::Player>,
    /// The songs in `player` are paused. Ours and not rodio's: a paused song still has to take a seek (`land`).
    paused: Arc<AtomicBool>,
    queue: Queue,
    /// The queue's number (`Command::Play`).
    run: u64,
    /// What the sink holds, same order as queue's loaded window.
    loaded: VecDeque<Loaded>,
    /// The server song being opened on a thread of its own: always the one the queue wants next. Dropped = given up.
    opening: Option<Receiver<Result<Opened>>>,
    /// Held by each thread that opens a song, given up or not: counts them (`OPENINGS`).
    openings: Arc<()>,
    /// When the current song was asked for (a play, a skip).
    asked: Option<Instant>,
    /// Where the current song starts once it is open (a seek asked meanwhile, a new output); None: at its music.
    seek_to: Option<u64>,
    volume: f32,
    error: Option<String>,
    refused: Vec<Refused>,
    /// In-memory item (preview), matched by label in queue.
    memory: Option<(PathBuf, Arc<[u8]>)>,
    control: Arc<music_dsp::Control>,
    skip_silence: bool,
    /// Silence measured per file (set by the shell before a song plays).
    trims: HashMap<PathBuf, Trim>,
    /// How loud each song is (set by the shell before it plays).
    loudness: HashMap<PathBuf, Known>,
    /// How loud songs usually are: the files', the servers'.
    usual_file: Option<f32>,
    usual_server: Option<f32>,
    /// Opens server songs; none until the shell sets it.
    remote: Option<http::Remote>,
}

impl Engine {
    fn handle(&mut self, cmd: Command) -> Result<()> {
        match cmd {
            Command::Play { paths, run } => {
                self.memory = None;
                self.run = run;
                self.queue = Queue::new(paths, 0);
                self.restart()?;
            }
            Command::PlayMemory { label, bytes, run } => {
                self.run = run;
                self.memory = Some((label.clone(), bytes));
                self.queue = Queue::new(vec![label], 0);
                self.restart()?;
            }
            Command::SkipSilence { on } => self.skip_silence = on,
            Command::Remote { fetch } => self.remote = Some(fetch),
            Command::Trims { list } => {
                if self.trims.len() > 500 {
                    self.trims.clear();
                }
                // Arrived after its song began (a slow scan): a seek past the silence, if still inside it.
                let late = self.queue.current().and_then(|c| list.iter().find(|(p, t)| p == c && t.start_ms > 0 && self.trims.get(c).is_none_or(|old| old.start_ms == 0)).map(|(_, t)| t.start_ms));
                self.trims.extend(list);
                if let Some(ms) = late.filter(|_| self.skip_silence && !self.loaded.is_empty())
                    && self.control.position_ms() + 200 < ms
                {
                    let _ = self.seek(ms);
                }
            }
            Command::Loudness { list } => {
                if self.loudness.len() > 500 {
                    self.loudness.clear();
                }
                self.loudness.extend(list);
                // One that already plays by its loudness keeps it (`Processor::expect`).
                for (path, song) in self.queue.loaded().iter().zip(&self.loaded) {
                    if let Some(known) = self.loudness.get(path) {
                        *song.loudness.lock().unwrap() = Some(*known);
                    }
                }
            }
            Command::UsualLoudness { file, server } => (self.usual_file, self.usual_server) = (file, server),
            Command::Toggle => {
                // Sent before the interface saw that pause: it meant the same.
                if self.held.is_some_and(|at| at.elapsed() < LEFT) && self.paused.load(Ordering::Relaxed) {
                    return Ok(());
                }
                if let Some(paused) = &mut self.stranded {
                    *paused = !*paused;
                } else if self.player.is_some() {
                    self.paused.fetch_xor(true, Ordering::Relaxed);
                }
            }
            Command::Seek { ms } => {
                if !self.loaded.is_empty() {
                    self.seek(ms)?;
                } else if self.queue.current().is_some() {
                    // Still being opened, or no output yet: it starts there.
                    self.seek_to = Some(ms);
                }
            }
            Command::Next => {
                if self.queue.jump(1) {
                    self.restart()?;
                }
            }
            Command::Prev => {
                if self.queue.jump(-1) {
                    self.restart()?;
                }
            }
            Command::Volume { value } => {
                self.volume = value.clamp(0.0, 1.0);
                if let Some(p) = &self.player {
                    p.set_volume(self.volume);
                }
            }
            Command::Truncate => {
                self.queue.truncate();
                for song in self.loaded.drain(1.min(self.loaded.len())..) {
                    song.stop.store(true, Ordering::Relaxed);
                }
                // The next song being opened goes too, not the current one.
                if !self.loaded.is_empty() {
                    self.opening = None;
                }
            }
            Command::SetDevice { name } => {
                self.device_name = name;
                return self.handle(Command::Reopen);
            }
            Command::Reopen => {
                self.strand();
                self.find_output()?;
            }
            Command::Stop => {
                self.control.quiet();
                self.player = None;
                self.memory = None;
                self.queue = Queue::default();
                self.loaded.clear();
                self.opening = None;
                self.seek_to = None;
                self.stranded = None;
            }
        }
        Ok(())
    }

    /// Song time of the current song; one still being opened is where it will start, one whose output has not gone to
    /// the place asked yet (stuck, just opened) is at that place.
    fn position_ms(&self) -> u64 {
        let Some(song) = self.loaded.front() else { return self.seek_to.unwrap_or(0) };
        let asked = song.seek.lock().unwrap().as_ref().map(|(at, _)| at.as_millis() as u64);
        asked.unwrap_or_else(|| self.control.position_ms())
    }

    /// The output goes (its player and stream first: one stream at a time). What was playing keeps its place, paused or
    /// not; nothing playing (stopped, queue over): the next play opens an output.
    fn strand(&mut self) {
        if self.player.is_some() && self.queue.current().is_some() {
            self.stranded = Some(self.paused.load(Ordering::Relaxed));
            self.seek_to = Some(self.position_ms()).filter(|ms| *ms > 0);
            self.player = None;
            self.loaded.clear();
            self.opening = None;
            // Same song again: nothing counts as loaded in the new player.
            self.queue.jump(0);
        }
        self.device = None;
        self.held = None;
    }

    /// The song left without an output goes on in the one there is now. None: it waits, its place kept.
    fn find_output(&mut self) -> Result<()> {
        self.stranded.map_or(Ok(()), |paused| self.start(self.seek_to, paused))
    }

    /// An output that went still without a word (`Pulse`): opened again, the song where it was. One that never asks
    /// for more than its buffer either: said once, then tried less and less often. On Windows, one that said it stopped
    /// too, and only ever in the same device (`Output::again`): paused first (`held`) if that could be the speakers now.
    fn revive(&mut self, now: Instant) -> Result<()> {
        let (Some(pulse), Some(_), Some(output)) = (&mut self.pulse, &self.player, &self.device) else { return Ok(()) };
        let still = pulse.still(now);
        // A stuck one can still fill its buffer as it opens: well again once it took as much sound as it is waited for.
        let (channels, rate) = output.format();
        if pulse.asked() >= STILL.as_secs() * u64::from(rate.get()) * u64::from(channels.get()) {
            self.revived = 0;
        }
        let wait = if output.left() { LEFT } else { STILL };
        // Paused: nobody waits for it. Play finds it at once.
        if still < wait * 2u32.pow(self.revived.min(4)) || self.paused.load(Ordering::Relaxed) || self.queue.current().is_none() {
            return Ok(());
        }
        if self.held.is_none() && output.jack() {
            self.hold(now);
            return Ok(());
        }
        let next = output.stays().then(|| output.again());
        if matches!(next, Some(Ok(None))) {
            // Its device isn't there. The default's leaving is `unplug.rs`' to tell: only waited for.
            if !output.picked() {
                pulse.anew(now);
                return Ok(());
            }
            // One picked: a Bluetooth headset may be back in a moment, then nobody else tells.
            if self.held.is_none() {
                if still >= STILL {
                    self.hold(now);
                }
                return Ok(());
            }
        }
        eprintln!("audio output still for {} s: opened again", still.as_secs());
        self.revived += 1;
        match next {
            // The one picked is gone, and Play was pressed since: the default one, as after any headphones unplugged.
            None | Some(Ok(None)) => self.handle(Command::Reopen)?,
            Some(Ok(next)) => {
                self.strand();
                self.device = next;
                self.find_output()?;
            }
            // Held by another app.
            Some(Err(_)) => pulse.anew(now),
        }
        anyhow::ensure!(self.revived != 2, "The sound output doesn't answer");
        Ok(())
    }

    /// Paused here, the interface sees it in the status: only Play sends the song on.
    fn hold(&mut self, now: Instant) {
        eprintln!("audio output stopped: paused");
        self.held = Some(now);
        self.paused.store(true, Ordering::Relaxed);
    }

    /// The stream says its device is gone (`Output::lost`): what plays moves as for `Reopen`. No output to be had: said
    /// once, then looked for again while the song is not paused.
    fn follow_output(&mut self) {
        let lost = self.device.as_ref().is_some_and(Output::lost);
        if lost {
            self.strand();
        }
        if self.stranded == Some(false) && self.output_tried.is_none_or(|at| at.elapsed() >= OUTPUT_RETRY) {
            self.output_tried = Some(Instant::now());
            if let Err(e) = self.find_output()
                && lost
            {
                self.error = Some(format!("{e:#}"));
            }
        }
    }

    fn restart(&mut self) -> Result<()> {
        self.start(None, false)
    }

    /// Fresh rodio player at queue position, the song from `at` (None: from its music). Dropping old one stops it.
    fn start(&mut self, at: Option<u64>, paused: bool) -> Result<()> {
        self.player = None;
        self.loaded.clear();
        self.opening = None;
        self.asked = Some(Instant::now());
        self.seek_to = at;
        // No output to be had: it waits for one (`follow_output`).
        self.stranded = Some(paused);
        let output = match &mut self.device {
            Some(output) => output,
            none => none.insert(Output::open(self.device_name.as_deref())?),
        };
        self.stranded = None;
        let (channels, rate) = output.format();
        let (p, sounds) = rodio::Player::new();
        // One silent frame first: the mixer takes the queue's format from it, an empty queue would say one channel at 48 kHz.
        p.append(Zero::new_samples(channels, rate, channels.get() as usize));
        let pulse = Pulse::new(Instant::now());
        output.mixer().add(pulse.of(sounds));
        self.pulse = Some(pulse);
        p.set_volume(self.volume);
        // A new one: the old player's songs keep theirs.
        self.paused = Arc::new(AtomicBool::new(paused));
        self.player = Some(p);
        self.fill();
        Ok(())
    }

    /// Current song just reached the front of the sink: from where it was asked, else on its music (a seek past the
    /// silence measured before, if skipping is on).
    fn begin(&mut self) {
        let silence = self.queue.current().and_then(|path| self.trims.get(path)).map(|t| t.start_ms).filter(|ms| self.skip_silence && *ms > 0);
        if let Some(ms) = self.seek_to.take().or(silence) {
            let _ = self.seek(ms);
        }
    }

    /// Seeks what plays. The sound thread does it: it may wait for a server's bytes, or be gone with its device, so it is
    /// not waited for long. The order is this song's own: a later seek takes its place, no other song ever gets it.
    fn seek(&self, ms: u64) -> Result<()> {
        // A radio station has no other place: its decoder would read on until the time asked, in silence.
        let (Some(song), false) = (self.loaded.front(), self.queue.current().is_some_and(|path| http::is_radio(path))) else { return Ok(()) };
        let (tx, rx) = mpsc::channel();
        *song.seek.lock().unwrap() = Some((Duration::from_millis(ms), tx));
        Ok(rx.recv_timeout(SEEK_WAIT).unwrap_or(Ok(()))?)
    }

    /// Append what queue wants loaded, in order. A server song is opened aside and lands in a later round: this thread
    /// never waits for a server.
    fn fill(&mut self) {
        while self.player.is_some()
            && let Some(path) = self.queue.wanted().cloned()
        {
            let opened = match (&self.opening, &self.memory) {
                (Some(answer), _) => match answer.try_recv() {
                    Err(TryRecvError::Empty) => return,
                    // Its thread is gone without a word.
                    Err(TryRecvError::Disconnected) => Err(anyhow::anyhow!("Your music server failed")),
                    Ok(opened) => opened,
                },
                (None, Some((label, bytes))) if *label == path => contained(|| Ok(Opened { source: Box::new(open_bytes(bytes.clone())?), failed: Failed::default(), stream: None })),
                _ if http::is_remote(&path) => {
                    // Too many still waiting for a server: a later round, once one has given up or no skip came.
                    if Arc::strong_count(&self.openings) <= OPENINGS || self.asked.is_some_and(|at| at.elapsed() >= OPENING_WAIT) {
                        self.opening = Some(open_aside(self.remote.clone(), path, self.openings.clone()));
                    }
                    return;
                }
                _ => contained(|| Ok(Opened { source: Box::new(open_file(&path)?), failed: Failed::default(), stream: None })),
            };
            self.opening = None;
            match opened {
                Ok(song) => self.land(&path, song),
                // The one after waits for the next round: commands are obeyed between two bad files.
                Err(e) => return self.refuse(&path, &e),
            }
        }
    }

    /// The song the queue wanted is open: into the sink.
    fn land(&mut self, path: &Path, Opened { source, failed, stream }: Opened) {
        let (Some(p), Some(output)) = (&self.player, &self.device) else { return };
        let first = self.loaded.is_empty();
        if first {
            self.control.set_position_ms(0);
        }
        let duration_ms = source.total_duration().map(|d| d.as_millis() as u64);
        let stop = Arc::new(AtomicBool::new(false));
        let loudness = Arc::new(Mutex::new(self.loudness.get(path).copied()));
        let usual = if http::is_remote(path) { self.usual_server } else { self.usual_file };
        let seek = SeekOrder::default();
        let (flag, paused, order) = (stop.clone(), self.paused.clone(), seek.clone());
        let decoder = live::Guarded::new(source, failed.clone(), unplayable(path, DAMAGED));
        // Through the live chain. Checked from first sample on: a source dropped before it starts never plays.
        let song = live::Live::new(decoder, self.control.clone()).normalised(loudness.clone()).usually(usual).pausable(false).stoppable().periodic_access(Duration::from_millis(5), move |s| {
            if flag.load(Ordering::Relaxed) {
                s.stop()
            }
            s.inner_mut().set_paused(paused.load(Ordering::Relaxed));
            // Taken out first: the lock is not held while a server is waited for.
            let asked = order.lock().unwrap().take();
            if let Some((at, answer)) = asked {
                let _ = answer.send(s.inner_mut().try_seek(at));
            }
        });
        p.append(live::Fitted::new(song, output.format()));
        self.loaded.push_back(Loaded { duration_ms, stop, loudness, seek, failed, _stream: stream });
        self.queue.added();
        if first {
            self.begin();
        }
    }

    /// The song the queue wanted can't be opened: said once, out of the queue.
    fn refuse(&mut self, path: &Path, e: &anyhow::Error) {
        let remote = http::is_remote(path);
        self.queue.drop_wanted();
        let idle = self.loaded.is_empty();
        if idle {
            self.seek_to = None;
        }
        // Server off or refusing: the songs after would each fail the same way (a connect timeout each, the queue run
        // through). The run ends here; the interface stops on it, and Play tries again. A local file right after still plays.
        if remote && e.downcast_ref::<std::io::Error>().is_some_and(http::unreachable) {
            let local_next = idle && self.queue.wanted().is_some_and(|next| !http::is_remote(next));
            self.queue.end_after(usize::from(local_next));
        }
        // A server's words alone (no key in front): `shared/errors.ts` knows them.
        let why = if remote { format!("{e:#}") } else { unplayable(path, &format!("{e:#}")) };
        self.refused.push(Refused { path: path.to_path_buf(), why });
    }

    /// How long until the engine has something to look at by itself.
    fn round(&self) -> Option<Duration> {
        let idle = self.player.is_none() && self.stranded.is_none();
        (!idle).then(|| Duration::from_millis(if self.opening.is_some() { 10 } else { 100 }))
    }

    fn tick(&mut self) {
        self.follow_output();
        if let Err(e) = self.revive(Instant::now()) {
            self.error = Some(format!("{e:#}"));
        }
        let Some(p) = &self.player else { return };
        // Counted first: a song that ends meanwhile has said why by the time it is asked.
        let left = p.len();
        // Only of a song that is over: a server's bytes are read well ahead, what came before a cut still plays, and a seek
        // may bring the rest.
        let over = self.loaded.len().saturating_sub(left);
        for (path, song) in self.queue.loaded().iter().zip(&self.loaded).take(over) {
            if let Some(why) = song.failed.lock().unwrap().take() {
                self.refused.push(Refused { path: path.clone(), why });
            }
        }
        let done = self.queue.sync(left);
        self.loaded.drain(..done);
        // Gapless hand-over to the next file: it starts on its music too.
        if done > 0 && !self.loaded.is_empty() {
            self.begin();
        }
        self.fill();
    }

    fn status(&self) -> Status {
        let path = self.queue.current().filter(|_| self.player.is_some() || self.stranded.is_some()).cloned();
        Status {
            run: self.run,
            // Song time from the live chain: rodio counts samples played, wrong once the speed changes.
            position_ms: self.position_ms(),
            duration_ms: self.loaded.front().and_then(|song| song.duration_ms),
            paused: self.stranded.unwrap_or_else(|| self.player.is_none() || self.paused.load(Ordering::Relaxed)),
            upcoming: if path.is_some() { self.queue.upcoming().iter().take(50).cloned().collect() } else { Vec::new() },
            ended: self.player.is_some() && path.is_none(),
            trim_end_ms: path.as_ref().filter(|_| self.skip_silence).and_then(|p| self.trims.get(p)).and_then(|t| t.end_ms),
            path,
            error: None,
            refused: Vec::new(),
        }
    }
}

/// Opens a server song on a thread of its own: the server may take long to answer. Once the receiver is dropped, a late
/// answer reaches nobody and its stream closes.
fn open_aside(remote: Option<http::Remote>, path: PathBuf, counted: Arc<()>) -> Receiver<Result<Opened>> {
    let (tx, rx) = mpsc::channel();
    // No thread to be had: the sender is dropped, the song fails.
    let _ = std::thread::Builder::new().name("song-open".into()).spawn(move || {
        let _ = tx.send(open_remote(remote, &path));
        drop(counted);
    });
    rx
}

/// A server song's decoder: its bytes over HTTP, length and type from the first answer. A format the engine can't
/// read (Opus, WMA…): asked again as the server's MP3.
fn open_remote(remote: Option<http::Remote>, path: &Path) -> Result<Opened> {
    let Some(http::Remote(fetch)) = remote else { return Err(std::io::Error::new(std::io::ErrorKind::PermissionDenied, "Your music server isn't signed in").into()) };
    let key = path.to_str().and_then(|p| p.strip_prefix(http::PREFIX)).unwrap_or_default();
    // A radio station: endless, so no length and no seeking, and no second try as the server's MP3.
    if key.starts_with(http::RADIO) {
        let failed = Failed::default();
        let (stream, info) = http::Stream::open_live(fetch, key, failed.clone())?;
        let closer = stream.closer();
        let mut b = Decoder::builder().with_data(stream);
        if let Some(mime) = &info.mime {
            b = b.with_mime_type(mime);
        }
        let decoder = contained(|| Ok(b.build()?)).map_err(|e| said(&failed).unwrap_or_else(|| anyhow::anyhow!("This radio station sends a format Legato can't play ({e})")))?;
        return Ok(Opened { source: Box::new(decoder), failed, stream: Some(closer) });
    }
    let open = |transcode: bool| -> Result<Opened> {
        // Its own for each try: what the one given up says later reaches nobody.
        let failed = Failed::default();
        let (stream, info) = http::Stream::open(fetch.clone(), key, transcode, failed.clone())?;
        let closer = stream.closer();
        let mut b = Decoder::builder().with_data(stream).with_seekable(true);
        if let Some(len) = info.len {
            b = b.with_byte_len(len);
        }
        if let Some(mime) = &info.mime {
            b = b.with_mime_type(mime);
        }
        let decoder = contained(|| Ok(b.build()?)).map_err(|e| said(&failed).unwrap_or_else(|| anyhow::anyhow!("Your music server sent a format Legato can't play ({e})")))?;
        Ok(Opened { source: Box::new(decoder), failed, stream: Some(closer) })
    };
    match open(false) {
        Err(e) if e.to_string().contains("format Legato can't play") => open(true),
        opened => opened,
    }
}

/// What a decoder that panics on a broken file is worth.
const DAMAGED: &str = "the file is damaged";

/// Runs a decoder: a panic (a file broken in a way it doesn't expect) is that file's error, not the end of the thread
/// that plays. The panic hook has logged it by then.
pub(crate) fn contained<T>(decode: impl FnOnce() -> Result<T>) -> Result<T> {
    catch_unwind(AssertUnwindSafe(decode)).unwrap_or_else(|_| Err(anyhow::anyhow!(DAMAGED)))
}

/// Why a song can't play, in the words `shared/errors.ts` knows for a server's; a local file is named.
fn unplayable(path: &Path, why: &str) -> String {
    if http::is_remote(path) { format!("Your music server sent a format Legato can't play ({why})") } else { format!("{}: {why}", path.display()) }
}

/// Why the stream failed while the decoder read its start (cut, stalled): its words say more than the decoder's.
fn said(failed: &Failed) -> Option<anyhow::Error> {
    failed.lock().unwrap().take().map(anyhow::Error::msg)
}

/// The sample rates music comes in, with room on both sides (a telephone's 8 kHz, a studio's 384 kHz).
const RATES: std::ops::RangeInclusive<u32> = 4_000..=768_000;
/// The longest a measure listens, hours: past any audiobook.
const LONGEST_H: u64 = 100;

/// A decoder's channel count and sample rate, when a song can have them: what the measures size their windows by.
fn format_of<R: Read + Seek>(src: &Decoder<R>) -> Result<(usize, u32)> {
    let (channels, rate) = (src.channels().get() as usize, src.sample_rate().get());
    anyhow::ensure!(RATES.contains(&rate), "not a song's sample rate ({rate} Hz)");
    Ok((channels, rate))
}

/// The most samples a measure takes: `LONGEST_H` as they are, less of a file past CD quality (as many to decode).
fn most_samples(channels: usize, rate: u32) -> usize {
    usize::try_from(LONGEST_H * 3_600 * u64::from(rate.min(48_000)) * channels.min(2) as u64).unwrap_or(usize::MAX)
}

/// `read` given `samples` up to `most`; an error when there were more.
fn whole<T, S: Iterator<Item = f32>>(samples: &mut S, most: usize, read: impl FnOnce(std::iter::Take<&mut S>) -> T) -> Result<T> {
    let found = read(samples.by_ref().take(most));
    anyhow::ensure!(samples.next().is_none(), "too long to measure");
    Ok(found)
}

/// A whole song measured: `read` is given every sample, the channel count and the sample rate.
pub(crate) fn measure_whole<T, R: Read + Seek>(mut src: Decoder<R>, read: impl FnOnce(std::iter::Take<&mut Decoder<R>>, usize, u32) -> T) -> Result<T> {
    let (channels, rate) = format_of(&src)?;
    whole(&mut src, most_samples(channels, rate), |samples| read(samples, channels, rate))
}

/// A local file's decoder.
pub(crate) fn open_file(path: &Path) -> Result<Decoder<std::io::BufReader<File>>> {
    Ok(Decoder::try_from(lengths::checked(File::open(path)?)?)?)
}

/// The decoder of a song held in memory.
pub(crate) fn open_bytes(bytes: Arc<[u8]>) -> Result<Decoder<Cursor<Arc<[u8]>>>> {
    Ok(Decoder::try_from(lengths::checked(Cursor::new(bytes))?)?)
}

/// A local file decoded from its start, with its channel count and sample rate: what the scans of its first part read.
pub(crate) fn decode_file(path: &std::path::Path) -> Result<(Decoder<std::io::BufReader<File>>, usize, u32)> {
    let src = open_file(path)?;
    let (channels, rate) = format_of(&src)?;
    Ok((src, channels, rate))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::AtomicU32;
    use output::Null;

    /// 8 kHz mono 16-bit WAV: `lead` s of silence, `music` s of a tone, `tail` s of silence.
    fn wav(name: &str, lead: u32, music: u32, tail: u32) -> PathBuf {
        let rate = 8_000u32;
        let samples: Vec<i16> = (0..(lead + music + tail) * rate).map(|i| if i < lead * rate || i >= (lead + music) * rate { 0 } else { ((i as f32 * 0.3).sin() * 16_000.0) as i16 }).collect();
        let mut b = Vec::new();
        b.extend(b"RIFF");
        b.extend((36 + samples.len() as u32 * 2).to_le_bytes());
        b.extend(b"WAVEfmt ");
        b.extend(16u32.to_le_bytes());
        b.extend([1, 0, 1, 0]);
        b.extend(rate.to_le_bytes());
        b.extend((rate * 2).to_le_bytes());
        b.extend([2, 0, 16, 0]);
        b.extend(b"data");
        b.extend((samples.len() as u32 * 2).to_le_bytes());
        samples.iter().for_each(|s| b.extend(s.to_le_bytes()));
        let path = std::env::temp_dir().join(format!("legato-silence-{}-{name}.wav", std::process::id()));
        std::fs::write(&path, b).unwrap();
        path
    }

    /// The WAV at `path` says it is `rate` samples a second.
    fn with_rate(path: &Path, rate: u32) {
        let mut bytes = std::fs::read(path).unwrap();
        bytes[24..28].copy_from_slice(&rate.to_le_bytes());
        std::fs::write(path, bytes).unwrap();
    }

    /// Songs of half a second reached by themselves, each in another format: rate, channels. The left side sounds 440 Hz, the
    /// right one 880 (one channel: 440 on both).
    const FORMATS: [(u32, u16); 9] = [(44_100, 2), (48_000, 2), (44_100, 1), (96_000, 2), (44_100, 2), (8_000, 1), (22_050, 2), (48_000, 1), (48_000, 2)];

    fn tones(name: &str) -> Vec<PathBuf> {
        let tone = |(i, (rate, channels)): (usize, (u32, u16))| {
            let samples: Vec<u8> = (0..rate / 2).flat_map(|frame| (1..=channels).map(move |side| (((frame as f32 * 440.0 * side as f32 / rate as f32 * std::f32::consts::TAU).sin() * 8_000.0) as i16).to_le_bytes())).flatten().collect();
            let head = [&b"RIFF"[..], &(36 + samples.len() as u32).to_le_bytes(), b"WAVEfmt ", &16u32.to_le_bytes(), &1u16.to_le_bytes(), &channels.to_le_bytes(), &rate.to_le_bytes()].concat();
            let rest = [&(rate * 2 * channels as u32).to_le_bytes()[..], &(2 * channels).to_le_bytes(), &16u16.to_le_bytes(), b"data", &(samples.len() as u32).to_le_bytes(), &samples].concat();
            let path = std::env::temp_dir().join(format!("legato-tones-{}-{name}-{i}.wav", std::process::id()));
            std::fs::write(&path, [head, rest].concat()).unwrap();
            path
        };
        FORMATS.into_iter().enumerate().map(tone).collect()
    }

    /// What `side` of the output sounds in `heard` (whole frames), Hz: its rises through zero.
    fn pitch(heard: &[f32], side: usize, channels: usize, rate: u32) -> f32 {
        let level: Vec<f32> = heard.iter().skip(side).step_by(channels).copied().collect();
        level.windows(2).filter(|pair| pair[0] <= 0.0 && pair[1] > 0.0).count() as f32 * rate as f32 / level.len() as f32
    }

    #[test]
    fn songs_of_other_rates_and_channels_follow_each_other_at_their_own_pitch_and_length() {
        use music_dsp::Live as Settings;
        let paths = tones("formats");
        let shaped = Effects { bass: 6.0, eq: [3.0; 10], compress: 0.5, ..Effects::default() };
        let fast = Effects { speed: 1.25, ..Effects::default() };
        let plain = (false, Effects::default(), 1.0);
        // Every output with no stage on, then every stage.
        let cases = [
            (2u16, 44_100u32, plain),
            (2, 48_000, plain),
            (1, 48_000, plain),
            (6, 48_000, plain),
            (8, 96_000, plain),
            (2, 48_000, (true, shaped, 1.0)),
            (2, 44_100, (false, fast, 1.25)),
            (2, 48_000, (true, fast, 1.25)),
        ];
        for (channels, rate, (adaptive, effects, speed)) in cases {
            let case = format!("{channels} channels at {rate} Hz, normalised {adaptive}, speed {speed}");
            let mut e = Engine { volume: 1.0, ..Default::default() };
            let (output, mut sound) = Null::by_hand(channels.try_into().unwrap(), rate.try_into().unwrap());
            e.device = Some(Output::Null(output));
            e.control.set(Settings { adaptive, ..Settings::default() });
            e.control.set_effects(effects);
            let _bands = e.control.tap().listen();
            e.handle(Command::Play { paths: paths.clone(), run: 0 }).unwrap();
            let channels = channels as usize;
            let mut heard = Vec::new();
            while !e.status().ended {
                assert!(heard.len() < rate as usize * channels * 30, "{case}: never ends");
                // 20 ms, as a device asks for them.
                heard.extend((0..rate as usize / 50 * channels).map(|_| sound.next().unwrap_or(0.0)));
                e.tick();
            }
            let song = rate as f32 / 2.0 / speed;
            let last = heard.iter().rposition(|x| x.abs() > 1e-4).unwrap() as f32 / channels as f32;
            assert!((last / song - FORMATS.len() as f32).abs() < 0.12, "{case}: {} songs long", last / song);
            for (i, format) in FORMATS.iter().enumerate() {
                let at = |part: f32| ((i as f32 + part) * song) as usize * channels;
                let middle = &heard[at(0.25)..at(0.75)];
                for side in 0..channels.min(2) {
                    let want = if side == 1 && format.1 == 2 { 880.0 } else { 440.0 } * speed;
                    let got = pitch(middle, side, channels, rate);
                    assert!((got / want - 1.0).abs() < 0.02, "{case}: song {i} {format:?}, side {side}: {got} Hz for {want}");
                }
                // A stereo song has nothing for the other speakers.
                assert!((2..channels).all(|side| middle.iter().skip(side).step_by(channels).all(|x| *x == 0.0)), "{case}: song {i}, out of its place");
            }
        }
        paths.iter().for_each(|path| drop(std::fs::remove_file(path)));
    }

    /// Why songs couldn't play, since last asked.
    fn whys(e: &mut Engine) -> Vec<String> {
        std::mem::take(&mut e.refused).into_iter().map(|song| song.why).collect()
    }

    /// The rate only the stuck output has: which one the engine holds.
    const STUCK_RATE: u32 = 48_000;

    fn on_the_stuck_one(e: &Engine) -> bool {
        e.device.as_ref().is_some_and(|output| output.format().1.get() == STUCK_RATE)
    }

    /// An engine playing `path` into an output that takes `asked` samples, then nothing more, without an error.
    fn stuck(path: &Path, asked: usize) -> Engine {
        let mut e = Engine { volume: 1.0, ..Default::default() };
        let (output, mut sound) = Null::by_hand(2.try_into().unwrap(), STUCK_RATE.try_into().unwrap());
        e.device = Some(Output::Null(output));
        e.handle(Command::Play { paths: vec![path.to_path_buf()], run: 0 }).unwrap();
        assert_eq!(sound.by_ref().take(asked).count(), asked);
        // Held on to: the stream is alive.
        std::mem::forget(sound);
        e
    }

    /// The engine's rounds over `seconds` from `from`, ten a second, none of them waited for.
    fn rounds(e: &mut Engine, from: Instant, seconds: u32) -> Vec<String> {
        (0..seconds * 10).filter_map(|round| e.revive(from + Duration::from_millis(100) * round).err()).map(|e| e.to_string()).collect()
    }

    #[test]
    fn an_output_that_goes_still_without_an_error_is_opened_again_where_the_song_was() {
        let path = wav("still", 0, 8, 0);
        let now = Instant::now();
        let mut e = stuck(&path, STUCK_RATE as usize * 2 * 2);
        assert!(rounds(&mut e, now, 4).is_empty());
        assert!(on_the_stuck_one(&e), "too early");
        assert!(rounds(&mut e, now + Duration::from_secs(4), 2).is_empty());
        assert!(!on_the_stuck_one(&e));
        std::thread::sleep(Duration::from_millis(300));
        e.tick();
        let on = e.status();
        assert!(!on.paused && (1_900..3_500).contains(&on.position_ms), "{on:?}");
        assert!(e.pulse.as_ref().unwrap().asked() > 0, "the new output plays");

        // Paused, it stays as it is; Play opens another.
        let mut e = stuck(&path, 1_000);
        e.handle(Command::Toggle).unwrap();
        rounds(&mut e, now, 30);
        assert!(on_the_stuck_one(&e));
        e.handle(Command::Toggle).unwrap();
        rounds(&mut e, now + Duration::from_secs(30), 1);
        assert!(!on_the_stuck_one(&e));

        // The second in a row: said, once.
        let mut e = stuck(&path, 0);
        e.revived = 1;
        assert_eq!(rounds(&mut e, now, 12), ["The sound output doesn't answer"]);
        let _ = std::fs::remove_file(path);
    }

    /// Windows: the stream said it stopped, and `again` is what opening its device again gives.
    fn stopped(path: &Path, again: fn() -> Result<Option<Output>>) -> Engine {
        let mut e = stuck(path, STUCK_RATE as usize * 2 * 6);
        set_again(&mut e, again);
        e
    }

    fn set_again(e: &mut Engine, again: fn() -> Result<Option<Output>>) {
        let Some(Output::Null(null)) = &mut e.device else { panic!("the silent output") };
        null.again = Some(again);
    }

    #[test]
    fn an_output_that_stopped_goes_on_in_the_same_device_where_the_song_was() {
        let path = wav("same-device", 0, 12, 0);
        let now = Instant::now();
        let mut e = stopped(&path, || Ok(Some(Output::Null(Null::open()))));
        assert!(rounds(&mut e, now, 1).is_empty());
        assert!(on_the_stuck_one(&e), "headphones may be leaving");
        assert!(rounds(&mut e, now + Duration::from_secs(1), 1).is_empty());
        assert!(!on_the_stuck_one(&e));
        std::thread::sleep(Duration::from_millis(300));
        e.tick();
        let on = e.status();
        assert!(!on.paused && (5_900..7_500).contains(&on.position_ms), "{on:?}");

        // Paused, it stays paused; Play goes on.
        let mut e = stopped(&path, || Ok(Some(Output::Null(Null::open()))));
        e.handle(Command::Toggle).unwrap();
        rounds(&mut e, now, 30);
        assert!(on_the_stuck_one(&e) && e.status().paused);
        e.handle(Command::Toggle).unwrap();
        rounds(&mut e, now + Duration::from_secs(30), 1);
        assert!(!on_the_stuck_one(&e) && !e.status().paused);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn headphones_that_left_keep_their_song_until_they_are_back() {
        let path = wav("left", 0, 12, 0);
        let now = Instant::now();
        let mut e = stopped(&path, || Ok(None));
        assert!(rounds(&mut e, now, 60).is_empty(), "nothing said");
        assert!(on_the_stuck_one(&e), "never another output");
        set_again(&mut e, || Ok(Some(Output::Null(Null::open()))));
        assert!(rounds(&mut e, now + Duration::from_secs(60), 2).is_empty());
        assert!(!on_the_stuck_one(&e), "back: at once");
        let _ = std::fs::remove_file(path);
    }

    fn null(e: &mut Engine) -> &mut Null {
        let Some(Output::Null(null)) = &mut e.device else { panic!("the silent output") };
        null
    }

    #[test]
    fn a_jack_that_may_be_the_speakers_too_plays_again_only_once_asked() {
        let path = wav("one-output", 0, 12, 0);
        let now = Instant::now();
        let mut e = stopped(&path, || Ok(Some(Output::Null(Null::open()))));
        null(&mut e).jack = true;
        assert!(rounds(&mut e, now, 60).is_empty());
        assert!(on_the_stuck_one(&e) && e.status().paused, "the headphones may be off");
        // The pause for headphones unplugged, sent before the interface saw this one.
        e.held = Some(Instant::now());
        e.handle(Command::Toggle).unwrap();
        assert!(e.status().paused);
        e.held = now.checked_sub(LEFT);
        e.handle(Command::Toggle).unwrap();
        assert!(rounds(&mut e, now + Duration::from_secs(60), 1).is_empty());
        assert!(!on_the_stuck_one(&e) && !e.status().paused && e.held.is_none(), "Play: the next stop pauses again");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn headphones_picked_here_that_left_pause_after_a_moment_and_play_finds_another_output() {
        let path = wav("picked", 0, 12, 0);
        let now = Instant::now();
        let mut e = stopped(&path, || Ok(None));
        null(&mut e).picked = true;
        rounds(&mut e, now, 5);
        assert!(!e.status().paused, "a headset may come back");
        rounds(&mut e, now + Duration::from_secs(5), 60);
        assert!(on_the_stuck_one(&e) && e.status().paused, "nothing but Play may move it");
        e.held = now.checked_sub(LEFT);
        e.handle(Command::Toggle).unwrap();
        rounds(&mut e, now + Duration::from_secs(65), 1);
        assert!(!on_the_stuck_one(&e) && !e.status().paused);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn an_output_another_app_holds_is_said_once_and_tried_less_and_less_often() {
        static TRIED: std::sync::atomic::AtomicU32 = std::sync::atomic::AtomicU32::new(0);
        let path = wav("held", 0, 12, 0);
        let now = Instant::now();
        let mut e = stopped(&path, || {
            TRIED.fetch_add(1, Ordering::Relaxed);
            anyhow::bail!("busy")
        });
        assert_eq!(rounds(&mut e, now, 64), ["The sound output doesn't answer"]);
        // After 1, 2, 4, 8 s, then every 16.
        assert_eq!(TRIED.load(Ordering::Relaxed), 7);
        assert!(on_the_stuck_one(&e) && !e.status().paused && e.status().path.as_ref() == Some(&path));
        set_again(&mut e, || Ok(Some(Output::Null(Null::open()))));
        assert!(rounds(&mut e, now + Duration::from_secs(64), 16).is_empty());
        assert!(!on_the_stuck_one(&e), "freed");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn an_output_that_fills_its_buffer_then_goes_still_again_is_no_better() {
        let path = wav("buffer", 0, 8, 0);
        let now = Instant::now();
        let mut e = stuck(&path, STUCK_RATE as usize / 5 * 2);
        e.revived = 1;
        assert!(rounds(&mut e, now, 9).is_empty());
        assert!(on_the_stuck_one(&e), "tried less often");
        assert_eq!(rounds(&mut e, now + Duration::from_secs(9), 3), ["The sound output doesn't answer"]);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_place_the_output_has_not_gone_to_yet_is_the_song_s() {
        let path = wav("place", 0, 8, 0);
        let mut e = stuck(&path, 1_000);
        e.handle(Command::Seek { ms: 3_000 }).unwrap();
        assert_eq!(e.status().position_ms, 3_000);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_file_with_a_sample_rate_no_song_has_is_not_measured() {
        let path = wav("rates", 0, 1, 0);
        assert!(level::analyse(&path).is_ok());
        for rate in [1, 3_999, 768_001, 4_000_000_000] {
            with_rate(&path, rate);
            assert!(level::analyse(&path).is_err(), "{rate}");
            assert!(level::loudness_of(std::fs::read(&path).unwrap().into()).is_err(), "{rate}");
            assert!(silence::measure(&path).is_err() && silence::leading(&path).is_err(), "{rate}");
            assert!(tempo::detect(&path).is_err() && key::detect(&path).is_err(), "{rate}");
        }
        for rate in [8_000, 44_100, 384_000] {
            with_rate(&path, rate);
            assert!(level::analyse(&path).is_ok(), "{rate}");
        }
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_measure_ends_after_so_many_samples() {
        let read = |length: usize| {
            let mut taken = 0;
            let found = whole(&mut (0..length).map(|_| 0.0), 1_000, |samples| taken = samples.count());
            (taken, found.is_ok())
        };
        assert_eq!((read(1_000), read(1_001), read(usize::MAX)), ((1_000, true), (1_000, false), (1_000, false)));
        // A hundred hours of a mono audiobook, or of a CD; no more samples than those of a finer one.
        assert_eq!(most_samples(1, 22_050), 100 * 3_600 * 22_050);
        assert_eq!(most_samples(2, 48_000), 100 * 3_600 * 96_000);
        assert_eq!(most_samples(8, 768_000), most_samples(2, 48_000));
    }

    /// An engine on the silent output: plays for `wait` ms of wall time, then says where it is.
    fn played(path: &std::path::Path, skip: bool, wait: u64) -> Status {
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.device = Some(Output::Null(Null::open()));
        e.handle(Command::SkipSilence { on: skip }).unwrap();
        e.handle(Command::Trims { list: vec![(path.to_path_buf(), silence::measure(path).unwrap())] }).unwrap();
        e.handle(Command::Play { paths: vec![path.to_path_buf()], run: 0 }).unwrap();
        std::thread::sleep(Duration::from_millis(wait));
        e.tick();
        e.status()
    }

    /// Rounds of the engine thread until a status.
    fn reach(e: &mut Engine, what: impl Fn(&Status) -> bool) -> Status {
        let start = Instant::now();
        loop {
            e.tick();
            let status = e.status();
            if what(&status) {
                return status;
            }
            assert!(start.elapsed() < Duration::from_secs(20), "still {status:?}");
            std::thread::sleep(Duration::from_millis(20));
        }
    }

    /// Rounds of the engine thread until all the queue wants is in the sink (server songs open aside).
    fn settle(e: &mut Engine) {
        let start = Instant::now();
        while e.queue.wanted().is_some() {
            assert!(start.elapsed() < Duration::from_secs(5), "still opening");
            std::thread::sleep(Duration::from_millis(5));
            e.tick();
        }
    }

    #[test]
    fn a_file_with_5_s_of_silence_starts_on_the_music() {
        let path = wav("lead", 5, 3, 0);
        let on = played(&path, true, 400);
        assert!(on.position_ms >= 4_900 && on.position_ms < 6_000, "{}", on.position_ms);
        // Off (the default): from the first second, silence and all.
        let off = played(&path, false, 400);
        assert!(off.position_ms < 1_500, "{}", off.position_ms);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_scan_that_arrives_late_still_skips_the_silence() {
        let path = wav("late", 5, 3, 0);
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.device = Some(Output::Null(Null::open()));
        e.handle(Command::SkipSilence { on: true }).unwrap();
        e.handle(Command::Play { paths: vec![path.clone()], run: 0 }).unwrap();
        e.handle(Command::Trims { list: vec![(path.clone(), silence::measure(&path).unwrap())] }).unwrap();
        std::thread::sleep(Duration::from_millis(400));
        e.tick();
        let on = e.status().position_ms;
        assert!((4_900..6_000).contains(&on), "{on}");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_file_with_music_from_the_start_is_not_cut() {
        let path = wav("none", 0, 3, 0);
        let on = played(&path, true, 300);
        assert!(on.position_ms < 1_000 && on.trim_end_ms.is_none(), "{on:?}");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_new_default_output_takes_the_song_where_it_was_paused_or_not() {
        let path = wav("reopen", 0, 8, 0);
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.device = Some(Output::Null(Null::open()));
        e.handle(Command::Play { paths: vec![path.clone()], run: 0 }).unwrap();
        e.handle(Command::Seek { ms: 3_000 }).unwrap();
        e.handle(Command::Toggle).unwrap();
        let before = e.status().position_ms;
        e.handle(Command::Reopen).unwrap();
        std::thread::sleep(Duration::from_millis(100));
        e.tick();
        let st = e.status();
        assert!(st.paused && st.path.as_ref() == Some(&path), "{st:?}");
        // The pause lands within a block of samples.
        assert!(before >= 3_000 && (before..before + 100).contains(&st.position_ms), "{before} {}", st.position_ms);
        // Playing: plays on from there.
        e.handle(Command::Toggle).unwrap();
        e.handle(Command::Reopen).unwrap();
        std::thread::sleep(Duration::from_millis(200));
        e.tick();
        let st = e.status();
        assert!(!st.paused && (3_000..4_000).contains(&st.position_ms), "{st:?}");
        // Stopped: nothing to move, the next play opens the new default.
        e.handle(Command::Stop).unwrap();
        e.handle(Command::Reopen).unwrap();
        assert!(e.device.is_none() && e.player.is_none());
        assert_eq!(e.round(), None, "asleep until a command");
        // A device picked while stopped is remembered for the next play; None goes back to the default.
        e.handle(Command::SetDevice { name: Some("Speakers".into()) }).unwrap();
        assert_eq!(e.device_name.as_deref(), Some("Speakers"));
        e.handle(Command::SetDevice { name: None }).unwrap();
        assert!(e.device_name.is_none());
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn songs_queued_take_their_loudness_as_it_is_learned() {
        let (a, b) = (wav("loud-a", 0, 8, 0), wav("loud-b", 0, 2, 0));
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.device = Some(Output::Null(Null::open()));
        let known = |lufs| Known { lufs, peak: None };
        e.handle(Command::Loudness { list: vec![(a.clone(), known(-8.0))] }).unwrap();
        e.handle(Command::Play { paths: vec![a.clone(), b.clone()], run: 0 }).unwrap();
        let now = |e: &Engine, i: usize| *e.loaded[i].loudness.lock().unwrap();
        assert_eq!((now(&e, 0), now(&e, 1)), (Some(known(-8.0)), None));
        // The next one, already in the sink: before it starts.
        e.handle(Command::Loudness { list: vec![(b.clone(), known(-20.0))] }).unwrap();
        assert_eq!((now(&e, 0), now(&e, 1)), (Some(known(-8.0)), Some(known(-20.0))));
        // The list grew past what is kept: the songs in the sink keep theirs.
        let others = |from: usize| (from..from + 501).map(|i| (PathBuf::from(format!("other-{i}")), known(-10.0))).collect();
        e.handle(Command::Loudness { list: others(0) }).unwrap();
        e.handle(Command::Loudness { list: others(1_000) }).unwrap();
        assert_eq!((now(&e, 0), now(&e, 1)), (Some(known(-8.0)), Some(known(-20.0))));
        e.handle(Command::Stop).unwrap();
        let _ = (std::fs::remove_file(a), std::fs::remove_file(b));
    }

    #[test]
    fn a_server_song_plays_seeks_and_hands_over_to_the_next_without_a_gap() {
        let file = wav("http", 0, 6, 0);
        let srv = http::tests::serve(std::fs::read(&file).unwrap(), true, None);
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.device = Some(Output::Null(Null::open()));
        // Not signed in yet: a clear error, nothing plays.
        let (a, b) = (PathBuf::from("server:s1:a"), PathBuf::from("server:s1:b"));
        e.handle(Command::Play { paths: vec![a.clone()], run: 0 }).unwrap();
        settle(&mut e);
        assert_eq!(whys(&mut e), ["Your music server isn't signed in"]);
        e.handle(Command::Remote { fetch: http::Remote(Arc::new(http::tests::Plain(srv.port))) }).unwrap();
        e.handle(Command::Play { paths: vec![a.clone(), b.clone()], run: 0 }).unwrap();
        settle(&mut e);
        assert!(e.error.is_none() && e.refused.is_empty(), "{:?} {:?}", e.error, e.refused);
        assert_eq!(e.status().duration_ms, Some(6_000));
        e.handle(Command::Seek { ms: 4_000 }).unwrap();
        std::thread::sleep(Duration::from_millis(300));
        e.tick();
        let st = e.status();
        assert!(st.path.as_ref() == Some(&a) && (4_000..5_000).contains(&st.position_ms), "{st:?}");
        // The next server song was loaded behind it: on at the end, same player (gapless).
        reach(&mut e, |s| s.path.as_ref() == Some(&b));
        assert!(srv.requests.load(std::sync::atomic::Ordering::SeqCst) >= 2);
        e.handle(Command::Stop).unwrap();
        let _ = std::fs::remove_file(file);
    }

    #[test]
    fn a_server_that_doesnt_answer_ends_the_run_at_once() {
        // Off: every request fails as `servers.rs` words it. Counted.
        struct Off(std::sync::atomic::AtomicUsize);
        impl http::Fetch for Off {
            fn get(&self, _: &str, _: u64, _: bool) -> std::io::Result<http::Reply> {
                self.0.fetch_add(1, Ordering::SeqCst);
                Err(std::io::Error::new(std::io::ErrorKind::NotConnected, "Your music server doesn't answer: check that it's on and its address is right"))
            }
        }
        let off = Arc::new(Off(Default::default()));
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.device = Some(Output::Null(Null::open()));
        e.handle(Command::Remote { fetch: http::Remote(off.clone()) }).unwrap();
        let paths: Vec<PathBuf> = (0..50).map(|i| PathBuf::from(format!("server:s1:{i}"))).collect();
        e.handle(Command::Play { paths, run: 0 }).unwrap();
        settle(&mut e);
        assert!(whys(&mut e).concat().starts_with("Your music server doesn't answer"));
        for _ in 0..5 {
            e.tick();
        }
        // One request, not one per song: the run is over, said once.
        assert_eq!(off.0.load(Ordering::SeqCst), 1);
        assert!(e.status().ended);
        assert!(e.refused.is_empty());
        // A song the server lacks is that song's alone: the next one is tried.
        struct Lacks(std::sync::atomic::AtomicUsize);
        impl http::Fetch for Lacks {
            fn get(&self, _: &str, _: u64, _: bool) -> std::io::Result<http::Reply> {
                self.0.fetch_add(1, Ordering::SeqCst);
                Err(std::io::Error::new(std::io::ErrorKind::NotFound, "Your music server doesn't have this item"))
            }
        }
        let lacks = Arc::new(Lacks(Default::default()));
        e.handle(Command::Remote { fetch: http::Remote(lacks.clone()) }).unwrap();
        e.handle(Command::Play { paths: vec![PathBuf::from("server:s1:a"), PathBuf::from("server:s1:b"), PathBuf::from("server:s1:c")], run: 0 }).unwrap();
        settle(&mut e);
        assert_eq!(lacks.0.load(Ordering::SeqCst), 3);
        e.handle(Command::Stop).unwrap();
    }

    #[test]
    fn a_format_the_engine_cant_read_is_asked_again_as_the_servers_own_conversion() {
        struct Two(Vec<u8>, Mutex<Vec<bool>>);
        impl http::Fetch for Two {
            fn get(&self, _: &str, from: u64, transcode: bool) -> std::io::Result<http::Reply> {
                self.1.lock().unwrap().push(transcode);
                let file = if transcode { self.0.clone() } else { vec![0x42; 4_000] };
                let total = file.len();
                let body = file[from as usize..].to_vec();
                Ok(http::Reply { status: 206, content_length: Some(body.len() as u64), content_range: Some(format!("bytes {from}-{}/{total}", total - 1)), content_type: None, body: Box::new(Cursor::new(body)) })
            }
        }
        let file = wav("transcode", 0, 2, 0);
        let fetch = Arc::new(Two(std::fs::read(&file).unwrap(), Mutex::default()));
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.device = Some(Output::Null(Null::open()));
        e.handle(Command::Remote { fetch: http::Remote(fetch.clone()) }).unwrap();
        e.handle(Command::Play { paths: vec![PathBuf::from("server:s1:odd")], run: 0 }).unwrap();
        settle(&mut e);
        assert!(e.error.is_none() && e.refused.is_empty(), "{:?} {:?}", e.error, e.refused);
        assert_eq!(e.status().duration_ms, Some(2_000));
        assert_eq!(fetch.1.lock().unwrap()[..2], [false, true]);
        e.handle(Command::Stop).unwrap();
        let _ = std::fs::remove_file(file);
    }

    #[test]
    fn a_radio_station_plays_as_an_endless_stream_without_a_second_try() {
        struct Station(Vec<u8>, Mutex<Vec<(String, u64, bool)>>);
        impl http::Fetch for Station {
            fn get(&self, key: &str, from: u64, transcode: bool) -> std::io::Result<http::Reply> {
                self.1.lock().unwrap().push((key.into(), from, transcode));
                Ok(http::Reply { status: 200, content_length: None, content_range: None, content_type: Some("audio/wav".into()), body: Box::new(Cursor::new(self.0.clone())) })
            }
        }
        let file = wav("radio", 0, 2, 0);
        let fetch = Arc::new(Station(std::fs::read(&file).unwrap(), Mutex::default()));
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.device = Some(Output::Null(Null::open()));
        e.handle(Command::Remote { fetch: http::Remote(fetch.clone()) }).unwrap();
        e.handle(Command::Play { paths: vec![PathBuf::from("server:radio:https://radio.example/live")], run: 0 }).unwrap();
        settle(&mut e);
        assert!(e.error.is_none() && e.refused.is_empty(), "{:?} {:?}", e.error, e.refused);
        let asked = fetch.1.lock().unwrap();
        assert_eq!(asked[0], ("radio:https://radio.example/live".to_string(), 0, false));
        assert!(asked.iter().all(|a| !a.2), "never asked as the server's MP3");
        drop(asked);
        e.handle(Command::Stop).unwrap();
        let _ = std::fs::remove_file(file);
    }

    /// Silent AAC-LC frames in ADTS (what most AAC radio streams send): 44.1 kHz mono, one empty channel element each.
    fn adts_silence(frames: usize) -> Vec<u8> {
        let frame = [0xFF, 0xF1, 0x50, 0x40, 0x01, 0x7F, 0xFC, 0x00, 0x00, 0x00, 0x07];
        frame.iter().copied().cycle().take(frame.len() * frames).collect()
    }

    #[test]
    fn an_aac_station_in_adts_plays() {
        struct Station(Vec<u8>);
        impl http::Fetch for Station {
            fn get(&self, _: &str, _: u64, _: bool) -> std::io::Result<http::Reply> {
                Ok(http::Reply { status: 200, content_length: None, content_range: None, content_type: Some("audio/aacp".into()), body: Box::new(Cursor::new(self.0.clone())) })
            }
        }
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.device = Some(Output::Null(Null::open()));
        e.handle(Command::Remote { fetch: http::Remote(Arc::new(Station(adts_silence(200)))) }).unwrap();
        e.handle(Command::Play { paths: vec![PathBuf::from("server:radio:https://radio.example/aac")], run: 0 }).unwrap();
        settle(&mut e);
        assert!(e.error.is_none() && e.refused.is_empty(), "{:?} {:?}", e.error, e.refused);
        e.handle(Command::Stop).unwrap();
    }

    /// Apple Lossless: in `.m4a` like AAC, so listed with the songs. The file: 0.1 s of a 500 Hz tone, 44.1 kHz mono.
    #[test]
    fn an_apple_lossless_file_plays_as_it_was_recorded() {
        let song = Decoder::try_from(File::open(concat!(env!("CARGO_MANIFEST_DIR"), "/fixtures/alac.m4a")).unwrap()).unwrap();
        assert_eq!((song.channels().get(), song.sample_rate().get()), (1, 44_100));
        let sound: Vec<f32> = song.collect();
        assert_eq!(sound.len(), 4_410);
        let ups = sound.windows(2).filter(|pair| pair[0] < 0.0 && pair[1] >= 0.0).count();
        assert!((49..=50).contains(&ups), "{ups} waves in 0.1 s");
    }

    #[test]
    fn the_status_gives_the_early_end_only_when_skipping() {
        let path = wav("end", 0, 3, 4);
        let on = played(&path, true, 100);
        assert_eq!(on.trim_end_ms, Some(3_200), "{on:?}");
        assert_eq!(played(&path, false, 100).trim_end_ms, None);
        let _ = std::fs::remove_file(path);
    }

    /// A server with one file for every song: `wait` says how long an answer takes (key, first byte), `asked` which came.
    struct Slow {
        file: Vec<u8>,
        wait: fn(&str, u64) -> u64,
        asked: Mutex<Vec<String>>,
    }

    impl http::Fetch for Slow {
        fn get(&self, key: &str, from: u64, _: bool) -> std::io::Result<http::Reply> {
            self.asked.lock().unwrap().push(key.into());
            std::thread::sleep(Duration::from_millis((self.wait)(key, from)));
            if key.ends_with("off") {
                return Err(std::io::Error::new(std::io::ErrorKind::NotConnected, "Your music server doesn't answer"));
            }
            let body = self.file[from as usize..].to_vec();
            let range = format!("bytes {from}-{}/{}", self.file.len() - 1, self.file.len());
            Ok(http::Reply { status: 206, content_length: Some(body.len() as u64), content_range: Some(range), content_type: None, body: Box::new(Cursor::new(body)) })
        }
    }

    fn slow(name: &str, music: u32, wait: fn(&str, u64) -> u64) -> Arc<Slow> {
        let file = wav(name, 0, music, 0);
        let bytes = std::fs::read(&file).unwrap();
        let _ = std::fs::remove_file(file);
        Arc::new(Slow { file: bytes, wait, asked: Mutex::default() })
    }

    /// A whole player (its own thread) on that server.
    fn on(server: &Arc<Slow>) -> Player {
        let player = Player::spawn();
        player.send(Command::Remote { fetch: http::Remote(server.clone()) });
        player
    }

    fn song(key: &str) -> PathBuf {
        PathBuf::from(format!("server:s1:{key}"))
    }

    /// Gives the first three of twelve seconds, then the connection is cut; back again after `back` more tries.
    struct Cuts {
        file: Vec<u8>,
        asked: AtomicU32,
        back: u32,
    }

    impl http::Fetch for Cuts {
        fn get(&self, _: &str, from: u64, _: bool) -> std::io::Result<http::Reply> {
            let tries = self.asked.fetch_add(1, Ordering::SeqCst);
            if tries > 0 && tries <= self.back {
                // Not found: given up at once, no wait between tries for the test to race.
                return Err(http::refused(404));
            }
            let (from, len) = (from as usize, self.file.len());
            let body = self.file[from..if tries == 0 { len / 4 } else { len }].to_vec();
            Ok(http::Reply { status: 206, content_length: Some((len - from) as u64), content_range: Some(format!("bytes {from}-{}/{len}", len - 1)), content_type: None, body: Box::new(Cursor::new(body)) })
        }
    }

    fn cut(name: &str, back: u32) -> (Arc<Cuts>, Player) {
        let whole = wav(name, 0, 12, 0);
        let server = Arc::new(Cuts { file: std::fs::read(&whole).unwrap(), asked: AtomicU32::new(0), back });
        let _ = std::fs::remove_file(whole);
        let player = Player::spawn();
        player.send(Command::Remote { fetch: http::Remote(server.clone()) });
        player.send(Command::Play { paths: vec![song("cut")], run: 0 });
        (server, player)
    }

    #[test]
    fn a_server_song_cut_midway_is_said_once_what_came_of_it_has_played() {
        let (_server, player) = cut("cut-midway", u32::MAX);
        let mut last = 0;
        let over = soon(&player, |s| {
            last = last.max(s.position_ms);
            !s.refused.is_empty()
        });
        assert_eq!(over.refused, [Refused { path: song("cut"), why: "Your music server no longer has this song (HTTP 404)".into() }]);
        assert!(last > 1_500, "said at {last} ms, three seconds had come");
        assert!(soon(&player, |s| s.ended).refused.is_empty(), "said once");
    }

    #[test]
    fn a_server_song_sent_back_after_a_cut_plays_on_without_a_word() {
        // Given up: the stream waits for a seek.
        let (server, player) = cut("cut-back", 1);
        soon(&player, |_| server.asked.load(Ordering::SeqCst) == 2);
        std::thread::sleep(Duration::from_millis(100));
        player.send(Command::Seek { ms: 10_500 });
        let over = soon(&player, |s| s.ended || !s.refused.is_empty());
        assert!(over.refused.is_empty(), "{over:?}");
    }

    /// Waits for a status, well before the slowest server here answers.
    fn soon(player: &Player, mut what: impl FnMut(&Status) -> bool) -> Status {
        let start = Instant::now();
        loop {
            let status = player.status();
            if what(&status) {
                return status;
            }
            assert!(start.elapsed() < Duration::from_secs(5), "still {status:?}");
            std::thread::sleep(Duration::from_millis(5));
        }
    }

    #[test]
    fn a_slow_server_never_holds_the_controls() {
        let server = slow("controls", 8, |key, _| if key.ends_with("slow") { 20_000 } else { 0 });
        let player = on(&server);
        player.send(Command::Play { paths: vec![song("a"), song("slow")], run: 0 });
        soon(&player, |s| s.position_ms > 0);
        // The next song is being opened: pause and play answer at once.
        player.send(Command::Toggle);
        soon(&player, |s| s.paused);
        player.send(Command::Toggle);
        soon(&player, |s| !s.paused);
        // The song asked for is being opened: the same, and another song asked wins at once.
        player.send(Command::Play { paths: vec![song("slow")], run: 2 });
        // Its reports name it: the run before held this song too.
        assert!(soon(&player, |s| s.path == Some(song("slow")) && !s.paused).run == 2);
        player.send(Command::Toggle);
        soon(&player, |s| s.paused);
        player.send(Command::Play { paths: vec![song("b")], run: 3 });
        assert!(soon(&player, |s| s.path == Some(song("b")) && s.position_ms > 0).run == 3);
    }

    #[test]
    fn a_seek_that_waits_for_the_server_never_holds_the_controls() {
        // Far past what is read ahead: a new request, slow.
        let server = slow("seek", 400, |_, from| if from > 0 { 20_000 } else { 0 });
        let player = on(&server);
        player.send(Command::Play { paths: vec![song("a")], run: 0 });
        soon(&player, |s| s.position_ms > 0);
        player.send(Command::Seek { ms: 390_000 });
        player.send(Command::Toggle);
        soon(&player, |s| s.paused);
        // Another song asked wins there too, and is heard: the sound thread doesn't wait for the old one's bytes.
        player.send(Command::Play { paths: vec![song("b")], run: 0 });
        soon(&player, |s| s.path == Some(song("b")) && !s.paused && s.position_ms > 0);
    }

    #[test]
    fn skips_on_a_stalled_server_dont_pile_up_requests() {
        let server = slow("skips", 1, |_, _| 20_000);
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.handle(Command::Remote { fetch: http::Remote(server.clone()) }).unwrap();
        e.handle(Command::Play { paths: (0..40).map(|i| song(&i.to_string())).collect(), run: 0 }).unwrap();
        for _ in 0..30 {
            e.handle(Command::Next).unwrap();
        }
        assert_eq!(Arc::strong_count(&e.openings) - 1, OPENINGS);
        // The one asked for last waits for its turn, and gets it.
        assert_eq!(e.status().path, Some(song("30")));
        e.openings = Arc::default();
        e.tick();
        assert!(e.opening.is_some());
    }

    #[test]
    fn a_song_asked_while_a_server_stalls_is_heard() {
        let server = slow("other", 8, |key, _| if key.ends_with("slow") { 20_000 } else { 0 });
        let player = on(&server);
        player.send(Command::Play { paths: vec![song("slow"); 20], run: 0 });
        for _ in 0..15 {
            player.send(Command::Next);
        }
        // Another server's, a station, a copy kept on this device: none of them waits for the one that stalls.
        player.send(Command::Play { paths: vec![PathBuf::from("server:s2:b")], run: 0 });
        soon(&player, |s| s.position_ms > 0);
    }

    #[test]
    fn a_seek_on_an_output_that_died_holds_on_the_next_one() {
        let path = wav("dead-seek", 0, 8, 0);
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.handle(Command::Play { paths: vec![path.clone()], run: 0 }).unwrap();
        unplug(&e);
        std::thread::sleep(Duration::from_millis(200));
        e.handle(Command::Seek { ms: 5_000 }).unwrap();
        e.handle(Command::Reopen).unwrap();
        let status = reach(&mut e, |s| s.position_ms > 0);
        assert!(status.position_ms >= 5_000, "{status:?}");
        e.handle(Command::Stop).unwrap();
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_seek_on_a_dead_output_leaves_nothing_behind() {
        let (a, b) = (wav("dead-a", 0, 8, 0), wav("dead-b", 0, 8, 0));
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.handle(Command::Play { paths: vec![a.clone(), b.clone()], run: 0 }).unwrap();
        unplug(&e);
        std::thread::sleep(Duration::from_millis(200));
        e.handle(Command::Seek { ms: 3_000 }).unwrap();
        e.handle(Command::Stop).unwrap();
        e.device = None;
        // Every song (its file, its decoder) holds the control: none is left once the engine alone does.
        let start = Instant::now();
        while Arc::strong_count(&e.control) > 1 {
            assert!(start.elapsed() < Duration::from_secs(5), "a song is still held");
            std::thread::sleep(Duration::from_millis(10));
        }
        let _ = (std::fs::remove_file(a), std::fs::remove_file(b));
    }

    #[test]
    fn a_radio_station_goes_on_at_once_on_a_new_output() {
        /// AAC frames without end, as fast as they are read.
        struct Endless;
        impl http::Fetch for Endless {
            fn get(&self, _: &str, _: u64, _: bool) -> std::io::Result<http::Reply> {
                let frames = adts_silence(1_000);
                struct Again(Vec<u8>, usize);
                impl std::io::Read for Again {
                    fn read(&mut self, out: &mut [u8]) -> std::io::Result<usize> {
                        let n = out.len().min(self.0.len() - self.1);
                        out[..n].copy_from_slice(&self.0[self.1..self.1 + n]);
                        self.1 = (self.1 + n) % self.0.len();
                        Ok(n)
                    }
                }
                Ok(http::Reply { status: 200, content_length: None, content_range: None, content_type: Some("audio/aac".into()), body: Box::new(Again(frames, 0)) })
            }
        }
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.handle(Command::Remote { fetch: http::Remote(Arc::new(Endless)) }).unwrap();
        e.handle(Command::Play { paths: vec![PathBuf::from("server:radio:https://radio.example/aac")], run: 0 }).unwrap();
        settle(&mut e);
        // Listened to for an hour, then the headphones: not an hour of the station read in silence first.
        e.control.set_position_ms(3_600_000);
        e.strand();
        e.seek_to = Some(3_600_000);
        e.find_output().unwrap();
        settle(&mut e);
        let status = reach(&mut e, |s| s.position_ms > 0);
        assert!(status.position_ms < 60_000, "{status:?}");
        e.handle(Command::Stop).unwrap();
    }

    #[test]
    fn a_late_answer_never_starts_an_old_song() {
        let server = slow("too-late", 8, |key, _| if key.ends_with("slow") || key.ends_with("off") { 1_000 } else { 0 });
        let player = on(&server);
        // Skipped while it was opening, stopped while it was opening, dropped from the queue while it was opening.
        player.send(Command::Play { paths: vec![song("slow"), song("b")], run: 0 });
        soon(&player, |s| s.path == Some(song("slow")));
        player.send(Command::Next);
        soon(&player, |s| s.path == Some(song("b")) && s.position_ms > 0);
        player.send(Command::Play { paths: vec![song("a"), song("slow")], run: 0 });
        soon(&player, |s| s.path == Some(song("a")) && s.position_ms > 0);
        player.send(Command::Truncate);
        std::thread::sleep(Duration::from_millis(1_300));
        let status = player.status();
        assert!(status.path == Some(song("a")) && status.upcoming.is_empty() && status.position_ms > 500, "{status:?}");
        // A failure that comes late is no news either.
        player.send(Command::Play { paths: vec![song("off")], run: 0 });
        soon(&player, |s| s.path == Some(song("off")));
        player.send(Command::Stop);
        std::thread::sleep(Duration::from_millis(1_300));
        let status = player.status();
        assert!(status.path.is_none() && !status.ended && status.refused.is_empty(), "{status:?}");
    }

    #[test]
    fn a_song_still_opening_starts_where_and_how_it_was_asked() {
        let server = slow("asked", 8, |_, _| 2_000);
        let player = on(&server);
        // As the interface resumes a paused song: play, seek, pause.
        player.send(Command::Play { paths: vec![song("a")], run: 0 });
        player.send(Command::Seek { ms: 3_000 });
        player.send(Command::Toggle);
        soon(&player, |s| s.paused && s.position_ms == 3_000 && s.duration_ms.is_none());
        let open = soon(&player, |s| s.duration_ms.is_some());
        assert!(open.paused && (3_000..3_500).contains(&open.position_ms), "{open:?}");
        player.send(Command::Toggle);
        soon(&player, |s| s.position_ms > 3_500);
        assert_eq!(server.asked.lock().unwrap().iter().filter(|key| *key == "s1:a").count(), 1, "opened once");
    }

    #[test]
    fn a_server_that_goes_off_is_said_once_and_the_song_playing_goes_on() {
        let server = slow("off", 2, |_, _| 0);
        let player = on(&server);
        player.send(Command::Play { paths: vec![song("a"), song("off"), song("b")], run: 0 });
        assert_eq!(soon(&player, |s| !s.refused.is_empty()).refused, [Refused { path: song("off"), why: "Your music server doesn't answer".into() }]);
        let playing = soon(&player, |s| s.position_ms > 600);
        assert!(playing.path == Some(song("a")) && playing.refused.is_empty(), "{playing:?}");
        // The run ends there.
        let over = soon(&player, |s| s.ended);
        assert!(over.refused.is_empty() && !server.asked.lock().unwrap().contains(&"s1:b".into()), "{over:?}");
    }

    #[test]
    fn songs_that_cant_be_read_are_all_said_and_never_in_another_run() {
        let player = Player::spawn();
        let bad = |name: &str| std::env::temp_dir().join(format!("legato-not-there-{name}.wav"));
        let run = |run: u64, names: [&str; 3]| player.send(Command::Play { paths: names.map(bad).to_vec(), run });
        run(1, ["a", "b", "c"]);
        // Read seldom: several met since.
        std::thread::sleep(Duration::from_millis(600));
        let said = player.status();
        assert_eq!(said.refused.iter().map(|song| song.path.clone()).collect::<Vec<_>>(), ["a", "b", "c"].map(bad), "{said:?}");
        assert!(player.status().refused.is_empty(), "told once");
        run(2, ["a", "b", "c"]);
        std::thread::sleep(Duration::from_millis(600));
        run(3, ["d", "e", "f"]);
        std::thread::sleep(Duration::from_millis(600));
        assert_eq!(player.status().refused.iter().map(|song| song.path.clone()).collect::<Vec<_>>(), ["d", "e", "f"].map(bad));
    }

    #[test]
    fn a_file_that_cant_be_read_doesnt_cut_the_song_before_it() {
        let (a, c) = (wav("before", 0, 2, 0), wav("after", 0, 4, 0));
        let bad = std::env::temp_dir().join("legato-not-there.wav");
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.handle(Command::Play { paths: vec![a.clone(), bad, c.clone()], run: 0 }).unwrap();
        assert!(whys(&mut e).concat().contains("legato-not-there"));
        settle(&mut e);
        let status = e.status();
        assert!(status.path.as_ref() == Some(&a) && status.duration_ms == Some(2_000) && status.upcoming == [c.clone()], "{status:?}");
        reach(&mut e, |s| s.path.as_ref() == Some(&c));
        assert!(e.refused.is_empty());
        let _ = (std::fs::remove_file(a), std::fs::remove_file(c));
    }

    /// A second of sound, then a panic, as a decoder on a broken file.
    struct Breaks(u32);

    impl Iterator for Breaks {
        type Item = f32;
        fn next(&mut self) -> Option<f32> {
            self.0 += 1;
            assert!(self.0 < 8_000, "broken file");
            Some(0.1)
        }
    }

    impl Source for Breaks {
        fn current_span_len(&self) -> Option<usize> {
            None
        }
        fn channels(&self) -> rodio::ChannelCount {
            std::num::NonZero::new(1).unwrap()
        }
        fn sample_rate(&self) -> rodio::SampleRate {
            std::num::NonZero::new(8_000).unwrap()
        }
        fn total_duration(&self) -> Option<Duration> {
            None
        }
    }

    #[test]
    fn a_decoder_that_panics_mid_song_ends_that_song_only() {
        let good = wav("good", 0, 4, 0);
        let mut e = Engine { volume: 1.0, ..Default::default() };
        // The broken one lands as if it had just been opened.
        let (send, answer) = mpsc::channel();
        send.send(Ok(Opened { source: Box::new(Breaks(0)), failed: Failed::default(), stream: None })).unwrap();
        e.handle(Command::Play { paths: vec![], run: 0 }).unwrap();
        e.queue = Queue::new(vec![PathBuf::from("broken.flac"), good.clone()], 0);
        e.opening = Some(answer);
        settle(&mut e);
        assert_eq!(e.status().path, Some(PathBuf::from("broken.flac")));
        // The next one plays, on the same output.
        reach(&mut e, |s| s.path.as_ref() == Some(&good) && s.position_ms > 0);
        assert_eq!(whys(&mut e), ["broken.flac: the file is damaged"]);
        e.tick();
        assert!(e.refused.is_empty(), "said once");
        let _ = std::fs::remove_file(good);
    }

    #[test]
    fn a_decoder_that_panics_while_opening_is_a_bad_file() {
        let opened: Result<()> = contained(|| panic!("broken file"));
        assert_eq!(opened.unwrap_err().to_string(), "the file is damaged");
        // A server song that panics as it is opened: said, and the next one plays.
        struct Panics(Arc<Slow>);
        impl http::Fetch for Panics {
            fn get(&self, key: &str, from: u64, transcode: bool) -> std::io::Result<http::Reply> {
                assert!(!key.ends_with("bad"), "broken song");
                self.0.get(key, from, transcode)
            }
        }
        let player = Player::spawn();
        player.send(Command::Remote { fetch: http::Remote(Arc::new(Panics(slow("panics", 4, |_, _| 0)))) });
        player.send(Command::Play { paths: vec![song("bad"), song("a")], run: 0 });
        assert!(soon(&player, |s| !s.refused.is_empty()).refused[0].why.starts_with("Your music server failed"));
        soon(&player, |s| s.path == Some(song("a")) && s.position_ms > 0);
    }

    #[test]
    fn an_output_that_dies_under_a_song_is_opened_again_where_it_was() {
        let path = wav("dies", 0, 8, 0);
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.handle(Command::Play { paths: vec![path.clone()], run: 0 }).unwrap();
        e.handle(Command::Seek { ms: 3_000 }).unwrap();
        unplug(&e);
        let at = e.status().position_ms;
        assert!(at >= 3_000);
        let status = reach(&mut e, |s| s.position_ms > at + 200);
        assert!(status.path.as_ref() == Some(&path) && status.position_ms < at + 2_000, "{status:?}");
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_song_played_without_any_output_starts_once_there_is_one() {
        let path = wav("no-output", 0, 4, 0);
        let mut e = Engine { volume: 1.0, device_name: Some(output::tests::NO_OUTPUT.into()), ..Default::default() };
        assert!(e.handle(Command::Play { paths: vec![path.clone()], run: 0 }).is_err());
        e.tick();
        let status = e.status();
        assert!(status.path.as_ref() == Some(&path) && !status.paused && e.error.is_none(), "{status:?}");
        // Pause and Play answer; paused, it doesn't start by itself.
        e.handle(Command::Toggle).unwrap();
        assert!(e.status().paused);
        e.device_name = None;
        e.output_tried = None;
        e.tick();
        assert!(e.device.is_none());
        e.handle(Command::Toggle).unwrap();
        reach(&mut e, |s| s.position_ms > 200);
        let _ = std::fs::remove_file(path);
    }

    #[test]
    fn a_song_without_an_output_keeps_its_place_until_one_is_back() {
        let path = wav("stranded", 0, 8, 0);
        let mut e = Engine { volume: 1.0, ..Default::default() };
        e.handle(Command::Play { paths: vec![path.clone()], run: 0 }).unwrap();
        e.handle(Command::Seek { ms: 3_000 }).unwrap();
        e.device_name = Some(output::tests::NO_OUTPUT.into());
        unplug(&e);
        e.tick();
        // Said once; the song stays, where it was.
        assert_eq!(e.error.take().as_deref(), Some("no output device"));
        e.output_tried = None;
        e.tick();
        assert!(e.error.is_none());
        let status = e.status();
        assert!(status.path.as_ref() == Some(&path) && !status.paused && !status.ended && (3_000..5_000).contains(&status.position_ms), "{status:?}");
        // The controls still answer.
        e.handle(Command::Seek { ms: 5_000 }).unwrap();
        e.handle(Command::Toggle).unwrap();
        assert!(e.status().paused && e.status().position_ms == 5_000);
        // An output is back: paused, nothing opens until the press on play.
        e.device_name = None;
        e.output_tried = None;
        e.tick();
        assert!(e.device.is_none());
        e.handle(Command::Toggle).unwrap();
        let status = reach(&mut e, |s| s.position_ms > 5_100);
        assert!(!status.paused && status.position_ms < 7_000, "{status:?}");
        let _ = std::fs::remove_file(path);
    }

    /// The device goes away: its thread takes no more sound.
    fn unplug(e: &Engine) {
        let Some(Output::Null(null)) = &e.device else { panic!("the silent output") };
        null.unplug();
    }
}
