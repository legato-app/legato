//! Is a long YouTube video a list of songs (a mix, a compilation, a "playlist" video, a whole album)? Read from what its page
//! says: its title, its channel and its parts (YouTube's chapters or the times of its description, `chapters::from_text`).
//! A doubt says no: the video is then added as one song, as any other.

use crate::chapters::Chapter;
use crate::musicness::{Clues, Musicness, classify};
use crate::songlist::{line, without_number};
use regex::Regex;
use serde::Serialize;
use std::sync::LazyLock;

/// A long video: its last song starts this far in, or later (its page doesn't say its length).
const LAST_START_MS: u64 = 10 * 60_000;
const FEWEST_SONGS: usize = 3;
/// From one start to the next, for the part in the middle: a song's length, not a jingle's nor a talk's.
const SONG_MS: std::ops::RangeInclusive<u64> = 30_000..=10 * 60_000;

/// "Artist - Album (Full Album)": its parts are titles alone, the artist is the video's.
static ALBUM: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(.{1,60}?)\s+[-–—]\s+.*\b(?:album|ep|lp)\b").unwrap());

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct VideoSongs {
    pub video_id: String,
    /// The video's title.
    pub title: String,
    /// In time order, each titled as the list writes it, without its number.
    pub songs: Vec<Chapter>,
}

/// The songs of the video, None when it is no list of songs. `parts`: in time order.
pub fn songs_in(title: &str, channel: &str, parts: Vec<Chapter>) -> Option<Vec<Chapter>> {
    if parts.last()?.start_ms < LAST_START_MS {
        return None;
    }
    let mut lengths: Vec<u64> = parts.windows(2).map(|pair| pair[1].start_ms - pair[0].start_ms).collect();
    lengths.sort_unstable();
    if !SONG_MS.contains(lengths.get(lengths.len() / 2)?) {
        return None;
    }
    let kind = classify(&Clues { title, channel, ..Default::default() });
    // A part without a name, or named by a number alone, can't be looked for.
    let mut songs: Vec<(Chapter, bool)> = parts
        .into_iter()
        .filter_map(|part| {
            let names_artist = !line(&part.title)?.artist.is_empty();
            Some((Chapter { title: without_number(&part.title).to_string(), ..part }, names_artist))
        })
        .collect();
    let with_artist = songs.iter().filter(|(_, names_artist)| *names_artist).count();
    let is_list = match kind {
        Musicness::NotMusic => false,
        Musicness::Music => true,
        Musicness::Unsure => with_artist * 2 >= songs.len(),
    };
    if !is_list || songs.len() < FEWEST_SONGS {
        return None;
    }
    if with_artist == 0
        && let Some(artist) = ALBUM.captures(title).map(|found| found[1].to_string())
    {
        for (song, _) in &mut songs {
            song.title = format!("{artist} - {}", song.title);
        }
    }
    Some(songs.into_iter().map(|(song, _)| song).collect())
}

#[cfg(test)]
mod tests {
    use super::*;

    fn titles(video: &str, parts: &[(u64, &str)]) -> Option<Vec<String>> {
        let parts = parts.iter().map(|(seconds, title)| Chapter { start_ms: seconds * 1000, title: (*title).into() }).collect();
        songs_in(video, "some uploads", parts).map(|songs| songs.into_iter().map(|song| song.title).collect())
    }

    #[test]
    fn a_long_video_whose_parts_name_songs_is_a_list() {
        // The video's own title says nothing; one part has no artist, one has a number of its own.
        assert_eq!(titles("a quiet evening", &[(0, "Lanterns - North Light"), (200, "HUM"), (400, "3. The Ferns - Far Hills"), (700, "Oak St by Lanterns")]).unwrap(), ["Lanterns - North Light", "HUM", "The Ferns - Far Hills", "Oak St by Lanterns"]);
        // Parts nothing can be looked up by are left out.
        assert_eq!(titles("a quiet evening", &[(0, ""), (100, "a - b"), (400, "c - d"), (650, "12"), (700, "e - f")]).unwrap(), ["a - b", "c - d", "e - f"]);
    }

    #[test]
    fn an_album_s_songs_take_its_artist() {
        let parts = [(0, "North Light"), (240, "Far Hills"), (640, "Slow River")];
        assert_eq!(titles("Lanterns - Harbour (Full Album)", &parts).unwrap(), ["Lanterns - North Light", "Lanterns - Far Hills", "Lanterns - Slow River"]);
        // Titles alone, and nothing that says whose: as written.
        assert_eq!(titles("Game Night (Official Soundtrack)", &parts).unwrap(), ["North Light", "Far Hills", "Slow River"]);
    }

    #[test]
    fn any_other_video_is_none() {
        let songs = [(0, "a - b"), (200, "c - d"), (700, "e - f")];
        assert!(titles("a playlist", &songs).is_some());
        assert_eq!(titles("a playlist", &[]), None);
        // Short, too few songs, cut in seconds, cut in hours.
        assert_eq!(titles("a playlist", &[(0, "a - b"), (60, "c - d"), (120, "e - f")]), None);
        assert_eq!(titles("a playlist", &[(0, "a - b"), (590, "c - d"), (700, "")]), None);
        assert_eq!(titles("a playlist", &[(0, "a - b"), (5, "c - d"), (10, "e - f"), (900, "g - h")]), None);
        assert_eq!(titles("a playlist", &[(0, "a - b"), (3600, "c - d"), (7200, "e - f")]), None);
        // Talk: its title says so, or its parts don't read as songs.
        assert_eq!(titles("How to make a beat, full tutorial", &songs), None);
        assert_eq!(titles("An evening with a friend", &[(0, "Hello"), (200, "The early days"), (500, "Moving away"), (900, "Work - and rest")]), None);
    }
}
