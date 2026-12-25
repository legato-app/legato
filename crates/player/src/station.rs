//! A radio station's sound. An MP3 or AAC stream says its format in every frame, and a station may change it midway: a
//! programme of another rate, an advert in mono, another server after a cut. The decoder keeps the first one for good (an
//! MP3 frame of another format is an error it skips, an AAC one plays at the old rate), so the bytes are cut there and a
//! new decoder takes what follows. All of it is handed out in one format: the live chain never sees a change.

use crate::http::Stream;
use crate::live::Fitted;
use anyhow::Result;
use rodio::{ChannelCount, Decoder, SampleRate, Source};
use std::collections::VecDeque;
use std::io::{self, Read, Seek, SeekFrom};
use std::sync::{Arc, Mutex};
use std::time::Duration;

/// What a frame says of its sound.
#[derive(Clone, Copy, Debug, PartialEq)]
struct Format {
    aac: bool,
    rate: usize,
    channels: usize,
}

/// The bytes of a frame that say its format and its length.
const HEADER: usize = 6;
/// Frames in a row that agree before another format is believed: any two bytes can look like a header.
const AGREEING: usize = 3;
/// How far the first frame is looked for. None there: not such a stream (Ogg, FLAC), left as it is.
const SEARCHED: usize = 16 << 10;

/// The frame that starts at `header`, and its length with it: the kinds the decoder reads, MP3 and AAC in ADTS.
fn frame(header: [u8; HEADER]) -> Option<(Format, usize)> {
    const AAC_RATES: [usize; 13] = [96_000, 88_200, 64_000, 48_000, 44_100, 32_000, 24_000, 22_050, 16_000, 12_000, 11_025, 8_000, 7_350];
    const KBPS: [usize; 14] = [32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320];
    /// MPEG 2 and 2.5's.
    const LOW_KBPS: [usize; 14] = [8, 16, 24, 32, 40, 48, 56, 64, 80, 96, 112, 128, 144, 160];
    let [sync, kind, third, fourth, fifth, sixth] = header.map(usize::from);
    if sync != 0xff {
        return None;
    }
    if kind == 0xf1 {
        let format = Format { aac: true, rate: *AAC_RATES.get(third >> 2 & 15)?, channels: (third & 1) << 2 | fourth >> 6 };
        let length = (fourth & 3) << 11 | fifth << 3 | sixth >> 5;
        return (length > HEADER).then_some((format, length));
    }
    if kind & 0xe6 != 0xe2 {
        return None;
    }
    // MPEG 1, 2 (half its rates), 2.5 (a quarter).
    let (halved, kbps, samples) = match kind >> 3 & 3 {
        3 => (0, KBPS, 1_152),
        2 => (1, LOW_KBPS, 576),
        0 => (2, LOW_KBPS, 576),
        _ => return None,
    };
    let rate = [44_100, 48_000, 32_000].get(third >> 2 & 3)? >> halved;
    let kbps = kbps.get((third >> 4).checked_sub(1)?)?;
    let channels = if fourth >> 6 == 3 { 1 } else { 2 };
    Some((Format { aac: false, rate, channels }, samples / 8 * kbps * 1_000 / rate + (third >> 1 & 1)))
}

/// A station's bytes, over where the format of its frames changes, until `go_on`.
struct Frames<R> {
    stream: R,
    /// Read, not handed out yet.
    held: VecDeque<u8>,
    /// How many bytes go out before the next look.
    clear: usize,
    /// None: no frame found yet, after `searched` bytes.
    format: Option<Format>,
    searched: usize,
    changed: bool,
}

impl<R: Read> Frames<R> {
    fn new(stream: R) -> Self {
        Self { stream, held: VecDeque::new(), clear: 0, format: None, searched: 0, changed: false }
    }

    /// Past a change of format. False: there was none, the station itself is over.
    fn go_on(&mut self) -> bool {
        std::mem::take(&mut self.changed)
    }

    /// The frame that starts `at` bytes further on.
    fn frame_at(&mut self, at: usize) -> io::Result<Option<(Format, usize)>> {
        while self.held.len() < at + HEADER {
            let mut chunk = [0; 1_024];
            let most = chunk.len().min(at + HEADER - self.held.len());
            match self.stream.read(&mut chunk[..most])? {
                0 => return Ok(None),
                read => self.held.extend(&chunk[..read]),
            }
        }
        Ok(frame(std::array::from_fn(|i| self.held[at + i])))
    }

