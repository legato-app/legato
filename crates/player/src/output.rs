//! Where the engine's sound goes: the default output device. The smoke test's build (feature `null-output`, src-tauri
//! `e2e`) has no device at all: a thread drains the mixer at the pace of a real one, so a song still decodes, goes through
//! the live chain and moves its position, on a CI runner without a sound card and silently on a dev PC. No other build
//! takes that path.

use anyhow::Result;
use rodio::mixer::{Mixer, mixer};
use rodio::{ChannelCount, DeviceSinkBuilder, MixerDeviceSink, SampleRate};
use std::num::NonZero;
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

const CHANNELS: ChannelCount = NonZero::new(2).unwrap();
const RATE: SampleRate = NonZero::new(44_100).unwrap();
/// One round of the null output: 20 ms of audio.
const ROUND: Duration = Duration::from_millis(20);
const ROUND_SAMPLES: usize = 882 * 2;

/// The mixer the engine plays into.
pub enum Output {
    /// With the flag its stream raises once its device is gone.
    Device(MixerDeviceSink, Arc<AtomicBool>),
    Null(Null),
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
        let builder = match name.and_then(find) {
            Some(device) => DeviceSinkBuilder::from_device(device),
            None => DeviceSinkBuilder::from_default_device(),
        };
        let lost = Arc::new(AtomicBool::new(false));
        let flag = lost.clone();
        let heard = move |error: rodio::cpal::Error| {
            eprintln!("audio stream error: {error}");
            if ends(error.kind()) {
                flag.store(true, Ordering::Relaxed);
            }
        };
        match builder.and_then(|b| b.with_error_callback(heard).open_stream()) {
            Ok(sink) => Ok(Self::Device(sink, lost)),
            Err(e) if name.is_some_and(|name| find(name).is_some()) => Err(e.into()),
            // rodio's own last resorts: the default's other formats, then any other device. Not told when it goes.
            Err(_) => Ok(Self::Device(DeviceSinkBuilder::open_default_sink()?, Arc::default())),
        }
    }

    /// Its device is gone: this stream plays nothing more, another must be opened.
    pub fn lost(&self) -> bool {
        match self {
            Self::Device(_, lost) => lost.load(Ordering::Relaxed),
            Self::Null(null) => null.stop.load(Ordering::Relaxed),
        }
    }

    /// What its mixer plays in.
    pub fn format(&self) -> (ChannelCount, SampleRate) {
        match self {
            Self::Device(device, _) => (device.config().channel_count(), device.config().sample_rate()),
            Self::Null(null) => null.format,
        }
    }

    pub fn mixer(&self) -> &Mixer {
        match self {
            Self::Device(device, _) => device.mixer(),
            Self::Null(null) => &null.mixer,
        }
    }
}

/// Does this stream error end it for good? Android ends the stream each time the sound moves (headphones, Bluetooth), and
/// a device can leave anywhere. Windows never says so here: `unplug.rs` (src-tauri) does, once the interface was told to pause.
fn ends(error: rodio::cpal::ErrorKind) -> bool {
    use rodio::cpal::ErrorKind::{DeviceNotAvailable, StreamInvalidated};
    cfg!(not(windows)) && (error == DeviceNotAvailable || (cfg!(target_os = "android") && error == StreamInvalidated))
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
        Self { mixer, format: (CHANNELS, RATE), stop }
    }

    /// One the test drains itself, sample by sample, in the format it picks.
    #[cfg(test)]
    pub fn by_hand(channels: ChannelCount, rate: SampleRate) -> (Self, rodio::mixer::MixerSource) {
        let (mixer, source) = mixer(channels, rate);
        (Self { mixer, format: (channels, rate), stop: Arc::default() }, source)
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
    fn dropping_the_null_output_stops_its_thread() {
        let out = Null::open();
        let stop = out.stop.clone();
        drop(out);
        assert!(stop.load(Ordering::Relaxed));
    }
}
