//! A rodio source played through the live processing chain (`music-dsp`): frames pulled from the decoder, through the
//! Live Editor's speed / tempo / pitch stage and effects, then Volume normalisation and the limiter, handed out sample by
//! sample. One per queued file; all share the player's `Control`, which also gets the song position (song time:
//! with a speed change, rodio's own count of samples played would be wrong).

use music_dsp::{Chain, Control, Effects, Known, Processor, TimeStage};
use rodio::conversions::{ChannelCountConverter, SampleRateConverter};
use rodio::source::SeekError;
use rodio::{ChannelCount, SampleRate, Source};
use std::iter::Fuse;
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// Frames per block: ~5 ms at 48 kHz, small enough that settings feel instant.
const BLOCK: usize = 256;
/// Frames read from the decoder at a time when the time stage wants more.
const FEED: usize = 1024;

/// How loud the file is, when the engine knows: it may learn it after the file was queued, or while it plays.
pub type FileLoudness = Arc<Mutex<Option<Known>>>;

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
    loudness: FileLoudness,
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
            loudness: FileLoudness::default(),
        }
    }

    /// How loud the file is, for Volume normalisation: read block by block, the first answer kept (`Processor::expect`).
    pub fn normalised(mut self, loudness: FileLoudness) -> Self {
        self.loudness = loudness;
        self
    }

    /// How loud its source's songs usually are, LUFS, for a file nobody knows. None: not known either.
    pub fn usually(mut self, lufs: Option<f32>) -> Self {
        if let Some(lufs) = lufs {
            self.proc.usually(lufs);
        }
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
        got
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
        // Never waited for: held by the engine, it is read at the next block.
        if let Some(known) = self.loudness.try_lock().ok().and_then(|known| *known) {
            self.proc.expect(known);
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
        // Decoders keep one format per file: the whole rest is one span. The next song's format: `Fitted`.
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

/// A song in the output's own rate and channels. rodio's queue passes on the playing song's endless span, so the mixer
/// kept the first song's format for all those after it (Dec 2026: a 48 kHz file after a 44.1 kHz one played too low and
/// too slow, a mono one an octave up): every song enters the queue in the one format it never has to look at again.
pub struct Fitted<S: Source> {
    /// Until its first sample: the converter reads ahead, which is the sound thread's to do, once this song's turn comes.
    waiting: Option<S>,
    playing: Option<ChannelCountConverter<SampleRateConverter<Fuse<S>>>>,
    channels: ChannelCount,
    rate: SampleRate,
    duration: Option<Duration>,
}

impl<S: Source> Fitted<S> {
    pub fn new(song: S, (channels, rate): (ChannelCount, SampleRate)) -> Self {
        Self { duration: song.total_duration(), waiting: Some(song), playing: None, channels, rate }
    }
}

impl<S: Source> Iterator for Fitted<S> {
    type Item = f32;

    #[inline]
    fn next(&mut self) -> Option<f32> {
        if let Some(song) = self.waiting.take() {
            let (channels, rate) = (song.channels(), song.sample_rate());
            self.playing = Some(ChannelCountConverter::new(SampleRateConverter::new(song.fuse(), rate, self.rate, channels), channels, self.channels));
        }
        self.playing.as_mut()?.next()
    }
}

impl<S: Source> Source for Fitted<S> {
    fn current_span_len(&self) -> Option<usize> {
        None
    }

    fn channels(&self) -> ChannelCount {
        self.channels
    }

    fn sample_rate(&self) -> SampleRate {
        self.rate
    }

    fn total_duration(&self) -> Option<Duration> {
        self.duration
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use music_dsp::Live as Settings;
    use music_dsp::loudness::Integrated;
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
    fn normalised_the_level_changes() {
        let control = Arc::new(Control::default());
        control.set(Settings { adaptive: true, target_lufs: -30.0, ..Settings::default() });
        let a: f32 = source(48_000 * 2 * 4).map(|x| x * x).sum();
        let b: f32 = Live::new(source(48_000 * 2 * 4), control).map(|x| x * x).sum();
        assert!(b < a * 0.8, "{b} vs {a}");
    }

    /// Volume normalisation's definition of done: `secs` of a 1 kHz tone at `lufs`, what plays of it in tenths of a second, LUFS.
    /// `known`: the tenth its loudness is learned at.
    fn played(lufs: f32, secs: usize, known: Option<usize>) -> Vec<f32> {
        let tone = |i: usize| ((i / 2) as f32 * 1_000.0 * std::f32::consts::TAU / 48_000.0).sin();
        let mut meter = Integrated::new(48_000, 2);
        (0..48_000 * 2 * 2).for_each(|i| meter.push(tone(i)));
        let amp = 10f32.powf((lufs - meter.result().lufs.unwrap()) / 20.0);
        let data: Vec<f32> = (0..48_000 * 2 * secs).map(|i| tone(i) * amp).collect();
        let power: f32 = data.iter().map(|x| x * x).sum::<f32>() / data.len() as f32;
        let control = Arc::new(Control::default());
        control.set(Settings { adaptive: true, target_lufs: -14.0, ..Settings::default() });
        let loudness = FileLoudness::default();
        let mut live = Live::new(SamplesBuffer::new(NonZero::new(2).unwrap(), NonZero::new(48_000).unwrap(), data), control).normalised(loudness.clone());
        (0..secs * 10)
            .map(|tenth| {
                if known == Some(tenth) {
                    *loudness.lock().unwrap() = Some(Known { lufs, peak: Some(amp) });
                }
                let part: f32 = live.by_ref().take(9_600).map(|x| x * x).sum::<f32>() / 9_600.0;
                lufs + 10.0 * (part / power).log10()
            })
            .collect()
    }

    #[test]
    fn songs_whose_loudness_is_known_are_equally_loud_from_the_first_tenth_to_the_last() {
        for lufs in [-7.0, -9.0, -14.0, -20.0, -25.0] {
            for level in played(lufs, 6, Some(0)) {
                assert!((level + 14.0).abs() < 0.1, "{lufs}: {level}");
            }
        }
    }

    #[test]
    fn songs_nothing_is_known_of_are_near_the_level_in_seconds_and_dont_move_audibly_after() {
        for (lufs, near) in [(-7.0, 1.5), (-8.0, 1.5), (-11.0, 0.2), (-14.0, 2.5)] {
            let level = played(lufs, 20, None);
            assert!((level[30] + 14.0).abs() < near, "{lufs}: {}", level[30]);
            assert!(level[40..].windows(11).all(|w| (w[10] - w[0]).abs() < 0.55), "{lufs}");
        }
        // Learned 1.5 s in, a file played cold: there in the first seconds.
        for lufs in [-7.0, -20.0] {
            let level = played(lufs, 8, Some(15));
            assert!(level[50..].iter().all(|l| (l + 14.0).abs() < 0.3), "{lufs}: {}", level[50]);
        }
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

    #[test]
    fn a_song_shorter_than_what_the_converter_reads_ahead_ends_and_lets_the_next_one_in() {
        let nz = |n: u16| ChannelCount::new(n).unwrap();
        for (from, to) in [(8_000, 48_000), (44_100, 48_000), (96_000, 44_100), (48_000, 48_000)] {
            for (song, output) in [(1, 2), (2, 2), (2, 6), (6, 2)] {
                for frames in 0..5u16 {
                    let samples = rodio::buffer::SamplesBuffer::new(nz(song), SampleRate::new(from).unwrap(), vec![0.5; (frames * song) as usize]);
                    let mut fitted = Fitted::new(samples, (nz(output), SampleRate::new(to).unwrap()));
                    let heard = fitted.by_ref().take(10_000).count();
                    let case = format!("{frames} frames, {song} channels at {from} Hz to {output} at {to}: {heard}");
                    assert_eq!(heard % output as usize, 0, "{case}");
                    let whole = f32::from(frames) * to as f32 / from as f32;
                    assert!((heard as f32 / f32::from(output) - whole).abs() <= (to as f32 / from as f32).max(1.0), "{case}");
                    assert_eq!(fitted.next(), None, "{case}");
                }
            }
        }
    }
}
