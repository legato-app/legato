//! Add music, a list of songs: pasted text or a file (.txt / .csv from SoundCloud, Deezer, a friend…; a playlist file:
//! M3U / M3U8 / XSPF), each song found on YouTube (YouTube Music songs first), the ones found in a new playlist of yours.
//! A playlist file's library files and YouTube links come as they are (`music_core::playfile`). No service's API involved.
//! Out: a playlist of yours as such a file (`export_playlist_file`).

use crate::links::{begin, clock, note_answer, until_stopped};
use crate::versions::{REFUSED, music_videos, songs_then_videos};
use crate::{AppState, CmdResult, err, youtube_link, yt_search};
use music_connectors::youtube;
use music_core::model::{Source, Track};
use music_core::playfile::{self, Plan};
use music_core::searchpace::Pace;
use music_core::songlist::{self, Wanted};
use serde::Serialize;
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::{Emitter, Manager, State};
use tokio::task::JoinSet;

/// Text read, at most (2,000 songs fit well under).
const MAX_TEXT: u64 = 1 << 20;

/// `playfile::decode` can't tell which code page a file is in.
const OTHER_LETTERS: &str = "This file's letters can't be read for sure: save it as UTF-8, then import it again";

#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ListImport {
    /// None: nothing was found, no playlist made.
    playlist_id: Option<i64>,
    name: String,
    songs: usize,
    found: usize,
    /// The first songs not found ("Artist – Title"), to show.
    missing: Vec<String>,
    /// Songs left unsearched: neither found nor missing.
    unsearched: usize,
    /// `links::Found`'s.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    why_unsearched: Option<String>,
    /// Songs of a long list not looked up at all (`playfile::cut_to_search`).
    left_out: usize,
}

/// The song on YouTube Music, else among YouTube videos (music only). An error: `songs_then_videos`'.
async fn find(state: &AppState, w: &Wanted) -> CmdResult<Option<Track>> {
    let query = format!("{} {}", w.artist, w.title).trim().to_string();
    let songs = async { Ok(songlist::pick(w, &yt_search(state, &query).await?).cloned()) };
    let videos = async { Ok(songlist::pick(w, &music_videos(state, &query).await?).cloned()) };
    songs_then_videos(songs, videos).await
}

enum Got {
    Own(i64),
    Track(Track),
    /// What to show for it.
    Missing(String),
}

/// An error: nothing learned of the song (`songs_then_videos`).
async fn resolve(state: &AppState, plan: Plan) -> CmdResult<Got> {
    Ok(match plan {
        Plan::Own(id) => Got::Own(id),
        Plan::Video(t) => Got::Track(t),
        Plan::Link(url) => match youtube_link(state, &url).await.map_err(err) {
            Ok(t) => Got::Track(t),
            Err(e) if youtube::no_such_video(&e) => Got::Missing(url),
            Err(e) if music_connectors::refused(&e) => return Err(REFUSED.into()),
            Err(e) => return Err(e),
        },
        Plan::Search(w) => match find(state, &w).await? {
            Some(t) => Got::Track(t),
            None if w.artist.is_empty() => Got::Missing(w.title),
            None => Got::Missing(format!("{} – {}", w.artist, w.title)),
        },
    })
}

/// The songs of a list looked up on YouTube, 6 at a time: quick, still polite. In order. After a refusal the connectors
/// send nothing more (`google::ask`): the songs left are answered at once, refused. `answered`: told how many are, after
/// each. Dropped, it ends the lookups under way.
pub(crate) async fn six_at_a_time<T: Send + 'static>(looks: impl Iterator<Item = impl Future<Output = T> + Send + 'static>, mut answered: impl FnMut(usize)) -> CmdResult<Vec<T>> {
    let (mut looks, mut answers) = (looks, Vec::new());
    loop {
        let mut jobs = JoinSet::new();
        for (place, look) in looks.by_ref().take(6).enumerate() {
            jobs.spawn(async move { (place, look.await) });
        }
        if jobs.is_empty() {
            return Ok(answers);
        }
        let mut six = Vec::new();
        while let Some(ended) = jobs.join_next().await {
            six.push(ended.map_err(err)?);
            answered(answers.len() + six.len());
        }
        six.sort_by_key(|(place, _)| *place);
        answers.extend(six.into_iter().map(|(_, answer)| answer));
    }
}

/// What the lookups of one list share: once none has been answered for a minute (`Pace::gave_up`), the songs left aren't asked
/// for, each has the last one's error.
#[derive(Clone, Default)]
pub(crate) struct Together(Arc<Mutex<(Pace, String)>>);

