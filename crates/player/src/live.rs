//! A rodio source played through the live processing chain (`music-dsp`): frames pulled from the decoder, through the
//! Live Editor's speed / tempo / pitch stage and effects, then Adaptive Sound and the limiter, handed out sample by
//! sample. One per queued file; all share the player's `Control`, which also gets the song position (song time:
//! with a speed change, rodio's own count of samples played would be wrong).

use music_dsp::{Chain, Control, Effects, Processor, TimeStage};
use rodio::source::SeekError;
use rodio::{ChannelCount, SampleRate, Source};
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Frames per block: ~5 ms at 48 kHz, small enough that settings feel instant.
const BLOCK: usize = 256;
/// Frames read from the decoder at a time when the time stage wants more.
const FEED: usize = 1024;
/// A levelling gain that changes while the file plays: time constant of its glide (most of the way in 0.5 s).
const GLIDE_S: f32 = 0.15;

/// What the engine knows of one file's level, shared with its source while it plays (f32 bits; NaN = unknown).
#[derive(Debug)]
pub struct FileLevel {
    /// Volume levelling's multiplier (1 = off or unknown); the engine may change it while the file plays.
    factor: AtomicU32,
    /// The file's loudness as it reaches Adaptive Sound (after the levelling), LUFS: its head start.
    loudness: AtomicU32,
}

impl FileLevel {
    pub fn new(factor: f32, loudness: Option<f32>) -> Self {
        Self { factor: AtomicU32::new(factor.to_bits()), loudness: AtomicU32::new(loudness.unwrap_or(f32::NAN).to_bits()) }
    }

    pub fn factor(&self) -> f32 {
        f32::from_bits(self.factor.load(Ordering::Relaxed))
    }

    pub fn loudness(&self) -> Option<f32> {
        Some(f32::from_bits(self.loudness.load(Ordering::Relaxed))).filter(|l| l.is_finite())
    }

    pub fn set(&self, factor: f32, loudness: Option<f32>) {
        self.factor.store(factor.to_bits(), Ordering::Relaxed);
        self.loudness.store(loudness.unwrap_or(f32::NAN).to_bits(), Ordering::Relaxed);
    }
}

/// A decoder that may panic on a broken file. It plays on the sound thread, which a panic would end (no sound until the
/// app starts again): here it ends this song alone, `words` said where the engine looks.
pub struct Guarded<S> {
    inner: S,
    broken: bool,
    failed: Arc<Mutex<Option<String>>>,
    words: String,
}

impl<S: Source> Guarded<S> {
    pub fn new(inner: S, failed: Arc<Mutex<Option<String>>>, words: String) -> Self {
        Self { inner, broken: false, failed, words }
    }

    /// `decode`'s answer, None once the decoder has panicked: it is never called again.
    fn run<T>(&mut self, decode: impl FnOnce(&mut S) -> T) -> Option<T> {
        if self.broken {
            return None;
        }
        let done = crate::contained(|| Ok(decode(&mut self.inner))).ok();
        if done.is_none() {
            self.broken = true;
            *self.failed.lock().unwrap() = Some(std::mem::take(&mut self.words));
        }
        done
    }
}

impl<S: Source> Iterator for Guarded<S> {
    type Item = f32;

    #[inline]
    fn next(&mut self) -> Option<f32> {
        self.run(Iterator::next).flatten()
    }
}

impl<S: Source> Source for Guarded<S> {
    fn current_span_len(&self) -> Option<usize> {
        self.inner.current_span_len()
    }

    fn channels(&self) -> ChannelCount {
        self.inner.channels()
    }

    fn sample_rate(&self) -> SampleRate {
        self.inner.sample_rate()
    }

    fn total_duration(&self) -> Option<Duration> {
        self.inner.total_duration()
    }

    fn try_seek(&mut self, pos: Duration) -> Result<(), SeekError> {
        // Broken: the song ends at its next sample, which says more than a failed seek.
        self.run(|inner| inner.try_seek(pos)).unwrap_or(Ok(()))
    }
}

pub struct Live<S: Source> {
    inner: S,
    proc: Processor,
    chain: Chain,
    stage: TimeStage,
    effects: Effects,
    effects_seen: u64,
    control: Arc<Control>,
    buf: Vec<f32>,
    feed: Vec<f32>,
    pos: usize,
    /// Decoder frames read so far (song time).
    read: u64,
    channels: ChannelCount,
    rate: SampleRate,
    /// Volume levelling: the engine's multiplier for this file and its loudness, and the multiplier applied to the last
    /// block (None before the first: the song starts at its level, no glide from 1).
    level: Option<Arc<FileLevel>>,
    gain: Option<f32>,
}

