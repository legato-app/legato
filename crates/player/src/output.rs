//! Where the engine's sound goes: the default output device. The smoke test's build (feature `null-output`, src-tauri
//! `e2e`) has no device at all: a thread drains the mixer at the pace of a real one, so a song still decodes, goes through
//! the live chain and moves its position, on a CI runner without a sound card and silently on a dev PC. No other build
//! takes that path.

use anyhow::Result;
use rodio::mixer::{Mixer, mixer};
use rodio::{ChannelCount, DeviceSinkBuilder, DeviceSinkError, MixerDeviceSink, SampleRate, Source};
use std::num::NonZero;
use std::path::Path;
use std::sync::{Arc, OnceLock};
use std::sync::atomic::{AtomicBool, AtomicU64, Ordering};
use std::time::{Duration, Instant};

const CHANNELS: ChannelCount = NonZero::new(2).unwrap();
const RATE: SampleRate = NonZero::new(44_100).unwrap();
/// One round of the null output: 20 ms of audio.
const ROUND: Duration = Duration::from_millis(20);
const ROUND_SAMPLES: usize = 882 * 2;

/// An output opened the usual way since the start.
static OPENED: AtomicBool = AtomicBool::new(false);
/// Linux: a sound server was there (`sound_server`). Remembered: some take their socket away as they restart.
static SERVED: AtomicBool = AtomicBool::new(false);
/// When the usual way failed first.
static FAILED: OnceLock<Instant> = OnceLock::new();
/// A sound server is late by seconds as the session starts. Longer: the usual way never worked on this PC.
const LATE: Duration = Duration::from_secs(10);

/// The mixer the engine plays into.
pub enum Output {
    /// With the flag its stream raises once its device is gone.
    Device(MixerDeviceSink, Arc<AtomicBool>, Option<On>),
    Null(Null),
}

/// The device an output opened (Windows only: `Output::again`).
#[derive(Clone)]
pub struct On {
    id: rodio::cpal::DeviceId,
    /// Picked in Legato, not the system's default.
    picked: bool,
    /// The headphones' jack and the PC's own speakers may be this one device (`may_have_speakers`).
    jack: bool,
}

impl Output {
    /// The default output device; the silent one in the smoke test's build and in this crate's tests.
    pub fn open(name: Option<&str>) -> Result<Self> {
        if cfg!(any(feature = "null-output", test)) {
            #[cfg(test)]
            if name == Some(tests::NO_OUTPUT) {
                anyhow::bail!("no output device");
            }
            return Ok(Self::Null(Null::open()));
        }
        // A named device that is gone (unplugged since): the default one, as before.
        let named = name.and_then(find);
        let on = on(named.as_ref());
        let builder = match named {
            Some(device) => DeviceSinkBuilder::from_device(device),
            None => DeviceSinkBuilder::from_default_device(),
        };
        match builder.and_then(|builder| Self::stream(builder, on)) {
            Ok(output) => {
                OPENED.store(true, Ordering::Relaxed);
                Ok(output)
            }
            Err(e) if name.is_some_and(|name| find(name).is_some()) => Err(e.into()),
            // Linux, the sound server gone for a moment or not up yet: waited for (`follow_output`). Dec 2026: the last resort
            // below took the sound card itself, and no other app had sound until Legato quit.
            Err(e) if cfg!(target_os = "linux") && awaits_server(served(), OPENED.load(Ordering::Relaxed), FAILED.get_or_init(Instant::now).elapsed()) => Err(anyhow::Error::from(e).context("The system's sound isn't answering")),
            // rodio's own last resorts: the default's other formats, then any other device. Not told when it goes.
            Err(_) => Ok(Self::Device(DeviceSinkBuilder::open_default_sink()?, Arc::default(), None)),
        }
    }

    fn stream(builder: DeviceSinkBuilder, on: Option<On>) -> Result<Self, DeviceSinkError> {
        let lost = Arc::new(AtomicBool::new(false));
        let flag = lost.clone();
        let mut line = Line::default();
        let heard = move |error: rodio::cpal::Error| {
            if line.due(Instant::now()) {
                eprintln!("audio stream error: {error}");
            }
            if ends(error.kind()) {
                flag.store(true, Ordering::Relaxed);
            }
        };
        Ok(Self::Device(builder.with_error_callback(heard).open_stream()?, lost, on))
    }

