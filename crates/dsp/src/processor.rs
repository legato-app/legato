//! The chain one source plays through: meter, Volume normalisation's gain, peak limiter. Blocks of interleaved frames.
//!
//! Volume normalisation (docs/notes/ideas/volume.md; the owner: the song as it is, only its volume steadied at the chosen
//! level): ONE gain per song, `target - the song's loudness`. Known before it plays (`expect`: its tags, its server, a
//! measure): that gain from its first sample to its last, nothing moves. Unknown: measured as it plays, from a cautious
//! guess; settled in the first seconds, then too slow to be heard as a move. No compression, no EQ. A peak limiter right after
//! keeps a boosted song from clipping, and a boost stops where the limiter would be heard.

use crate::control::{Control, Levels, Live};
use crate::{Meter, db_to_gain, gain_to_db};

const MAX_CUT_DB: f32 = -24.0;
const MAX_BOOST_DB: f32 = 12.0;
/// A boost may push the song's highest peak this far over full scale, for the limiter to take down: more would be heard
/// on every drum hit.
const LIMITED_DB: f32 = 6.0;
/// The most a song whose peak isn't known is raised. Twin: live.js `MAX_BOOST`.
const BOOST_UNKNOWN_DB: f32 = 9.0;
/// A song nothing is known of starts on a guess: how loud its source's songs usually are (`usually`), else a commercial
/// master. The guess counts as `USUAL_S` of the song heard, less once the song is heard louder. Twins of all below: live.js.
const USUAL_LUFS: f32 = -11.0;
const USUAL_S: f32 = 2.0;
const USUAL_LOUD_S: f32 = 0.3;
/// Such a song isn't raised over its own volume before this much of it is heard, seconds: a quiet start is most often an
/// intro.
const NO_BOOST_S: f32 = 10.0;
/// It is at least as loud as its loudest 3 s less this, dB: what came before a chorus no longer hides it.
/// Forgotten slowly, dB a second: one loud jingle doesn't keep a station low.
const CHORUS_DB: f32 = 2.0;
const CHORUS_FADE: f32 = 0.05;
/// Gain time constant in the first `START_S` of music (and after the setting moved), seconds; then a pace too slow to be
/// heard as a move, dB a second.
const GLIDE_S: f32 = 0.3;
const START_S: f32 = 3.0;
const RISE: f32 = 0.3;
const FALL: f32 = 0.5;
/// Heard this far over the level, it comes down faster: the loud part is what is noticed.
const TOO_LOUD_DB: f32 = 2.0;
const FALL_LOUD: f32 = 2.0;
/// BS.1770 gates: blocks under -70 LUFS, or 10 dB under what was heard so far, don't count. Twin: live.js `gate`.
const ABSOLUTE_GATE_LUFS: f32 = -70.0;
const RELATIVE_GATE_DB: f32 = 10.0;
/// The momentary loudness is taken into the song's this often, seconds.
const BLOCK_S: f32 = 0.1;
const CEILING: f32 = 0.97;
/// Limiter release, seconds.
const RELEASE_S: f32 = 0.12;
/// Levels sent this often, seconds.
const REPORT_S: f32 = 0.02;
/// Frames per gain step (the target is worked out once per step).
const STEP_FRAMES: usize = 256;

/// How loud a song is known to be before it plays: LUFS, and its peak (1.0 = full scale) when that is known too.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct Known {
    pub lufs: f32,
    pub peak: Option<f32>,
}

impl Known {
    /// The song's gain to `target` LUFS, dB.
    pub fn gain_db(self, target: f32) -> f32 {
        let most = self.peak.map_or(BOOST_UNKNOWN_DB, |peak| (LIMITED_DB - gain_to_db(peak)).clamp(0.0, MAX_BOOST_DB));
        (target - self.lufs).clamp(MAX_CUT_DB, most)
    }
}