impl<S: Source> Live<S> {
    pub fn new(inner: S, control: Arc<Control>) -> Self {
        let (channels, rate) = (inner.channels(), inner.sample_rate());
        let ch = channels.get() as usize;
        Self {
            proc: Processor::new(rate.get(), ch),
            chain: Chain::new(rate.get()),
            stage: TimeStage::new(rate.get(), ch),
            effects: control.effects(),
            effects_seen: 0,
            inner,
            control,
            buf: Vec::with_capacity(BLOCK * 8),
            feed: Vec::with_capacity(FEED * 8),
            pos: 0,
            read: 0,
            channels,
            rate,
            level: None,
            gain: None,
        }
    }

    /// Volume levelling: decoded samples times `level`'s factor (the engine may change it while the file plays); its
    /// loudness, when known, is Adaptive Sound's head start.
    pub fn levelled(mut self, level: Arc<FileLevel>) -> Self {
        self.level = Some(level);
        self
    }

    /// Up to `frames` frames from the decoder into `out`; fewer = it ended.
    fn read(&mut self, frames: usize, out: &mut Vec<f32>) -> usize {
        let want = frames * self.proc.channels();
        let start = out.len();
        while out.len() - start < want {
            match self.inner.next() {
                Some(x) => out.push(x),
                None => break,
            }
        }
        let got = (out.len() - start) / self.proc.channels();
        self.read += got as u64;
        self.level_up(&mut out[start..], got);
        got
    }

    /// Levelling gain on fresh decoder samples. A change glides (eased per block, ramped within it): no click.
    fn level_up(&mut self, samples: &mut [f32], frames: usize) {
        let Some(level) = &self.level else { return };
        let target = level.factor();
        let from = *self.gain.get_or_insert(target);
        let to = if (target - from).abs() < 1e-4 { target } else { from + (target - from) * (1.0 - (-(frames as f32) / (GLIDE_S * self.rate.get() as f32)).exp()) };
        self.gain = Some(to);
        if from == 1.0 && to == 1.0 {
            return;
        }
        let ch = self.proc.channels();
        let step = (to - from) / frames.max(1) as f32;
        for (i, frame) in samples.chunks_mut(ch).enumerate() {
            let g = from + step * i as f32;
            frame.iter_mut().for_each(|x| *x *= g);
        }
    }

    fn refill(&mut self) -> bool {
        if let Some((v, e)) = self.control.newer_effects(self.effects_seen) {
            self.effects_seen = v;
            self.proc.set_edited(!e.neutral());
            self.effects = e;
        }
        let ch = self.proc.channels();
        let mut buf = std::mem::take(&mut self.buf);
        buf.clear();
        self.pos = 0;
        let (time, pitch) = self.effects.rates();
        if self.stage.idle() && (time, pitch) == (1.0, 1.0) {
            self.read(BLOCK, &mut buf);
        } else {
            let mut feed = std::mem::take(&mut self.feed);
            let mut made = 0;
            while made < BLOCK {
                made += self.stage.pull(&mut buf, BLOCK - made, time, pitch);
                if made >= BLOCK || !self.stage.hungry() {
                    break;
                }
                feed.clear();
                if self.read(FEED, &mut feed) == 0 {
                    self.stage.finish();
                } else {
                    self.stage.push(&feed);
                }
            }
            self.feed = feed;
        }
        // Whole frames only; a ragged end (rare) goes out as is.
        let whole = buf.len() / ch * ch;
        let (frames, _) = buf.split_at_mut(whole);
        self.chain.process(frames, ch, &self.effects);
        if let Some(loudness) = self.level.as_ref().and_then(|level| level.loudness()) {
            self.proc.expect(loudness);
        }
        self.proc.process(frames, &self.control);
        self.buf = buf;
        let heard = (self.read as f64 - self.stage.latency()).max(0.0);
        self.control.set_position_ms((heard * 1000.0 / self.rate.get() as f64) as u64);
        !self.buf.is_empty()
    }
}

impl<S: Source> Iterator for Live<S> {
    type Item = f32;

    #[inline]
    fn next(&mut self) -> Option<f32> {
        if self.pos == self.buf.len() && !self.refill() {
            return None;
        }
        let x = self.buf[self.pos];
        self.pos += 1;
        Some(x)
    }
}

impl<S: Source> Source for Live<S> {
    fn current_span_len(&self) -> Option<usize> {
        // Decoders keep one format per file: the whole rest is one span.
        None
    }

    fn channels(&self) -> ChannelCount {
        self.channels
    }

    fn sample_rate(&self) -> SampleRate {
        self.rate
    }

    fn total_duration(&self) -> Option<Duration> {
        self.inner.total_duration()
    }

