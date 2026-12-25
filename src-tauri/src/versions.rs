//! A song's versions: the YouTube video for it, picked or found again, covers backfilled, a refused embed's alternatives, Apple's preview.

use super::*;

/// What a search said: the song, with its YouTube version when it has one, and everything it brought back.
pub struct Answer {
    pub song: Track,
    pub seen: Vec<Track>,
    /// A doubtful match (Against Liner 9): the video picked, then up to 3 other YouTube results. Empty: sure, or none.
    pub doubt: Vec<Track>,
}

/// `hit`, and what else could be the song, when the match is doubtful (`matching::doubtful`).
pub fn doubts(track: &Track, hit: &Track, found: &[Track]) -> Vec<Track> {
    if !music_core::matching::doubtful(track, hit) {
        return Vec::new();
    }
    let others = found.iter().filter(|t| !std::ptr::eq(*t, hit) && t.ids.contains_key(&Source::Youtube)).take(3);
    std::iter::once(hit).chain(others).cloned().collect()
}

/// What the interface is told of a refused search ("Too many requests for now…").
pub const REFUSED: &str = "YouTube: Too Many Requests";

/// YouTube Music's songs first (clean metadata), then normal YouTube's videos: the first that has it. None: both answered,
/// neither has it. An error: nothing learned of the song (`REFUSED`, or what the network or YouTube's trouble said).
pub async fn songs_then_videos<T>(songs: impl Future<Output = CmdResult<Option<T>>>, videos: impl Future<Output = CmdResult<Option<T>>>) -> CmdResult<Option<T>> {
    let refusal = |e: String| if music_connectors::refused(&e) { REFUSED.to_string() } else { e };
    let lost = match songs.await.map_err(refusal) {
        Ok(None) => None,
        Err(e) if e != REFUSED => Some(e),
        said => return said,
    };
    match (videos.await.map_err(refusal), lost) {
        (Ok(None), Some(e)) => Err(e),
        (said, _) => said,
    }
}

/// A normal YouTube search's songs, talks and games left out.
pub async fn music_videos(state: &AppState, query: &str) -> CmdResult<Vec<Track>> {
    Ok(video_search(state, query).await?.into_iter().filter(|(_, m)| *m != Musicness::NotMusic).map(|(t, _)| t).collect())
}

/// The song as YouTube has it, or as it was: searched, nothing fits. An error: nothing learned (`songs_then_videos`), nothing to
/// write down.
pub async fn youtube_version(state: &AppState, track: &Track) -> CmdResult<Answer> {
    if track.ids.contains_key(&Source::Youtube) {
        return Ok(Answer { song: track.clone(), seen: Vec::new(), doubt: Vec::new() });
    }
    let query = format!("{} {}", track.artist, track.title);
    let picked = |found: &[Track]| music_core::matching::best_match(track, found).map(|hit| (merge_tracks(track, hit), doubts(track, hit, found)));
    let (mut songs, mut videos) = (Vec::new(), Vec::new());
    let hit = songs_then_videos(
        async {
            songs = yt_search(state, &query).await?;
            Ok(picked(&songs))
        },
        async {
            videos = music_videos(state, &query).await?;
            Ok(picked(&videos))
        },
    )
    .await?;
    let (song, doubt) = hit.unwrap_or_else(|| (track.clone(), Vec::new()));
    songs.extend(videos);
    Ok(Answer { song, seen: songs, doubt })
}

/// These songs' rows, in this order, the ones gone left out: the whole library isn't read for a few of them.
pub fn library_rows(lib: &Library, ids: &[i64]) -> CmdResult<Vec<LibraryTrack>> {
    ids.iter().filter_map(|id| lib.track(*id).transpose()).collect::<Result<_, _>>().map_err(err)
}

/// A title or an artist from the UI, bounded.
fn short_text(text: &str) -> bool {
    text.chars().count() <= 300
}

fn ok_text(text: &str) -> bool {
    !text.trim().is_empty() && short_text(text)
}

/// Trust boundary: a song from the UI whose text goes into a search. An untagged file's song has no artist.
fn searchable(song: &Track) -> bool {
    ok_text(&song.title) && short_text(&song.artist)
}

/// Trust boundary: a search hit from the UI. Catalog ids only (none yet: a song the Music Detector named without a
/// catalog link), bounded text, https art.
pub fn checked_hit(track: Track) -> Result<Track, String> {
    if !ok_text(&track.title) || !ok_text(&track.artist) || track.ids.len() > 8 || track.ids.iter().any(|(s, id)| *s == Source::Local || id.is_empty() || id.len() > 64) {
        return Err("Invalid title".into());
    }
    Ok(Track { art: track.art.filter(|a| a.len() <= 500 && a.starts_with("https://")), ..track })
}