#[derive(Debug, Clone)]
pub struct Processor {
    channels: usize,
    rate: u32,
    meter: Meter,
    live: Live,
    seen: u64,
    /// The normalisation gain now, dB.
    gain_db: f32,
    /// Seconds of music left during which the gain glides instead of creeping.
    hurry: f32,
    /// Nothing heard yet: the gain lands where it belongs at once.
    fresh: bool,
    /// Something went out, silence included: from here a gain that lands is ramped over one step, no click.
    begun: bool,
    /// How loud the song is known to be (`expect`): its gain is fixed from there.
    known: Option<Known>,
    /// How loud this source's songs usually are, LUFS.
    usual: f32,
    /// The song's loudest 3 s so far, LUFS.
    loudest: f32,
    /// The song's loudness so far: momentary mean squares of the blocks that passed the gates, summed, and how many.
    gated: f64,
    blocks: u32,
    since_block: usize,
    block_frames: usize,
    /// Limiter gain now, 0..1.
    limit: f32,
    /// Live Editor effects run before: they may push peaks over, limiter always on.
    edited: bool,
    release: f32,
    since_report: usize,
    report_every: usize,
}

impl Processor {
    pub fn new(rate: u32, channels: usize) -> Self {
        let r = rate as f32;
        Self {
            channels: channels.max(1),
            rate,
            meter: Meter::new(r, channels.max(1)),
            live: Live::default(),
            seen: 0,
            gain_db: 0.0,
            hurry: START_S,
            fresh: true,
            begun: false,
            known: None,
            usual: USUAL_LUFS,
            loudest: -120.0,
            gated: 0.0,
            blocks: 0,
            since_block: 0,
            block_frames: (BLOCK_S * r) as usize,
            limit: 1.0,
            edited: false,
            release: 1.0 - (-1.0 / (RELEASE_S * r)).exp(),
            since_report: 0,
            report_every: (REPORT_S * r) as usize,
        }
    }

    pub fn channels(&self) -> usize {
        self.channels
    }

    /// The song's integrated loudness so far, LUFS; None before any block passed the gates.
    pub fn integrated_lufs(&self) -> Option<f32> {
        (self.blocks > 0).then(|| lufs(self.gated / self.blocks as f64))
    }

    /// How loud the song is, learned before it plays or a moment in. The first answer stays: a song has one gain.
    pub fn expect(&mut self, known: Known) {
        if self.known.is_some() || !known.lufs.is_finite() || known.lufs <= ABSOLUTE_GATE_LUFS {
            return;
        }
        self.known = Some(known);
        if self.blocks == 0 {
            self.fresh = true;
        } else if self.hurry > 0.0 {
            self.hurry = START_S;
        }
    }

    /// How loud this source's songs usually are, LUFS: where a song nobody knows starts.
    pub fn usually(&mut self, lufs: f32) {
        self.usual = if lufs.is_finite() { lufs.clamp(-30.0, -5.0) } else { USUAL_LUFS };
    }

    /// What plays now passes the gates: the song itself, not a silence, a break or its fade out.
    fn counts(&self) -> bool {
        let m = self.meter.momentary_lufs();
        m > ABSOLUTE_GATE_LUFS && self.integrated_lufs().is_none_or(|i| m > i - RELATIVE_GATE_DB)
    }

    /// One block's momentary loudness into the song's, if it passes the gates.
    fn gate(&mut self) {
        if self.counts() {
            self.gated += power(self.meter.momentary_lufs());
            self.blocks += 1;
        }
        self.loudest -= CHORUS_FADE * BLOCK_S;
        if self.meter.short_full() {
            self.loudest = self.loudest.max(self.meter.short_lufs());
        }
    }

    /// Where the gain wants to go now.
    fn wanted_db(&self) -> f32 {
        if !self.live.adaptive {
            return 0.0;
        }
        let target = self.live.target_lufs;
        if let Some(known) = self.known {
            return known.gain_db(target);
        }
        let gain = Known { lufs: self.guess(), peak: None }.gain_db(target);
        if self.heard_s() < NO_BOOST_S { gain.min(0.0) } else { gain }
    }

    /// Seconds of the song that passed the gates.
    fn heard_s(&self) -> f32 {
        self.blocks as f32 * BLOCK_S
    }