    /// `pos` is song time.
    fn try_seek(&mut self, pos: Duration) -> Result<(), SeekError> {
        self.inner.try_seek(pos)?;
        // Asked in the middle of a frame: silence for its other channels, or left and right would change sides.
        let due = (self.buf.len() - self.pos) % self.proc.channels();
        self.buf.clear();
        self.buf.resize(due, 0.0);
        self.pos = 0;
        self.read = (pos.as_secs_f64() * self.rate.get() as f64) as u64;
        self.stage = TimeStage::new(self.rate.get(), self.proc.channels());
        self.chain.reset();
        self.proc.reset();
        self.control.set_position_ms(pos.as_millis() as u64);
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use music_dsp::Live as Settings;
    use rodio::buffer::SamplesBuffer;
    use std::num::NonZero;

    fn source(n: usize) -> SamplesBuffer {
        let data: Vec<f32> = (0..n).map(|i| ((i / 2) as f32 * 0.01).sin() * 0.5).collect();
        SamplesBuffer::new(NonZero::new(2).unwrap(), NonZero::new(48_000).unwrap(), data)
    }

    #[test]
    fn passes_every_sample_through_untouched_when_off() {
        let control = Arc::new(Control::default());
        let a: Vec<f32> = source(10_001 * 2).collect();
        let b: Vec<f32> = Live::new(source(10_001 * 2), control.clone()).collect();
        assert_eq!(a, b);
        assert!(control.levels().peak > 0.4);
    }

    #[test]
    fn adaptive_sound_changes_the_level() {
        let control = Arc::new(Control::default());
        control.set(Settings { adaptive: true, target_lufs: -30.0, ..Settings::default() });
        let a: f32 = source(48_000 * 2 * 4).map(|x| x * x).sum();
        let b: f32 = Live::new(source(48_000 * 2 * 4), control).map(|x| x * x).sum();
        assert!(b < a * 0.8, "{b} vs {a}");
    }

    #[test]
    fn levelled_from_the_first_sample_then_gliding_to_a_new_gain() {
        let a: Vec<f32> = source(48_000 * 2).collect();
        let level = Arc::new(FileLevel::new(0.5, None));
        let mut live = Live::new(source(48_000 * 2), Arc::new(Control::default())).levelled(level.clone());
        let first: Vec<f32> = live.by_ref().take(4_800 * 2).collect();
        assert!(first.iter().zip(&a).all(|(b, a)| (b - a * 0.5).abs() < 1e-6));
        level.set(1.0, None);
        let rest: Vec<f32> = live.collect();
        let a = &a[4_800 * 2..];
        assert_eq!(rest.len(), a.len());
        // No jump: the next 5 ms still near half; 0.8 s later, all the way.
        assert!(rest[..480].iter().zip(a).all(|(b, a)| (b - a * 0.5).abs() < 0.01));
        assert!(rest[rest.len() - 4_800..].iter().zip(&a[a.len() - 4_800..]).all(|(b, a)| (b - a).abs() < 1e-3));
    }

    #[test]
    fn a_seek_between_the_left_and_the_right_sample_never_swaps_them() {
        let data: Vec<f32> = (0..48_000).map(|i| if i % 2 == 0 { 0.5 } else { -0.5 }).collect();
        let source = SamplesBuffer::new(NonZero::new(2).unwrap(), NonZero::new(44_100).unwrap(), data);
        let mut live = Live::new(source, Arc::new(Control::default()));
        // 5 ms of 44.1 kHz stereo, where the sound thread looks for a seek: an odd count.
        assert_eq!(live.by_ref().take(441).count(), 441);
        // Twice without a sample between them: two seeks of a paused song.
        live.try_seek(Duration::from_millis(100)).unwrap();
        live.try_seek(Duration::from_millis(200)).unwrap();
        // The right side is due: never the left one's sound there.
        let rest: Vec<f32> = live.take(1_000).collect();
        assert!(rest.iter().enumerate().all(|(i, x)| if i % 2 == 0 { *x <= 0.0 } else { *x > 0.0 }), "{:?}", &rest[..4]);
    }

    #[test]
    fn slowed_plays_longer_and_reports_song_time() {
        let control = Arc::new(Control::default());
        control.set_effects(Effects { speed: 0.8, ..Effects::default() });
        let out: Vec<f32> = Live::new(source(48_000 * 2), control.clone()).collect();
        let ratio = out.len() as f32 / (48_000 * 2) as f32;
        assert!((ratio - 1.25).abs() < 0.02, "{ratio}");
        // All of one second of song played: position near 1000 ms, not 1250.
        assert!((control.position_ms() as i64 - 1_000).abs() < 30, "{}", control.position_ms());
    }
}