    /// Does it stay on its own device when it stops? On Windows: a song must not leave headphones for the speakers here,
    /// only by `unplug.rs` (src-tauri), once the interface was told to pause.
    pub fn stays(&self) -> bool {
        match self {
            // Its id could not be read: it stays too, with nothing to go on in.
            Self::Device(_, left, on) => on.is_some() || cfg!(windows) && left.load(Ordering::Relaxed),
            #[cfg(test)]
            Self::Null(null) => null.again.is_some(),
            #[cfg(not(test))]
            Self::Null(_) => false,
        }
    }

    /// Could the song come out of the PC's speakers in this very device, its headphones just unplugged?
    pub fn jack(&self) -> bool {
        match self {
            Self::Device(_, _, on) => on.as_ref().is_some_and(|on| on.jack),
            #[cfg(test)]
            Self::Null(null) => null.jack,
            #[cfg(not(test))]
            Self::Null(_) => false,
        }
    }

    /// Picked in Legato? `unplug.rs` (src-tauri) then says nothing when it leaves, unless it is the default too.
    pub fn picked(&self) -> bool {
        match self {
            Self::Device(_, _, on) => on.as_ref().is_some_and(|on| on.picked),
            #[cfg(test)]
            Self::Null(null) => null.picked,
            #[cfg(not(test))]
            Self::Null(_) => false,
        }
    }

    /// The same device opened again, never another; None while it isn't there to go on with.
    pub fn again(&self) -> Result<Option<Self>> {
        use rodio::DeviceTrait;
        use rodio::cpal::traits::HostTrait;
        #[cfg(test)]
        if let Self::Null(Null { again: Some(again), .. }) = self {
            return again();
        }
        let Self::Device(_, _, Some(on)) = self else { return Ok(None) };
        let host = rodio::cpal::default_host();
        let default = host.default_output_device().and_then(|device| device.id().ok());
        // Only active devices are listed: none that is unplugged, none while the audio service restarts.
        let device = host.device_by_id(&on.id);
        if !goes_on(device.is_some(), on.picked, default.as_ref() == Some(&on.id)) {
            return Ok(None);
        }
        device.map(|device| Ok(Self::stream(DeviceSinkBuilder::from_device(device)?, Some(on.clone()))?)).transpose()
    }

    /// Its device is gone: this stream plays nothing more, another must be opened.
    pub fn lost(&self) -> bool {
        // Windows' goes by `unplug.rs` (src-tauri), once the interface was told to pause.
        cfg!(not(windows)) && self.left() || matches!(self, Self::Null(null) if null.stop.load(Ordering::Relaxed))
    }

    /// The stream said its device left.
    pub fn left(&self) -> bool {
        match self {
            Self::Device(_, left, _) => left.load(Ordering::Relaxed),
            Self::Null(_) => self.stays(),
        }
    }

    /// What its mixer plays in.
    pub fn format(&self) -> (ChannelCount, SampleRate) {
        match self {
            Self::Device(device, ..) => (device.config().channel_count(), device.config().sample_rate()),
            Self::Null(null) => null.format,
        }
    }

    pub fn mixer(&self) -> &Mixer {
        match self {
            Self::Device(device, ..) => device.mixer(),
            Self::Null(null) => &null.mixer,
        }
    }
}

/// What the output takes its sound from, and a trace of its asking: odd while a sample is being made (a server can be
/// waited for in there), even once it is handed over. An output that no longer asks leaves it even and still.
pub struct Asked<S> {
    sound: S,
    count: Arc<AtomicU64>,
}

impl<S: Source> Iterator for Asked<S> {
    type Item = f32;

    #[inline]
    fn next(&mut self) -> Option<f32> {
        // The only writer: no need to add atomically.
        let count = self.count.load(Ordering::Relaxed);
        self.count.store(count.wrapping_add(1), Ordering::Relaxed);
        let sample = self.sound.next();
        self.count.store(count.wrapping_add(2), Ordering::Relaxed);
        sample
    }
}

impl<S: Source> Source for Asked<S> {
    fn current_span_len(&self) -> Option<usize> {
        self.sound.current_span_len()
    }