/// Hit with its YouTube version looked up; still no source at all = nothing to play it from.
pub async fn playable_hit(state: &AppState, track: Track) -> CmdResult<Track> {
    let track = checked_hit(track)?;
    // No YouTube id yet: one is looked for, so that the song plays in full.
    let track = match youtube_version(state, &track).await {
        Ok(answer) => answer.song,
        // Not looked up: it still plays from the source it has.
        Err(e) if track.ids.is_empty() => return Err(e),
        Err(_) => track,
    };
    if track.ids.is_empty() {
        return Err(format!("“{}” wasn't found on YouTube or Apple Music: nothing to play it from", track.title));
    }
    Ok(track)
}

/// Search hit with its YouTube version when one exists, nothing written: plays in full without joining the library.
#[tauri::command]
pub async fn resolve_track(state: State<'_, AppState>, track: Track) -> CmdResult<Track> {
    playable_hit(&state, track).await
}

/// Add search hit, with its YouTube version when one exists.
#[tauri::command]
pub async fn add_track(state: State<'_, AppState>, track: Track) -> CmdResult<i64> {
    let track = playable_hit(&state, track).await?;
    state.lib().add_by_hand(&track).map_err(err)
}

/// Songs not found › a version picked by hand: it joins the song's own row, so its playlists play it. A hit with no
/// YouTube version is refused: it would still play nothing in full.
#[tauri::command]
pub async fn pick_version(state: State<'_, AppState>, track_id: i64, track: Track) -> CmdResult<()> {
    let track = youtube_version(&state, &checked_hit(track)?).await?.song;
    if !track.ids.contains_key(&Source::Youtube) {
        return Err(format!("“{}” has no YouTube version: pick another one", track.title));
    }
    let lib = state.lib();
    lib.unremove(&track).map_err(err)?;
    lib.set_version(track_id, &track).map_err(err)
}

/// Apple tracks with no real cover: one batched lookup. Returns tracks changed (a cover given, a wrong link undone).
#[tauri::command]
pub async fn backfill_art(state: State<'_, AppState>, country: String) -> CmdResult<usize> {
    use music_connectors::itunes;
    // First, once: wrong Apple links older versions made are undone (a failure here doesn't stop the covers).
    let repaired = itunes::repair_apple_links(&state.lib, hosts::get().itunes_lookup, &store(&country)).await.unwrap_or_else(|e| {
        crate::diag::warn("apple", "the check of old Apple links failed", &format!("{e:#}"));
        0
    });
    let ids: Vec<u64> = {
        let tracks = state.lib().tracks().map_err(err)?;
        tracks.into_iter().filter(|t| t.track.art.as_deref().is_none_or(music_core::model::video_frame)).filter_map(|t| t.track.ids.get(&Source::Apple)?.parse().ok()).collect()
    };
    if ids.is_empty() {
        return Ok(repaired);
    }
    let found: Vec<Track> = itunes::lookup(hosts::get().itunes_lookup, &ids, &store(&country)).await.map_err(err)?.into_iter().filter(|t| t.art.is_some()).collect();
    let lib = state.lib();
    for t in &found {
        lib.upsert_track(t).map_err(err)?;
    }
    Ok(repaired + found.len())
}

#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FindReport {
    /// Tracks that got a YouTube version.
    found: usize,
    /// Tracks still without full playback (no match).
    missing: usize,
}

/// Searches per "Find versions" run: polite to YouTube Music.
pub const FIND_MAX: usize = 150;

/// "Find versions": YouTube match for tracks with no full source (Apple / Spotify only). 1 search each, cached.
#[tauri::command]
pub async fn find_versions(state: State<'_, AppState>, ids: Vec<i64>) -> CmdResult<FindReport> {
    let todo: Vec<Track> = {
        let songs = library_rows(&state.lib(), &ids)?;
        songs.into_iter().filter(|t| !t.track.ids.contains_key(&Source::Youtube) && !t.track.ids.contains_key(&Source::Local)).map(|t| t.track).take(FIND_MAX).collect()
    };
    let mut found = 0;
    for t in &todo {
        let candidates = yt_search(&state, &format!("{} {}", t.artist, t.title)).await?;
        if let Some(hit) = music_core::matching::best_match(t, &candidates) {
            state.lib().upsert_track(&merge_tracks(t, hit)).map_err(err)?;
            found += 1;
        } else {
            // Said as an import says it: the song leaves the "not searched" count and the Songs not found list has it.
            state.lib().mark_not_found(t).map_err(err)?;
        }
    }
    Ok(FindReport { found, missing: todo.len() - found })
}