    /// Do the frames that follow one of `length` bytes have its format too?
    fn goes_on(&mut self, format: Format, length: usize) -> io::Result<bool> {
        let mut at = length;
        for _ in 1..AGREEING {
            match self.frame_at(at)? {
                Some((next, length)) if next == format => at += length,
                _ => return Ok(false),
            }
        }
        Ok(true)
    }

    /// Where a frame should start: how much may go out, or that the format changes here.
    fn look(&mut self) -> io::Result<()> {
        match self.frame_at(0)? {
            Some((format, length)) if self.format == Some(format) => self.clear = length,
            Some((format, length)) if self.goes_on(format, length)? => {
                self.changed = self.format.replace(format).is_some();
                self.clear = if self.changed { 0 } else { length };
            }
            // Joined or cut in the middle of a frame: up to the next byte that may start one.
            _ => {
                self.clear = self.held.iter().skip(1).position(|byte| *byte == 0xff).map_or(self.held.len(), |further| further + 1);
                self.searched += self.clear;
                if self.format.is_none() && self.searched > SEARCHED {
                    self.clear = usize::MAX;
                }
            }
        }
        Ok(())
    }
}

impl<R: Read> Read for Frames<R> {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        if self.clear == 0 && !self.changed {
            self.look()?;
        }
        let most = out.len().min(self.clear);
        let read = if self.held.is_empty() { self.stream.read(&mut out[..most])? } else { self.held.read(&mut out[..most])? };
        self.clear -= read;
        Ok(read)
    }
}

/// The bytes as one decoder has them: the next one goes on with the same.
struct Part(Arc<Mutex<Frames<Stream>>>);

impl Read for Part {
    fn read(&mut self, out: &mut [u8]) -> io::Result<usize> {
        self.0.lock().unwrap().read(out)
    }
}

impl Seek for Part {
    fn seek(&mut self, _: SeekFrom) -> io::Result<u64> {
        Err(io::Error::new(io::ErrorKind::Unsupported, "a live stream can't seek"))
    }
}

pub struct Station {
    frames: Arc<Mutex<Frames<Stream>>>,
    playing: Fitted<Decoder<Part>>,
    failed: Arc<Mutex<Option<String>>>,
}

impl Station {
    /// `failed` gets why it stops later, in words.
    pub fn open(stream: Stream, mime: Option<&str>, failed: Arc<Mutex<Option<String>>>) -> Result<Self> {
        let frames = Arc::new(Mutex::new(Frames::new(stream)));
        let first = decoder(&frames, mime)?;
        // Joined during an advert in mono at a low rate, the music after it keeps its two sides and its treble.
        let channels = first.channels().max(const { ChannelCount::new(2).unwrap() });
        let rate = if first.sample_rate().get() < 44_100 { const { SampleRate::new(48_000).unwrap() } } else { first.sample_rate() };
        Ok(Self { frames, playing: Fitted::new(first, (channels, rate)), failed })
    }
}

fn decoder(frames: &Arc<Mutex<Frames<Stream>>>, mime: Option<&str>) -> Result<Decoder<Part>> {
    // Not gapless: a file sent as it is says its own length first, and what comes after it would be left out.
    let mut builder = Decoder::builder().with_data(Part(frames.clone())).with_gapless(false);
    if let Some(mime) = mime {
        builder = builder.with_mime_type(mime);
    }
    crate::contained(|| Ok(builder.build()?)).map_err(|e| anyhow::anyhow!("This radio station sends a format Legato can't play ({e})"))
}

impl Iterator for Station {
    type Item = f32;

    #[inline]
    fn next(&mut self) -> Option<f32> {
        loop {
            if let Some(sample) = self.playing.next() {
                return Some(sample);
            }
            if !self.frames.lock().unwrap().go_on() {
                return None;
            }
            match decoder(&self.frames, None) {
                Ok(next) => self.playing = Fitted::new(next, (self.channels(), self.sample_rate())),
                Err(e) => {
                    // Lost meanwhile: the stream's own words say more.
                    self.failed.lock().unwrap().get_or_insert_with(|| e.to_string());
                    return None;
                }
            }
        }
    }
}

impl Source for Station {
    fn current_span_len(&self) -> Option<usize> {
        None
    }

    fn channels(&self) -> ChannelCount {
        self.playing.channels()
    }

    fn sample_rate(&self) -> SampleRate {
        self.playing.sample_rate()
    }