impl Together {
    pub(crate) async fn look<T>(&self, look: impl Future<Output = CmdResult<T>>) -> CmdResult<T> {
        {
            let run = self.0.lock().unwrap();
            if run.0.gave_up(clock()) {
                return Err(run.1.clone());
            }
        }
        let answer = look.await;
        let mut run = self.0.lock().unwrap();
        note_answer(&mut run.0, &answer);
        if let Err(e) = &answer {
            run.1.clone_from(e);
        }
        answer
    }
}

/// The library's own files, by `playfile::path_key`.
pub(crate) fn own_files(state: &AppState) -> CmdResult<HashMap<String, i64>> {
    let files = state.lib().local_files().map_err(err)?;
    Ok(files.into_iter().map(|(song, file, _)| (playfile::path_key(Path::new(&file)), song)).collect())
}

/// The library's song of that artist, title and length, when it plays. Lock per song: the interface reads the library meanwhile.
pub(crate) fn own_song(state: &AppState, song: &Track) -> Option<i64> {
    state.lib().find_playable(song).ok().flatten()
}

/// Progress: "import-progress" events `[songs done, total, name]`. `import_link_stop` ends it with "canceled", nothing made.
#[tauri::command]
pub async fn import_song_list(app: tauri::AppHandle, state: State<'_, AppState>, name: String, text: Option<String>, path: Option<String>) -> CmdResult<ListImport> {
    // Trust boundary: free text or a file the user picked, bounded.
    let (text, file) = match (text, path) {
        (Some(t), _) => (t, None),
        (None, Some(p)) => {
            if std::fs::metadata(&p).map_err(err)?.len() > MAX_TEXT {
                return Err("File too big for a list of songs (1 MB max)".into());
            }
            (playfile::decode(&std::fs::read(&p).map_err(err)?).ok_or(OTHER_LETTERS)?, Some(PathBuf::from(p)))
        }
        (None, None) => return Err("Nothing to import".into()),
    };
    if text.len() as u64 > MAX_TEXT {
        return Err("Text too long for a list of songs (1 MB max)".into());
    }
    let _running = begin()?;
    // A playlist file (M3U, XSPF, a CSV with links): its places first. Else one song per line.
    let mut missing = Vec::new();
    let mut plans: Vec<Plan> = match playfile::read(&text).or_else(|| playfile::csv_with_links(&text)) {
        Some(entries) => {
            let base = file.as_deref().and_then(Path::parent);
            let files = entries.iter().any(|e| e.location.as_deref().is_some_and(|l| playfile::file_path(l, base).is_some()));
            let own = if files { own_files(&state)? } else { HashMap::new() };
            let mut plans = Vec::with_capacity(entries.len());
            for entry in entries {
                match playfile::plan(&entry, base, &own, youtube::video_id, |song| own_song(&state, song)) {
                    Some(plan) => plans.push(plan),
                    // Another service's bare link: nothing to go by.
                    None => missing.push(entry.location.unwrap_or(entry.title)),
                }
            }
            plans
        }
        None => songlist::parse(&text).into_iter().map(Plan::Search).collect(),
    };
    if plans.is_empty() {
        return Err("No songs in that text: one per line, like “Artist - Title”".into());
    }
    let left_out = playfile::cut_to_search(&mut plans);
    let songs = plans.len() + missing.len() + left_out;
    // Name: typed, else the file's own (#PLAYLIST, <title>), else its file name.
    let stem = file.as_deref().and_then(Path::file_stem).map(|s| s.to_string_lossy().into_owned());
    let name = Some(name.trim().to_string()).filter(|n| !n.is_empty()).or_else(|| playfile::title(&text)).or(stem).map_or_else(|| "Imported songs".to_string(), |n| n.chars().take(100).collect());
    let (mut found, mut unsearched, mut why_unsearched) = (Vec::new(), 0, None);
    let together = Together::default();
    let looks = plans.iter().cloned().map(|plan| {
        let (app, together) = (app.clone(), together.clone());
        async move {
            let state = app.state::<AppState>();
            // The others ask nobody: no sign that the network answers.
            if matches!(plan, Plan::Search(_) | Plan::Link(_)) { together.look(resolve(&state, plan)).await } else { resolve(&state, plan).await }
        }
    });
    let (unreadable, total) = (missing.len(), missing.len() + plans.len());
    let mut told = clock();
    let answered = |done| {
        // The library's own files take no time: thousands of them would be as many messages.
        if told.elapsed() >= Duration::from_millis(200) {
            told = clock();
            let _ = app.emit_to("main", "import-progress", (unreadable + done, total, &name));
        }
    };
    let answers = tokio::select! {
        answers = six_at_a_time(looks, answered) => answers?,
        () = until_stopped() => return Err("canceled".into()),
    };
    for got in answers {
        match got {
            Ok(Got::Missing(label)) => missing.push(label),
            Ok(got) => found.push(got),
            Err(e) => {
                unsearched += 1;
                why_unsearched = why_unsearched.or(Some(e).filter(|e| e != REFUSED));
            }
        }
    }
    let report = |playlist_id, found| ListImport { playlist_id, name: name.clone(), songs, found, missing: missing.iter().take(20).cloned().collect(), unsearched, why_unsearched: why_unsearched.clone(), left_out };
    if found.is_empty() {
        return Ok(report(None, 0));
    }
    let lib = state.lib();
    let songs = found.iter().filter_map(|got| match got {
        Got::Own(id) => Some(Ok(*id)),
        Got::Track(t) => Some(lib.add_by_hand(t)),
        Got::Missing(_) => None,
    });
    let id = lib.playlist_with(&name, songs).map_err(err)?;
    Ok(report(Some(id), found.len()))
}