/// Of these videos (the one starting and the next ones), those whose owner turned embedding off: they go to their
/// watch page at once instead of failing in the embed first. Checked once a day each, all at the same time.
#[tauri::command]
pub async fn embed_refused(state: State<'_, AppState>, videos: Vec<String>) -> CmdResult<Vec<String>> {
    // Trust boundary: video ids only, a few.
    let videos: Vec<String> = videos.into_iter().filter(|v| v.len() == 11 && v.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')).take(5).collect();
    let jobs: Vec<_> = videos
        .into_iter()
        .map(|v| match state.cache.embeds.get(&v) {
            Some(ok) => (v, None, *ok),
            None => {
                let id = v.clone();
                (v, Some(tauri::async_runtime::spawn(async move { music_connectors::youtube::embeddable(&id, hosts::get().youtube_oembed).await })), true)
            }
        })
        .collect();
    let mut refused = Vec::new();
    for (v, job, known) in jobs {
        let ok = match job {
            None => known,
            Some(job) => match job.await {
                Ok(Ok(ok)) => *state.cache.embeds.put(&v, ok),
                // Unknown: the embed decides.
                _ => true,
            },
        };
        if !ok {
            refused.push(v);
        }
    }
    Ok(refused)
}

/// Video whose owner turned embedding off (error 101 / 150): other uploads of the same song, best first, at most 5.
/// Never the blocked ones (`exclude`). Empty = nothing else plays it. The song itself, not a library id: one played
/// from a search or a recommendation isn't in the library.
#[tauri::command]
pub async fn alternative_videos(state: State<'_, AppState>, song: Track, exclude: Vec<String>) -> CmdResult<Vec<String>> {
    if !searchable(&song) {
        return Err("Invalid title".into());
    }
    state.ytm_or_public().other_uploads(&song, &exclude).await.map_err(err)
}

/// Apple 30 s preview into the local engine, measured first for Volume normalisation (`loudness`). `run`: its number, as `Command::Play`'s. Returns store page (shown as "Listen on Apple Music").
#[tauri::command]
pub async fn play_preview(state: State<'_, AppState>, id: String, country: String, loudness: bool, run: u64) -> CmdResult<String> {
    let p = music_connectors::itunes::preview(hosts::get().itunes_lookup, &id, &store(&country)).await.map_err(err)?;
    let bytes = music_connectors::itunes::preview_audio(&p).await.map_err(err)?;
    let (label, bytes) = (std::path::PathBuf::from(format!("apple:{id}")), std::sync::Arc::<[u8]>::from(bytes));
    if loudness {
        let sound = bytes.clone();
        let measured = tauri::async_runtime::spawn_blocking(move || music_player::level::loudness_of(sound)).await.map_err(err)?;
        if let Some(found) = measured.ok().and_then(music_player::SongLoudness::measured) {
            state.player.send(Command::Loudness { list: vec![(label.clone(), found.song)] });
        }
    }
    state.player.send(Command::PlayMemory { label, bytes, run });
    Ok(p.page)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_two_answers_say_a_song_is_not_on_youtube() {
        type Said = CmdResult<Option<u8>>;
        let look = |songs: Said, videos: Said| tauri::async_runtime::block_on(songs_then_videos(async { songs }, async { videos }));
        let failed = |e: &str| -> Said { Err(e.into()) };
        assert_eq!(look(Ok(None), Ok(None)), Ok(None));
        assert_eq!(look(Ok(None), Ok(Some(2))), Ok(Some(2)));
        for e in ["error sending request for url (https://music.youtube.com/): dns error", "operation timed out", "YouTube search → 500 Internal Server Error"] {
            assert_eq!(look(failed(e), Ok(None)), failed(e));
            assert_eq!(look(Ok(None), failed(e)), failed(e));
            assert_eq!(look(failed(e), Ok(Some(2))), Ok(Some(2)), "the other one had it");
        }
        // Google's refusal: nothing more is asked.
        let refused = "YouTube Music search → 429 Too Many Requests";
        assert_eq!(tauri::async_runtime::block_on(songs_then_videos::<u8>(async { Err(refused.into()) }, async { panic!("asked again") })), failed(REFUSED));
        assert_eq!(look(failed("operation timed out"), failed(refused)), failed(REFUSED));
    }

    #[test]
    fn a_search_takes_bounded_song_text_only() {
        let song = |title: &str, artist: &str| Track { title: title.into(), artist: artist.into(), ..Track::default() };
        assert!(searchable(&song("Paper Lanterns", "Artist")));
        assert!(searchable(&song(&"é".repeat(300), "")), "300 characters, no artist");
        assert!(!searchable(&song("  ", "Artist")));
        assert!(!searchable(&song(&"a".repeat(301), "Artist")));
        assert!(!searchable(&song("Paper Lanterns", &"a".repeat(301))));
    }
}