    fn channels(&self) -> ChannelCount {
        self.sound.channels()
    }

    fn sample_rate(&self) -> SampleRate {
        self.sound.sample_rate()
    }

    fn total_duration(&self) -> Option<Duration> {
        self.sound.total_duration()
    }
}

/// Looked at more rarely than this, the engine itself slept (the PC did) or had no processor: no verdict on the output.
const LOOK: Duration = Duration::from_secs(2);

/// Has the output stopped asking for sound? Some do without an error: Linux after underruns on a busy processor (Dec
/// 2026), the stream alive, nothing taken from it ever again.
pub struct Pulse {
    count: Arc<AtomicU64>,
    /// Where `asked` counts from.
    from: u64,
    seen: u64,
    since: Instant,
    looked: Instant,
}

impl Pulse {
    pub fn new(now: Instant) -> Self {
        Self { count: Arc::default(), from: 0, seen: 0, since: now, looked: now }
    }

    pub fn of<S: Source>(&self, sound: S) -> Asked<S> {
        Asked { sound, count: self.count.clone() }
    }

    /// Samples asked since it was opened, or `anew`.
    pub fn asked(&self) -> u64 {
        self.count.load(Ordering::Relaxed).wrapping_sub(self.from) / 2
    }

    /// Nothing better to be had now: waited for from here again.
    pub fn anew(&mut self, now: Instant) {
        (self.from, self.since) = (self.seen, now);
    }

    /// For how long nothing was asked, as far as the engine saw.
    pub fn still(&mut self, now: Instant) -> Duration {
        let count = self.count.load(Ordering::Relaxed);
        if count != self.seen || count % 2 == 1 || now.duration_since(self.looked) > LOOK {
            self.since = now;
        }
        (self.seen, self.looked) = (count, now);
        now.duration_since(self.since)
    }
}

/// A stream can say the same error without a pause (Dec 2026, Linux's sound server gone: 1.8 GB of lines in three
/// minutes): one line a second is enough.
#[derive(Default)]
struct Line(Option<Instant>);

impl Line {
    fn due(&mut self, now: Instant) -> bool {
        let due = self.0.is_none_or(|last| now.duration_since(last) >= Duration::from_secs(1));
        if due {
            self.0 = Some(now);
        }
        due
    }
}

/// Is a sound server there, or was one?
fn served() -> bool {
    let there = std::env::var_os("PULSE_SERVER").is_some() || std::env::var_os("XDG_RUNTIME_DIR").is_some_and(|dir| sound_server(Path::new(&dir)));
    SERVED.fetch_or(there, Ordering::Relaxed) || there
}

/// PipeWire's or PulseAudio's socket: systemd makes it before the server itself runs.
fn sound_server(runtime: &Path) -> bool {
    ["pipewire-0", "pulse/native"].iter().any(|socket| runtime.join(socket).exists())
}

/// No usual output: is the sound server only away? Bare ALSA has none to wait for.
fn awaits_server(served: bool, opened: bool, failing: Duration) -> bool {
    served && (opened || failing < LATE)
}

/// Does this stream error end it for good? Android ends the stream each time the sound moves (headphones, Bluetooth), and
/// a device can leave anywhere. Windows says `DeviceNotAvailable` too for a device still there whose format changed or that
/// another app took for itself, `HostUnavailable` when its audio service stops.
fn ends(error: rodio::cpal::ErrorKind) -> bool {
    use rodio::cpal::ErrorKind::{DeviceNotAvailable, HostUnavailable, StreamInvalidated};
    error == DeviceNotAvailable || (cfg!(any(windows, target_os = "android")) && error == StreamInvalidated) || (cfg!(windows) && error == HostUnavailable)
}

/// May a song whose output stopped go on in the device it was on? Only if that one is still there, and, unless it was
/// picked, still the default: Windows can name the speakers before it says the headphones left.
fn goes_on(there: bool, picked: bool, default: bool) -> bool {
    there && (picked || default)
}