    fn total_duration(&self) -> Option<Duration> {
        None
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::http::{Fetch, Remote, Reply};
    use crate::live::Live;
    use crate::tests::pitch;
    use music_dsp::{Control, Effects, Live as Settings};
    use std::io::Cursor;

    /// 0.8 s of the same 440 Hz tone each: rate and channels in the name. The mono MP3 says its own length first.
    const MP3: &[u8] = include_bytes!("../fixtures/44100-stereo.mp3");
    const MP3_MONO: &[u8] = include_bytes!("../fixtures/48000-mono.mp3");
    const MP3_LOW: &[u8] = include_bytes!("../fixtures/22050-stereo.mp3");
    const AAC: &[u8] = include_bytes!("../fixtures/44100-stereo.aac");
    const AAC_MONO: &[u8] = include_bytes!("../fixtures/44100-mono.aac");
    const AAC_48: &[u8] = include_bytes!("../fixtures/48000-stereo.aac");

    /// One body for each connection, then the station is gone.
    struct Connections(Mutex<VecDeque<Vec<u8>>>);

    impl Fetch for Connections {
        fn get(&self, _: &str, _: u64, _: bool) -> io::Result<Reply> {
            let body = self.0.lock().unwrap().pop_front();
            let status = if body.is_some() { 200 } else { 404 };
            Ok(Reply { status, content_length: None, content_range: None, content_type: None, body: Box::new(Cursor::new(body.unwrap_or_default())) })
        }
    }

    fn station(connections: &[&[&[u8]]]) -> crate::Opened {
        let bodies = connections.iter().map(|parts| parts.concat()).collect();
        crate::open_remote(Some(Remote(Arc::new(Connections(Mutex::new(bodies))))), std::path::Path::new("server:radio:x")).unwrap()
    }

    /// What a station sounds on a 48 kHz stereo output, from its first sample to its last.
    fn heard(connections: &[&[&[u8]]], control: Arc<Control>) -> Vec<f32> {
        let opened = station(connections);
        let output = (ChannelCount::new(2).unwrap(), SampleRate::new(48_000).unwrap());
        Fitted::new(Live::new(opened.source, control), output).collect()
    }

    /// The middle half of `part`, of `parts`.
    fn middle(heard: &[f32], part: usize, parts: usize) -> &[f32] {
        let quarter = heard.len() / 2 / parts / 4;
        &heard[(part * 4 + 1) * quarter * 2..(part * 4 + 3) * quarter * 2]
    }

    fn level(heard: &[f32]) -> f32 {
        10.0 * (heard.iter().map(|x| x * x).sum::<f32>() / heard.len() as f32).log10()
    }

    /// Each part of `heard` sounds as the tone does, on both sides, as loud as the first.
    fn sounds_right(heard: &[f32], parts: usize, case: &str) {
        let seconds = heard.len() as f32 / 96_000.0;
        assert!((0.75..0.86).contains(&(seconds / parts as f32)), "{case}: {seconds} s");
        for part in 0..parts {
            let sound = middle(heard, part, parts);
            for side in 0..2 {
                let pitch = pitch(sound, side, 2, 48_000);
                assert!((pitch / 440.0 - 1.0).abs() < 0.02, "{case}: part {part}, side {side}: {pitch} Hz");
            }
            let (level, first) = (level(sound), level(middle(heard, 0, parts)));
            assert!((level - first).abs() < 1.0, "{case}: part {part} at {level} dB, the first at {first}");
        }
    }

    #[test]
    fn a_station_that_changes_its_format_goes_on_at_its_own_pitch() {
        let cases: [(&str, &[&[u8]]); 8] = [
            ("another rate and one side", &[MP3, MP3_MONO, MP3]),
            ("a low rate", &[MP3, MP3_LOW, MP3]),
            ("joined in a low rate", &[MP3_LOW, MP3, MP3_MONO]),
            ("a file that says its length, then more in its format", &[MP3, MP3_MONO, MP3_MONO, MP3_MONO]),
            ("the same, joined at its start", &[MP3_MONO, MP3_MONO]),
            ("AAC, another rate", &[AAC, AAC_48, AAC]),
            ("AAC, one side", &[AAC, AAC_MONO, AAC]),
            ("MP3, then AAC", &[MP3, AAC_48, MP3]),
        ];
        for (case, parts) in cases {
            sounds_right(&heard(&[parts], Arc::default()), parts.len(), case);
        }
    }

    #[test]
    fn a_station_back_from_a_cut_in_another_format_goes_on() {
        // Cut in the middle of a frame; the next connection starts in the middle of one too.
        for (case, before, after) in [("MP3", MP3, MP3_MONO), ("AAC", AAC, AAC_48), ("MP3, then AAC", MP3, AAC_MONO), ("AAC, then MP3", AAC, MP3_LOW)] {
            sounds_right(&heard(&[&[&before[..before.len() - 50]], &[&after[60..]]], Arc::default()), 2, case);
        }
    }

    #[test]
    fn neither_the_normalisation_nor_the_equalizer_hears_a_change_of_format() {
        let shaped = Effects { bass: 6.0, eq: [3.0; 10], ..Effects::default() };
        for (case, parts) in [("MP3", [MP3, MP3, MP3_MONO, MP3_LOW, MP3]), ("AAC", [AAC, AAC, AAC_MONO, AAC_48, AAC])] {
            let played = |parts: &[&[u8]]| {
                let control = Arc::new(Control::default());
                control.set(Settings { adaptive: true, ..Settings::default() });
                control.set_effects(shaped.clone());
                heard(&[parts], control)
            };
            // The same tone all along: as loud as from a station that never changes, each part and the loudest moment.
            let (changing, steady) = (played(&parts), played(&[parts[0]; 5]));
            for part in 0..5 {
                let [level, want] = [&changing, &steady].map(|heard| level(middle(heard, part, 5)));
                assert!((level - want).abs() < 1.0, "{case}: part {part} at {level} dB for {want}");
            }
            let [loudest, want] = [&changing, &steady].map(|heard| heard.iter().fold(0f32, |most, x| most.max(x.abs())));
            assert!(loudest < want * 1.1, "{case}: up to {loudest} for {want}");
        }
    }

    #[test]
    fn a_format_that_cannot_play_ends_the_station_in_words() {
        // Silent AAC frames of six channels, more than is read ahead: the station isn't over.
        let six = [0xff, 0xf1, 0x51, 0x80, 0x01, 0x7f, 0xfc, 0, 0, 0, 7].repeat(500_000);
        let opened = station(&[&[AAC, &six]]);
        assert!(opened.source.count() > 44_100);
        let why = opened.failed.lock().unwrap().take();
        assert!(why.as_deref().is_some_and(|why| why.starts_with("This radio station sends a format")), "{why:?}");
    }

    /// `bytes` as they are handed out, cut at each change of format.
    fn cut(bytes: &[u8]) -> Vec<Vec<u8>> {
        let mut frames = Frames::new(bytes);
        let mut parts = Vec::new();
        loop {
            let mut part = Vec::new();
            frames.read_to_end(&mut part).unwrap();
            parts.push(part);
            if !frames.go_on() {
                return parts;
            }
        }
    }

    #[test]
    fn the_bytes_are_cut_where_the_format_changes_and_nowhere_else() {
        assert_eq!(cut(&[MP3, MP3_MONO, MP3_MONO, AAC, AAC_48].concat()), [MP3.to_vec(), MP3_MONO.repeat(2), AAC.to_vec(), AAC_48.to_vec()]);
        assert_eq!(cut(&[&MP3[100..], &MP3_LOW[..], &AAC_MONO[..]].concat()), [&MP3[100..], MP3_LOW, AAC_MONO]);
        // One stray frame of another format is no change.
        let stray = [MP3, &MP3_MONO[..120], MP3].concat();
        assert_eq!(cut(&stray), [stray]);
        // Not frames: handed out as they are, whatever they look like further on.
        let vorbis = [include_bytes!("../fixtures/vorbis.ogg").repeat(8), MP3.to_vec(), AAC.to_vec()].concat();
        assert_eq!(cut(&vorbis), [vorbis]);
        assert_eq!(cut(&[0xff, 0xf1]), [[0xff, 0xf1]]);
        assert_eq!(cut(&[]), [[0u8; 0]]);
    }

    #[test]
    fn a_steady_station_is_heard_to_the_sample_as_its_decoder_alone_gives_it() {
        for (case, sent) in [("MP3", MP3), ("AAC", AAC)] {
            // Joined in the middle of a frame.
            let sent = &sent.repeat(20)[100..];
            let connection = Connections(Mutex::new([sent.to_vec()].into()));
            let (stream, _) = Stream::open_live(Arc::new(connection), "radio:x", Arc::default()).unwrap();
            let alone: Vec<f32> = Decoder::builder().with_data(stream).build().unwrap().collect();
            let heard: Vec<f32> = station(&[&[sent]]).source.collect();
            assert!(alone.len() > 44_100 * 2 * 15, "{case}: {}", alone.len());
            assert!(heard == alone, "{case}: {} samples for {}", heard.len(), alone.len());
        }
    }
}