/// Where a song lives, for a file: its path, else its page (YouTube, Spotify, Apple Music).
fn location(t: &Track) -> Option<String> {
    let page = |s, url: &str| t.ids.get(&s).map(|id| format!("{url}{id}"));
    t.ids.get(&Source::Local).cloned().or_else(|| page(Source::Youtube, "https://www.youtube.com/watch?v=")).or_else(|| page(Source::Spotify, "https://open.spotify.com/track/")).or_else(|| page(Source::Apple, "https://music.apple.com/song/"))
}

/// A playlist as a file the user picked: M3U / M3U8, XSPF or CSV by its extension.
#[tauri::command]
pub async fn export_playlist_file(state: State<'_, AppState>, playlist_id: i64, path: String) -> CmdResult<()> {
    let format = playfile::Format::of(Path::new(&path)).ok_or("Pick an M3U, XSPF or CSV file")?;
    let (name, tracks) = {
        let lib = state.lib();
        let name = lib.playlists().map_err(err)?.into_iter().find(|p| p.id == playlist_id).map(|p| p.name).ok_or("Playlist not found")?;
        (name, lib.playlist_tracks(playlist_id).map_err(err)?)
    };
    let rows: Vec<playfile::Row> = tracks
        .into_iter()
        .map(|t| playfile::Row { location: location(&t.track), secs: t.track.duration_ms.map(|ms| (ms + 500) / 1000), title: t.track.title, artist: t.track.artist, album: t.track.album })
        .collect();
    std::fs::write(&path, playfile::write(format, &name, &rows)).map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::atomic::{AtomicUsize, Ordering};

    #[test]
    fn songs_are_looked_up_six_at_a_time_and_answered_in_order() {
        let (running, most) = (Arc::new(AtomicUsize::new(0)), Arc::new(AtomicUsize::new(0)));
        let looks = (0..14).map(|n| {
            let (running, most) = (running.clone(), most.clone());
            async move {
                most.fetch_max(running.fetch_add(1, Ordering::SeqCst) + 1, Ordering::SeqCst);
                tokio::time::sleep(std::time::Duration::from_millis(20)).await;
                running.fetch_sub(1, Ordering::SeqCst);
                n
            }
        });
        assert_eq!(tauri::async_runtime::block_on(six_at_a_time(looks, |_| {})).unwrap(), (0..14).collect::<Vec<_>>());
        assert_eq!(most.load(Ordering::SeqCst), 6);
    }

    #[tokio::test(start_paused = true)]
    async fn each_song_is_counted_as_it_is_answered_and_cancel_ends_those_under_way() {
        let (finished, mut counts) = (Arc::new(AtomicUsize::new(0)), Vec::new());
        // The 9th never comes back in time: the network is gone.
        let looks = (0..14).map(|n| {
            let finished = finished.clone();
            async move {
                tokio::time::sleep(Duration::from_secs(if n < 8 { 14 - n } else { 60 })).await;
                finished.fetch_add(1, Ordering::SeqCst);
                n
            }
        });
        tokio::select! {
            _ = six_at_a_time(looks, |done| counts.push(done)) => panic!("not over yet"),
            () = tokio::time::sleep(Duration::from_secs(30)) => {}
        }
        assert_eq!(counts, (1..=8).collect::<Vec<_>>());
        tokio::time::sleep(Duration::from_secs(120)).await;
        assert_eq!(finished.load(Ordering::SeqCst), 8);
    }

    #[tokio::test(start_paused = true)]
    async fn a_list_is_not_asked_for_to_its_end_when_nothing_answers() {
        let (together, asked) = (Together::default(), AtomicUsize::new(0));
        for _ in 0..2_000 {
            let look = async {
                asked.fetch_add(1, Ordering::SeqCst);
                tokio::time::sleep(std::time::Duration::from_secs(20)).await;
                Err::<(), _>("operation timed out".to_string())
            };
            assert_eq!(together.look(look).await, Err("operation timed out".into()));
        }
        assert_eq!(asked.load(Ordering::SeqCst), 4);
    }
}