/// The device about to be opened: the one picked, else the default.
fn on(named: Option<&rodio::Device>) -> Option<On> {
    use rodio::DeviceTrait;
    use rodio::cpal::traits::HostTrait;
    if !cfg!(windows) {
        return None;
    }
    let default = if named.is_none() { rodio::cpal::default_host().default_output_device() } else { None };
    let device = named.or(default.as_ref())?;
    // Contained: cpal panics on a device that leaves as it is read.
    let interface = crate::contained(|| Ok(device.description()?.interface_type())).unwrap_or_default();
    Some(On { id: device.id().ok()?, picked: named.is_some(), jack: may_have_speakers(interface) })
}

/// Windows can show the jack and the speakers as one output. A driver that stops the stream as the plug is pulled then looks
/// just like one whose format changed: same id, still active, still the default, and no documented word of which it was.
/// Only what is never the PC's own sound card is ruled out.
fn may_have_speakers(interface: rodio::cpal::InterfaceType) -> bool {
    use rodio::cpal::InterfaceType::{Bluetooth, DisplayPort, Hdmi, Spdif, Usb};
    !matches!(interface, Bluetooth | DisplayPort | Hdmi | Spdif | Usb)
}

fn find(name: &str) -> Option<rodio::Device> {
    use rodio::DeviceTrait;
    use rodio::cpal::traits::HostTrait;
    rodio::cpal::default_host().output_devices().ok()?.find(|d| d.description().is_ok_and(|x| x.name() == name))
}

/// The names of the output devices the system offers (empty in the smoke test's build and when the host can't list).
pub fn devices() -> Vec<String> {
    use rodio::DeviceTrait;
    use rodio::cpal::traits::HostTrait;
    if cfg!(feature = "null-output") {
        return Vec::new();
    }
    let Ok(all) = rodio::cpal::default_host().output_devices() else { return Vec::new() };
    let mut names: Vec<String> = all.filter_map(|d| d.description().ok().map(|x| x.name().to_string())).collect();
    names.sort();
    names.dedup();
    names
}

/// A mixer drained by a thread on the wall clock, 20 ms of samples every 20 ms, what a device's callback does. Dropping
/// it stops the thread.
pub struct Null {
    mixer: Mixer,
    format: (ChannelCount, SampleRate),
    stop: Arc<AtomicBool>,
    /// As an output that stopped on Windows: what opening its device again gives.
    #[cfg(test)]
    pub again: Option<fn() -> Result<Option<Output>>>,
    #[cfg(test)]
    pub jack: bool,
    #[cfg(test)]
    pub picked: bool,
}

impl Null {
    pub fn open() -> Self {
        let (mixer, mut source) = mixer(CHANNELS, RATE);
        let stop = Arc::new(AtomicBool::new(false));
        let flag = stop.clone();
        std::thread::spawn(move || {
            let start = Instant::now();
            let mut rounds = 0u32;
            while !flag.load(Ordering::Relaxed) {
                // Nothing mixed in yet answers None: silence, as for a device.
                for _ in 0..ROUND_SAMPLES {
                    let _ = source.next();
                }
                rounds += 1;
                // Due times from the start, not from now: a late round is made up, the pace does not drift.
                std::thread::sleep((start + ROUND * rounds).saturating_duration_since(Instant::now()));
            }
        });
        Self {
            mixer,
            format: (CHANNELS, RATE),
            stop,
            #[cfg(test)]
            again: None,
            #[cfg(test)]
            jack: false,
            #[cfg(test)]
            picked: false,
        }
    }

    /// One the test drains itself, sample by sample, in the format it picks.
    #[cfg(test)]
    pub fn by_hand(channels: ChannelCount, rate: SampleRate) -> (Self, rodio::mixer::MixerSource) {
        let (mixer, source) = mixer(channels, rate);
        (Self { mixer, format: (channels, rate), stop: Arc::default(), again: None, jack: false, picked: false }, source)
    }