    /// How loud an unknown song is taken to be, LUFS: the usual and what was heard, weighed by time, in dB.
    fn guess(&self) -> f32 {
        let heard = self.integrated_lufs().unwrap_or(self.usual);
        let weight = if heard > self.usual { USUAL_LOUD_S } else { USUAL_S };
        ((self.usual * weight + heard * self.heard_s()) / (weight + self.heard_s())).max(self.loudest - CHORUS_DB)
    }

    /// The gain `span` seconds on.
    fn steer(&mut self, span: f32) {
        let want = self.wanted_db();
        let on = self.live.adaptive;
        if self.fresh || (!on && self.hurry == 0.0) {
            self.gain_db = want;
            if !on {
                self.hurry = 0.0;
            }
        // The app fading an unknown song out: hold (2026-10-28: the gain rose under the fade out).
        } else if !(on && self.live.ending && self.known.is_none()) {
            let left = want - self.gain_db;
            // Never raised in a silence or a break: what follows would come back louder.
            let rise = if self.counts() { RISE } else { 0.0 };
            let too_loud = self.known.is_none() && self.meter.momentary_lufs() + self.gain_db > self.live.target_lufs + TOO_LOUD_DB;
            let fall = if too_loud { FALL_LOUD } else { FALL };
            self.gain_db += if self.hurry > 0.0 { left * (1.0 - (-span / GLIDE_S).exp()) } else { left.clamp(-fall * span, rise * span) };
        }
        self.fresh = false;
        // Silence before the music doesn't use up the first seconds.
        if !on || self.meter.momentary_lufs() > ABSOLUTE_GATE_LUFS {
            self.hurry = (self.hurry - span).max(0.0);
        }
    }

    /// Effects before this stage (Live Editor): a bass boost can clip with no gain from here.
    pub fn set_edited(&mut self, edited: bool) {
        self.edited = edited;
    }

    /// Processes `block` (whole interleaved frames) in place.
    pub fn process(&mut self, block: &mut [f32], control: &Control) {
        if let Some((v, live)) = control.newer(self.seen) {
            self.seen = v;
            // The setting moved: heard now, not at the unnoticed pace.
            if (live.adaptive, live.target_lufs) != (self.live.adaptive, self.live.target_lufs) {
                self.hurry = START_S;
            }
            self.live = live;
        }
        let step = STEP_FRAMES * self.channels;
        for part in block.chunks_mut(step) {
            self.run(part, control);
        }
        // As heard: after the gain and the limiter. One atomic read when nobody listens.
        control.tap().push(block, self.channels, self.rate);
    }

    fn run(&mut self, block: &mut [f32], control: &Control) {
        // Loudness windows move over 400 ms and more: the gain is worked out once per step (~5 ms), not per frame (2 logs,
        // a pow), and interpolated over its frames.
        let frames = block.len() / self.channels;
        let before = self.gain_db;
        self.steer(frames as f32 / self.rate as f32);
        // A song starts on its gain, no ramp to it.
        let from = db_to_gain(if std::mem::replace(&mut self.begun, true) { before } else { self.gain_db });
        let step = (db_to_gain(self.gain_db) - from) / frames.max(1) as f32;
        for (i, frame) in block.chunks_exact_mut(self.channels).enumerate() {
            self.meter.frame(frame);
            self.since_block += 1;
            if self.since_block >= self.block_frames {
                self.since_block = 0;
                self.gate();
            }
            let g = from + step * (i + 1) as f32;
            let peak = frame.iter().fold(0f32, |m, x| m.max((x * g).abs()));
            // Limiter, only while boosting or edited (a cut can't clip; untouched otherwise): down at once, back up slowly.
            let need = if (g > 1.0 || self.edited) && peak > CEILING { CEILING / peak } else { 1.0 };
            self.limit = if need < self.limit { need } else { self.limit + (1.0 - self.limit) * self.release };
            let total = g * self.limit;
            frame.iter_mut().for_each(|x| *x *= total);
            self.since_report += 1;
            if self.since_report >= self.report_every {
                self.since_report = 0;
                control.report(Levels { fast: self.meter.fast_lufs(), momentary: self.meter.momentary_lufs(), short: self.meter.short_lufs(), peak: self.meter.peak(), gain: self.gain_db });
            }
        }
    }

