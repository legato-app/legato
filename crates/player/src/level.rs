//! How loud each song is, for Volume normalisation (docs/notes/ideas/volume.md): from its ReplayGain tags when a scanner wrote
//! them (foobar2000, MusicBee, rsgain…), its server's figure, otherwise its loudness measured once (`music_dsp::loudness`,
//! in the same decode as the silence scan, cached by the shell). The gain itself is `music_dsp::Processor`'s.

use crate::shape::{self, Shape};
use crate::silence::{self, Trim};
use anyhow::Result;
use music_dsp::loudness::Integrated;
use rodio::Decoder;
pub use music_dsp::Known;
pub use music_dsp::loudness::Loudness;
use std::collections::HashMap;
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::sync::Arc;

/// ReplayGain 2.0's reference: a tag's gain brings its song to -18 LUFS.
const REPLAYGAIN_LUFS: f32 = -18.0;

/// How loud a song is, and its album as a whole when a tag says.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct SongLoudness {
    pub song: Known,
    pub album: Option<Known>,
}

impl SongLoudness {
    /// From a measure. None: silent throughout, nothing to normalise.
    pub fn measured(l: Loudness) -> Option<Self> {
        l.lufs.map(|lufs| Self { song: Known { lufs, peak: Some(l.peak) }, album: None })
    }

    /// From ReplayGain tags (gains to -18 LUFS).
    pub fn tagged(track_db: f32, track_peak: Option<f32>, album: Option<(f32, Option<f32>)>) -> Self {
        let known = |(db, peak): (f32, Option<f32>)| Known { lufs: REPLAYGAIN_LUFS - db, peak };
        Self { song: known((track_db, track_peak)), album: album.map(known) }
    }
}

/// An album's loudness from its songs': the mean of their energy, and the highest peak (None if one isn't known).
fn album_of(songs: &[Known]) -> Known {
    let mean = songs.iter().map(|k| 10f64.powf(k.lufs as f64 / 10.0)).sum::<f64>() / songs.len().max(1) as f64;
    Known { lufs: (10.0 * mean.log10()) as f32, peak: songs.iter().try_fold(0f32, |most, k| k.peak.map(|p| most.max(p))) }
}

/// What each song of `paths` found so far is normalised by: its own loudness, or its album's when it plays among it.
/// `albums`: the files of each album played in order; its loudness is the tags' (`album_gain`: wherever a file plays),
/// else its songs' mean, once they are all known.
pub fn to_play(paths: &[PathBuf], albums: &[Vec<PathBuf>], album_gain: bool, found: &HashMap<PathBuf, SongLoudness>) -> Vec<(PathBuf, Known)> {
    let of = |path: &PathBuf| {
        let own = found.get(path)?;
        let album = albums.iter().find(|songs| songs.contains(path));
        let tagged = own.album.filter(|_| album_gain || album.is_some());
        let mean = || album.and_then(|songs| songs.iter().map(|p| found.get(p).map(|l| l.song)).collect::<Option<Vec<_>>>()).map(|songs| album_of(&songs));
        Some((path.clone(), tagged.or_else(mean).unwrap_or(own.song)))
    };
    paths.iter().filter_map(of).collect()
}

/// How loud a preview held in memory is.
pub fn loudness_of(bytes: Arc<[u8]>) -> Result<Loudness> {
    crate::contained(|| {
        crate::measure_whole(Decoder::try_from(Cursor::new(bytes))?, |samples, channels, rate| {
            let mut meter = Integrated::new(rate, channels);
            samples.for_each(|x| meter.push(x));
            meter.result()
        })
    })
}

/// One full decode of a local file: where its music is, how loud it is, and its shape for the seek bar.
pub fn analyse(path: &Path) -> Result<(Trim, Loudness, Vec<u8>)> {
    crate::contained(|| {
        crate::measure_whole(crate::decode_file(path)?.0, |samples, channels, rate| {
            let mut meter = Integrated::new(rate, channels);
            let mut shape = Shape::new(rate, channels);
            let heard = samples.inspect(|&x| {
                meter.push(x);
                shape.push(x);
            });
            let trim = silence::scan(heard, channels, rate, false);
            (trim, meter.result(), shape.finish(shape::POINTS))
        })
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn songs(list: &[(&str, SongLoudness)]) -> HashMap<PathBuf, SongLoudness> {
        list.iter().map(|(p, l)| (PathBuf::from(p), *l)).collect()
    }

    fn measured(lufs: f32) -> SongLoudness {
        SongLoudness::measured(Loudness { lufs: Some(lufs), peak: 0.5 }).unwrap()
    }

    fn lufs(paths: &[&str], albums: &[&[&str]], album_gain: bool, found: &HashMap<PathBuf, SongLoudness>) -> Vec<f32> {
        let files = |list: &[&str]| list.iter().map(PathBuf::from).collect::<Vec<_>>();
        to_play(&files(paths), &albums.iter().map(|a| files(a)).collect::<Vec<_>>(), album_gain, found).into_iter().map(|(_, k)| k.lufs).collect()
    }

    #[test]
    fn a_tag_and_a_measure_say_the_same_thing() {
        // -6 dB to ReplayGain's -18 LUFS: a song at -12.
        let tag = SongLoudness::tagged(-6.0, None, Some((-4.0, Some(1.0))));
        assert_eq!((tag.song, tag.album), (Known { lufs: -12.0, peak: None }, Some(Known { lufs: -14.0, peak: Some(1.0) })));
        assert_eq!(measured(-12.0).song.lufs, -12.0);
        assert_eq!(SongLoudness::measured(Loudness { lufs: None, peak: 0.0 }), None);
    }

    #[test]
    fn an_album_played_in_order_shares_one_loudness() {
        let found = songs(&[("a", measured(-10.0)), ("b", measured(-20.0)), ("c", measured(-14.0))]);
        let shared = lufs(&["a", "b"], &[&["a", "b"]], false, &found);
        assert_eq!(shared[0], shared[1]);
        // The mean of the energy, not of the figures: near the loud one.
        assert!((shared[0] + 12.6).abs() < 0.05, "{}", shared[0]);
        // Out of its album, or before all of it is known: its own.
        assert_eq!(lufs(&["a", "b", "c"], &[], false, &found), [-10.0, -20.0, -14.0]);
        assert_eq!(lufs(&["a", "b"], &[&["a", "b", "not yet"]], false, &found), [-10.0, -20.0]);
        assert!(lufs(&["not yet"], &[], false, &found).is_empty());
    }

    #[test]
    fn a_tags_album_gain_counts_in_an_album_or_wherever_it_was_chosen() {
        let found = songs(&[("a", SongLoudness::tagged(-8.0, None, Some((-5.0, None)))), ("b", measured(-20.0))]);
        assert_eq!(lufs(&["a"], &[], false, &found), [-10.0]);
        assert_eq!(lufs(&["a"], &[&["a", "b"]], false, &found), [-13.0]);
        // "Album" picked in an older version: everywhere. A file without the tag: its own.
        assert_eq!(lufs(&["a", "b"], &[], true, &found), [-13.0, -20.0]);
    }
}