    /// As a device that leaves: no more sound is taken.
    #[cfg(test)]
    pub fn unplug(&self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

impl Drop for Null {
    fn drop(&mut self) {
        self.stop.store(true, Ordering::Relaxed);
    }
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;
    use rodio::buffer::SamplesBuffer;

    /// The device name that fails to open in tests: a machine with no output left.
    pub(crate) const NO_OUTPUT: &str = "no output";

    /// Half a second of audio takes half a second to drain: a song's position follows the clock, not the CPU.
    #[test]
    fn null_output_drains_at_the_pace_of_a_device() {
        let out = Null::open();
        let player = rodio::Player::connect_new(&out.mixer);
        player.append(SamplesBuffer::new(CHANNELS, RATE, vec![0.0; 44_100]));
        let start = Instant::now();
        player.sleep_until_end();
        let took = start.elapsed();
        assert!(took >= Duration::from_millis(400), "drained too fast: {took:?}");
        assert!(took < Duration::from_secs(3), "drained too slowly: {took:?}");
    }

    #[test]
    fn an_output_is_still_only_when_it_asks_for_nothing_while_the_engine_looks() {
        let start = Instant::now();
        let at = |tenths: u32| start + Duration::from_millis(100) * tenths;
        let mut pulse = Pulse::new(start);
        let mut sound = pulse.of(SamplesBuffer::new(CHANNELS, RATE, vec![0.0; 100]));
        assert_eq!(pulse.asked(), 0);
        // It asks.
        for tenth in 1..30 {
            sound.next();
            assert_eq!(pulse.still(at(tenth)), Duration::ZERO);
        }
        assert_eq!(pulse.asked(), 29);
        // It no longer does.
        for tenth in 30..60 {
            pulse.still(at(tenth));
        }
        assert_eq!(pulse.still(at(60)), Duration::from_millis(3_100));
        // The PC slept an hour: counted from its waking.
        assert_eq!(pulse.still(at(36_000)), Duration::ZERO);
        assert_eq!(pulse.still(at(36_010)), Duration::from_secs(1));
        // Waiting for a server's bytes, a sample half made: the output is well.
        pulse.count.fetch_add(1, Ordering::Relaxed);
        (0..100).for_each(|tenth| assert_eq!(pulse.still(at(36_020 + tenth)), Duration::ZERO));
    }

    #[test]
    fn the_sound_card_itself_is_never_taken_from_a_sound_server_that_is_away() {
        let runtime = std::env::temp_dir().join(format!("legato-runtime-{}", std::process::id()));
        std::fs::create_dir_all(runtime.join("pulse")).unwrap();
        assert!(!sound_server(&runtime), "bare ALSA");
        std::fs::write(runtime.join("pulse/native"), "").unwrap();
        assert!(sound_server(&runtime));
        let _ = std::fs::remove_dir_all(runtime);

        // Late as the session starts, then restarted an hour later.
        assert!(awaits_server(true, false, Duration::from_secs(3)));
        assert!(awaits_server(true, true, Duration::from_secs(3600)));
        // There, but the usual way never leads to it: any sound rather than none.
        assert!(!awaits_server(true, false, LATE));
        // Bare ALSA, its card gone for good: another one.
        assert!(!awaits_server(false, true, Duration::ZERO));
    }

    #[test]
    fn a_song_goes_on_only_in_the_device_it_was_on() {
        // Its format changed, the audio service restarted.
        assert!(goes_on(true, false, true));
        assert!(goes_on(true, true, false));
        // Unplugged, or a Bluetooth headset gone for two seconds.
        assert!(!goes_on(false, false, false));
        assert!(!goes_on(false, true, true));
        // Headphones that leave: the speakers are the default first.
        assert!(!goes_on(true, false, false));
    }

    #[test]
    fn only_what_is_never_the_pcs_own_sound_card_has_no_speakers_behind_its_jack() {
        use rodio::cpal::InterfaceType::{Bluetooth, BuiltIn, Hdmi, Unknown, Usb};
        assert!([Bluetooth, Usb, Hdmi].into_iter().all(|interface| !may_have_speakers(interface)));
        // Many laptops' sound cards say a bus cpal doesn't know.
        assert!([BuiltIn, Unknown].into_iter().all(may_have_speakers));
    }

    #[test]
    fn an_error_said_without_a_pause_is_one_line_a_second() {
        let start = Instant::now();
        let mut line = Line::default();
        let written = (0..30_000).filter(|tenth| line.due(start + Duration::from_micros(100) * *tenth)).count();
        assert_eq!(written, 3);
    }

    #[test]
    fn dropping_the_null_output_stops_its_thread() {
        let out = Null::open();
        let stop = out.stop.clone();
        drop(out);
        assert!(stop.load(Ordering::Relaxed));
    }
}