    /// After a seek: loudness windows measured again from there; the song's loudness so far and the gain stay.
    pub fn reset(&mut self) {
        self.meter.reset();
        self.limit = 1.0;
    }
}

/// LUFS → mean square (BS.1770).
fn power(lufs: f32) -> f64 {
    10f64.powf((lufs as f64 + 0.691) / 10.0)
}

/// Mean square → LUFS (BS.1770), as the meter.
fn lufs(ms: f64) -> f32 {
    if ms <= 1e-12 { -120.0 } else { (-0.691 + 10.0 * ms.log10()) as f32 }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::gain_to_db;

    use crate::test_signal::{rms, stereo_sine};

    fn tone(amp: f32, secs: f32, rate: u32) -> Vec<f32> {
        stereo_sine(1_000.0, amp, secs, rate)
    }

    #[test]
    fn the_visualizer_copy_is_the_sound_as_played_and_only_while_listened_to() {
        let c = Control::default();
        let mut p = Processor::new(44_100, 2);
        let mut quiet = tone(0.5, 0.05, 44_100);
        p.process(&mut quiet, &c);
        let listener = c.tap().listen();
        assert_eq!(listener.head(), 0, "nothing copied before anyone listened");
        let mut out = tone(0.5, 0.05, 44_100);
        p.process(&mut out, &c);
        let (mut l, mut r) = ([0.0; 4], [0.0; 4]);
        listener.latest(&mut l, &mut r);
        let n = out.len();
        assert_eq!((l, r), ([out[n - 8], out[n - 6], out[n - 4], out[n - 2]], [out[n - 7], out[n - 5], out[n - 3], out[n - 1]]));
        assert_eq!((listener.head(), listener.rate()), ((n / 2) as u64, 44_100));
    }

    #[test]
    fn off_leaves_the_sound_alone() {
        let c = Control::default();
        let mut p = Processor::new(48_000, 2);
        // Full scale: the limiter stays out of it too.
        let src = tone(1.0, 1.0, 48_000);
        let mut out = src.clone();
        p.process(&mut out, &c);
        assert_eq!(out, src);
        assert!(c.levels().momentary > -10.0);
    }

    #[test]
    fn edited_songs_never_clip() {
        let c = Control::default();
        let mut p = Processor::new(48_000, 2);
        p.set_edited(true);
        let mut out = tone(1.6, 1.0, 48_000);
        p.process(&mut out, &c);
        assert!(out.iter().all(|x| x.abs() <= CEILING + 1e-4));
    }

    /// A song whose verses are 12 dB under its choruses, 8 s each.
    fn verses_and_choruses(secs: usize) -> Vec<f32> {
        (0..secs / 8).flat_map(|i| tone(if i % 2 == 0 { 0.1 } else { 0.4 }, 8.0, 48_000)).collect()
    }

    #[test]
    fn a_song_keeps_its_quiet_verses_and_loud_choruses() {
        let c = Control::default();
        c.set(Live { adaptive: true, target_lufs: -14.0, ..Live::default() });
        let mut p = Processor::new(48_000, 2);
        let mut out = verses_and_choruses(64);
        p.process(&mut out, &c);
        // The last verse and chorus (48..56 s, 56..64 s), their middles: 12 dB apart at the source, still 12 here.
        let s = 48_000 * 2;
        let (verse, chorus) = (rms(&out[50 * s..54 * s]), rms(&out[58 * s..62 * s]));
        let apart = gain_to_db(chorus / verse);
        assert!((apart - 12.04).abs() < 1.0, "{apart}");
    }

    #[test]
    fn the_gain_hardly_moves_once_the_song_has_started() {
        let c = Control::default();
        c.set(Live { adaptive: true, target_lufs: -14.0, ..Live::default() });
        let mut p = Processor::new(48_000, 2);
        let song = verses_and_choruses(80);
        let (start, rest) = song.split_at(24 * 48_000 * 2);
        p.process(&mut start.to_vec(), &c);
        let (mut low, mut high) = (f32::MAX, f32::MIN);
        for part in rest.chunks(48_000) {
            p.process(&mut part.to_vec(), &c);
            (low, high) = (low.min(p.gain_db), high.max(p.gain_db));
        }
        // Following the last 3 s, it swung about 12 dB with each chorus.
        assert!(high - low < 1.5, "{low}..{high}");
    }

    #[test]
    fn an_unknown_song_comes_closer_the_longer_it_plays() {
        let c = Control::default();
        c.set(Live { adaptive: true, target_lufs: -14.0, ..Live::default() });
        // A usual master is there after a minute; a very quiet one, held back by the first guess, still 2 dB under.
        for (amp, near) in [(0.4, 0.3), (0.1, 2.0)] {
            let mut p = Processor::new(48_000, 2);
            let mut out = tone(amp, 60.0, 48_000);
            p.process(&mut out, &c);
            let heard = p.integrated_lufs().unwrap() + p.gain_db;
            assert!((heard + 14.0).abs() < near, "{amp}: {heard}");
        }
    }

    #[test]
    fn never_clips_while_boosting() {
        let c = Control::default();
        c.set(Live { adaptive: true, target_lufs: -6.0, ..Live::default() });
        let mut p = Processor::new(48_000, 2);
        let mut out = tone(0.9, 10.0, 48_000);
        p.process(&mut out, &c);
        assert!(out.iter().all(|x| x.abs() <= 1.0));
    }

    fn at(target_lufs: f32) -> Control {
        let c = Control::default();
        c.set(Live { adaptive: true, target_lufs, ..Live::default() });
        c
    }

    fn whole(song: &[f32]) -> f32 {
        let mut p = Processor::new(48_000, 2);
        p.process(&mut song.to_vec(), &Control::default());
        p.integrated_lufs().unwrap()
    }

    /// The gain at each tenth of a second of `song`, its loudness known from `known.0` tenths on.
    fn gains(song: &[f32], known: Option<(usize, Known)>, c: &Control) -> Vec<f32> {
        let mut p = Processor::new(48_000, 2);
        song.chunks(9_600)
            .enumerate()
            .map(|(i, part)| {
                if let Some((_, k)) = known.filter(|(from, _)| i >= *from) {
                    p.expect(k);
                }
                p.process(&mut part.to_vec(), c);
                p.gain_db
            })
            .collect()
    }

    fn span(gains: &[f32]) -> f32 {
        gains.iter().fold(f32::MIN, |m, x| m.max(*x)) - gains.iter().fold(f32::MAX, |m, x| m.min(*x))
    }

    /// The most the gain moves in any second.
    fn quickest(gains: &[f32]) -> f32 {
        gains.windows(11).map(|w| (w[10] - w[0]).abs()).fold(0.0, f32::max)
    }

    /// 8 s of a quiet intro (18 dB under), then the song.
    fn quiet_intro() -> Vec<f32> {
        [tone(0.05, 8.0, 48_000), tone(0.4, 12.0, 48_000)].concat()
    }

    #[test]
    fn a_known_song_has_one_gain_from_its_first_sample_to_its_last() {
        for (target, song) in [(-20.0, verses_and_choruses(16)), (-14.0, quiet_intro()), (-11.0, tone(0.8, 5.0, 48_000))] {
            let known = Known { lufs: whole(&song), peak: Some(0.4) };
            let g = gains(&song, Some((0, known)), &at(target));
            assert_eq!(span(&g), 0.0);
            assert!((g[0] + known.lufs - target).abs() < 0.01, "{} for {target}", g[0]);
        }
        // Its very first sample too: no ramp up to it.
        let mut p = Processor::new(48_000, 2);
        p.expect(Known { lufs: -8.0, peak: None });
        let src = tone(0.4, 0.1, 48_000);
        let mut out = src.clone();
        p.process(&mut out, &at(-14.0));
        assert!(out.iter().zip(&src).all(|(o, s)| (o - s * db_to_gain(-6.0)).abs() < 1e-5));
    }

    #[test]
    fn an_unknown_song_settles_then_moves_too_slowly_to_be_heard() {
        for song in [tone(0.45, 40.0, 48_000), tone(0.1, 40.0, 48_000)] {
            let g = gains(&song, None, &at(-14.0));
            assert!(quickest(&g[40..]) <= FALL + 0.01, "{}", quickest(&g[40..]));
        }
        // A chorus far louder than what came before: down faster, never up.
        for song in [quiet_intro(), verses_and_choruses(80)] {
            let g = gains(&song, None, &at(-14.0));
            assert!(quickest(&g[40..]) <= FALL_LOUD + 0.01, "{}", quickest(&g[40..]));
            assert!(g[40..].windows(11).all(|w| w[10] - w[0] <= RISE + 0.01));
        }
        // A usual master: near its level in 3 s. A quiet intro is not brought up.
        for amp in [0.4, 0.3, 0.25] {
            let song = tone(amp, 4.0, 48_000);
            let heard = whole(&song) + gains(&song, None, &at(-14.0))[30];
            assert!((heard + 14.0).abs() < 2.5, "{amp}: {heard}");
        }
        assert!(gains(&quiet_intro(), None, &at(-14.0))[..80].iter().all(|g| *g < 0.5));
    }

    /// Seconds an unknown song plays 3 dB and more over the level, by its loudness each tenth.
    fn too_loud(song: &[f32], levels: impl Fn(usize) -> f32) -> f32 {
        gains(song, None, &at(-14.0)).iter().enumerate().filter(|(i, gain)| levels(*i) + **gain > -11.0).count() as f32 / 10.0
    }

    #[test]
    fn an_unknown_song_is_close_soon_and_its_first_chorus_is_not_far_too_loud_for_long() {
        // 20 dB of range between songs, alone: the quiet one no longer waits for half a minute.
        let quiet = tone(0.12, 30.0, 48_000);
        let heard = whole(&quiet) + *gains(&quiet, None, &at(-14.0)).last().unwrap();
        assert!((heard + 14.0).abs() < 1.5, "{heard}");
        // A quiet minute's start (18 dB under), then the song.
        let (intro, chorus) = (tone(0.05, 10.0, 48_000), tone(0.4, 20.0, 48_000));
        let (low, high) = (whole(&intro), whole(&chorus));
        let long = too_loud(&[intro, chorus].concat(), |i| if i < 100 { low } else { high });
        assert!(long < 6.0, "{long} s");
    }

    #[test]
    fn an_unknown_song_starts_as_its_source_is_usually_loud() {
        for (usual, gain) in [(-9.0, -5.0), (-13.0, -1.0), (-20.0, 0.0), (f32::NAN, -3.0)] {
            let mut p = Processor::new(48_000, 2);
            p.usually(usual);
            p.process(&mut [0.0; 512], &at(-14.0));
            assert!((p.gain_db - gain).abs() < 1e-4, "{usual}: {}", p.gain_db);
        }
    }

    #[test]
    fn a_loudness_learned_late_comes_in_without_a_jump_and_stays() {
        let song = tone(0.1, 60.0, 48_000);
        let known = Known { lufs: whole(&song), peak: Some(0.1) };
        // A second in: reached in the first seconds. Ten seconds in: at the unnoticed pace.
        let soon = gains(&song, Some((10, known)), &at(-14.0));
        assert!((soon[45] + known.lufs + 14.0).abs() < 0.2, "{}", soon[45]);
        let late = gains(&song, Some((100, known)), &at(-14.0));
        assert!(quickest(&late[40..]) <= RISE + 0.01);
        assert!((late[599] + known.lufs + 14.0).abs() < 0.05, "{}", late[599]);
        // A second figure for the song that plays: too late, it has its gain.
        let mut p = Processor::new(48_000, 2);
        p.expect(known);
        p.expect(Known { lufs: -5.0, peak: None });
        assert_eq!(p.known, Some(known));
    }

    #[test]
    fn a_boost_stops_where_the_limiter_would_be_heard() {
        let gain = |lufs, peak| Known { lufs, peak }.gain_db(-14.0);
        // Room above it, or one peak at full scale: the level is reached all the same.
        assert_eq!(gain(-20.0, Some(0.2)), 6.0);
        assert!((gain(-20.0, Some(1.0)) - 6.0).abs() < 1e-3);
        // Further, it would flatten the song: 6 dB over at most, 12 dB in all, 9 when the peak isn't known.
        assert!((gain(-26.0, Some(1.0)) - 6.0).abs() < 1e-3);
        assert_eq!(gain(-40.0, Some(0.01)), 12.0);
        assert_eq!(gain(-40.0, None), 9.0);
        // A cut has no such limit; a peak over full scale never turns a boost into one.
        assert_eq!(gain(-5.0, Some(1.0)), -9.0);
        assert_eq!(gain(-20.0, Some(3.0)), 0.0);
    }

    #[test]
    fn a_quiet_song_with_one_high_peak_reaches_the_level_that_peak_alone_held() {
        let mut song = tone(0.1, 10.0, 48_000);
        let click = 5 * 48_000 * 2;
        song[click..click + 2].fill(1.0);
        let known = Known { lufs: whole(&tone(0.1, 10.0, 48_000)), peak: Some(1.0) };
        let mut p = Processor::new(48_000, 2);
        p.expect(known);
        let mut out = song.clone();
        p.process(&mut out, &at(-14.0));
        assert!(out.iter().all(|x| x.abs() <= CEILING + 1e-4));
        // Half a second either side, at the full +6 dB.
        for around in [click - 48_000, click + 48_000] {
            let gain = gain_to_db(rms(&out[around..around + 9_600]) / rms(&song[around..around + 9_600]));
            assert!((gain - known.gain_db(-14.0)).abs() < 0.1, "{gain}");
        }
    }

    #[test]
    fn switched_off_mid_song_it_is_untouched_again_in_a_few_seconds() {
        let c = at(-14.0);
        let mut p = Processor::new(48_000, 2);
        p.expect(Known { lufs: -8.0, peak: None });
        p.process(&mut tone(0.4, 5.0, 48_000), &c);
        c.set(Live::default());
        p.process(&mut tone(0.4, 3.5, 48_000), &c);
        let src = tone(0.4, 1.0, 48_000);
        let mut out = src.clone();
        p.process(&mut out, &c);
        assert_eq!(out, src);
    }

    #[test]
    fn silence_holds_the_gain() {
        let c = Control::default();
        c.set(Live { adaptive: true, target_lufs: -14.0, ..Live::default() });
        let mut p = Processor::new(48_000, 2);
        let mut quiet = tone(0.1, 10.0, 48_000);
        p.process(&mut quiet, &c);
        let before = p.gain_db;
        let mut silence = vec![0.0; 48_000 * 2 * 5];
        p.process(&mut silence, &c);
        assert!((p.gain_db - before).abs() < 0.5, "{} → {}", before, p.gain_db);
    }

    #[test]
    fn a_songs_own_fade_out_is_not_brought_up() {
        let c = Control::default();
        c.set(Live { adaptive: true, target_lufs: -14.0, ..Live::default() });
        let mut p = Processor::new(48_000, 2);
        let mut body = tone(0.4, 10.0, 48_000);
        p.process(&mut body, &c);
        let before = p.gain_db;
        // Its own fade-out: -6 dB a second for 8 s.
        let mut fade = tone(0.4, 8.0, 48_000);
        for (i, f) in fade.as_chunks_mut::<2>().0.iter_mut().enumerate() {
            let g = db_to_gain(-6.0 * i as f32 / 48_000.0);
            f.iter_mut().for_each(|x| *x *= g);
        }
        p.process(&mut fade, &c);
        // Rose 5 dB before (and the next song started there, loud).
        assert!(p.gain_db - before < 1.5, "{before} → {}", p.gain_db);
    }

    #[test]
    fn the_apps_fade_out_holds_the_gain() {
        let c = Control::default();
        c.set(Live { adaptive: true, target_lufs: -14.0, ..Live::default() });
        let mut p = Processor::new(48_000, 2);
        let mut body = tone(0.4, 10.0, 48_000);
        p.process(&mut body, &c);
        let before = p.gain_db;
        c.set(Live { adaptive: true, target_lufs: -14.0, ending: true });
        // Much quieter yet steady music under the fade: followed if not ending.
        let mut quiet = tone(0.05, 6.0, 48_000);
        p.process(&mut quiet, &c);
        assert!((p.gain_db - before).abs() < 0.01, "{before} → {}", p.gain_db);
    }
}





