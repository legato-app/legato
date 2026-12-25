//! Before songs play, the shell tells the engine what it knows of them: where a file's music starts and ends (Skip
//! silences) and how loud each song is (Volume normalisation, docs/notes/ideas/volume.md). Quick answers first: the cache
//! (SQLite by path and modified time), ReplayGain tags, a server's figure, the start of the playing file (the scan stops
//! at its first loud window). The rest comes from one background decode per file, once, which gives both. Nothing is
//! decoded at scan time; with Volume normalisation on, the library is measured little by little (`loudness_scan`).

use crate::{AppState, quiet};
use music_player::level::{Loudness, SongLoudness, analyse, to_play};
use music_player::silence::leading;
use music_player::{Command, Trim};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{Mutex, PoisonError};
use std::time::{Duration, UNIX_EPOCH};
use tauri::{AppHandle, Manager, State};

/// Files looked at per call: the playing one and the next ones of its gapless run.
const NEAR: usize = 4;
/// Being decoded in full now (a second call for the same file waits for the first one's answer).
static BUSY: Mutex<Option<HashSet<PathBuf>>> = Mutex::new(None);
/// The longest wait for another call's decode of the same file.
const WAIT: Duration = Duration::from_secs(30);
/// An album longer than this is not measured whole for its loudness: its songs play at their own.
const ALBUM_MOST: usize = 100;
/// A server song has no modified time: the `modified` its kept loudness goes by.
const SERVER_SONG: i64 = 0;
/// `local_prepare` calls so far: a new one stops measuring the album of the one before.
static CALLS: AtomicUsize = AtomicUsize::new(0);

fn modified(path: &Path) -> Option<i64> {
    Some(std::fs::metadata(path).ok()?.modified().ok()?.duration_since(UNIX_EPOCH).ok()?.as_millis() as i64)
}

/// What is known of a song's loudness without decoding it.
enum Look {
    Known(SongLoudness),
    /// A file to decode, modified then.
    Unmeasured(i64),
    /// Measured silent, unreadable, or a server song nobody measured.
    Nothing,
}

fn look(state: &AppState, path: &Path) -> Look {
    let key = path.to_string_lossy();
    let kept = |modified| state.lib().cached_loudness(&key, modified).ok().flatten().map(|(lufs, peak)| SongLoudness::measured(Loudness { lufs, peak }));
    if music_player::http::is_remote(path) {
        return crate::servers::known_loudness(path).or_else(|| kept(SERVER_SONG).flatten()).map_or(Look::Nothing, Look::Known);
    }
    let Some(modified) = modified(path) else { return Look::Nothing };
    // Tags win over a measure: a scanner's album gain too.
    if let Some(rg) = music_core::local::replay_gain(path) {
        return Look::Known(SongLoudness::tagged(rg.track_db, rg.track_peak, rg.album));
    }
    kept(modified).map_or(Look::Unmeasured(modified), |found| found.map_or(Look::Nothing, Look::Known))
}

/// The songs about to play and the albums they play in, with what is known of their loudness.
struct Run {
    near: Vec<PathBuf>,
    albums: Vec<Vec<PathBuf>>,
    album_gain: bool,
    known: HashMap<PathBuf, SongLoudness>,
    unmeasured: Vec<(PathBuf, i64)>,
}

impl Run {
    fn look(&mut self, state: &AppState) {
        self.unmeasured.clear();
        for path in self.near.iter().chain(self.albums.iter().flatten()) {
            if self.known.contains_key(path) || self.unmeasured.iter().any(|(p, _)| p == path) {
                continue;
            }
            match look(state, path) {
                Look::Known(loudness) => {
                    self.known.insert(path.clone(), loudness);
                }
                Look::Unmeasured(modified) => self.unmeasured.push((path.clone(), modified)),
                Look::Nothing => {}
            }
        }
    }

    fn tell(&self, state: &AppState) {
        let list = to_play(&self.near, &self.albums, self.album_gain, &self.known);
        if !list.is_empty() {
            state.player.send(Command::Loudness { list });
        }
    }
}

/// Tells the engine the silences (`silence`) and the loudness (`loudness`) of the first songs of a run, before it plays
/// them. `albums`: the files of each album they play in order (`to_play`). Best effort: an unreadable file plays as it is.
#[tauri::command]
pub async fn local_prepare(state: State<'_, AppState>, paths: Vec<String>, silence: bool, loudness: bool, albums: Vec<Vec<String>>, album_gain: bool) -> Result<(), String> {
    let call = CALLS.fetch_add(1, Ordering::Relaxed) + 1;
    let near: Vec<PathBuf> = paths.into_iter().take(NEAR).map(PathBuf::from).collect();
    let albums = albums.into_iter().take(NEAR).filter(|songs| songs.len() <= ALBUM_MOST).map(|songs| songs.into_iter().map(PathBuf::from).collect()).collect();
    let mut run = Run { near, albums, album_gain, known: HashMap::new(), unmeasured: Vec::new() };
    let app = state.app.clone();
    // Quick, before the song starts: only the playing file's start is scanned, the next ones wait for the background
    // pass, so a press on play never waits on four files.
    let (mut run, untrimmed) = tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        if loudness {
            run.look(&state);
            if run.near.iter().any(|path| !run.known.contains_key(path)) {
                let usual = |server| state.lib().usual_loudness(server).ok().flatten();
                state.player.send(Command::UsualLoudness { file: usual(false), server: usual(true) });
            }
            run.tell(&state);
        }
        let (mut trims, mut untrimmed) = (Vec::new(), Vec::new());
        for path in run.near.iter().filter(|p| silence && !music_player::http::is_remote(p)) {
            let Some(modified) = modified(path) else { continue };
            match state.lib().cached_silence(&path.to_string_lossy(), modified).ok().flatten() {
                Some((start_ms, end_ms, total_ms)) => trims.push((path.clone(), Trim { start_ms, end_ms, total_ms })),
                None => untrimmed.push((path.clone(), modified)),
            }
        }
        if let Some((path, _)) = untrimmed.first()
            && let Ok(trim) = leading(path)
        {
            trims.push((path.clone(), trim));
        }
        if !trims.is_empty() {
            state.player.send(Command::Trims { list: trims });
        }
        (run, untrimmed)
    })
    .await
    .map_err(|e| e.to_string())?;
    if loudness && crate::servers::ask_loudness(&run.near).await {
        run.look(&state);
        run.tell(&state);
    }
    if untrimmed.is_empty() && run.unmeasured.is_empty() {
        return Ok(());
    }
    let app = state.app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let state = app.state::<AppState>();
        let (near, rest): (Vec<_>, Vec<_>) = std::mem::take(&mut run.unmeasured).into_iter().partition(|(path, _)| run.near.contains(path));
        let quiet_too = untrimmed.iter().filter(|file| !near.contains(file)).cloned().collect::<Vec<_>>();
        for (path, modified) in near.into_iter().chain(quiet_too) {
            let Some((trim, loud, _)) = measure(&app, &path, modified, false) else { continue };
            if untrimmed.iter().any(|(p, _)| *p == path) {
                state.player.send(Command::Trims { list: vec![(path.clone(), trim)] });
            }
            if let Some(found) = SongLoudness::measured(loud).filter(|_| loudness) {
                run.known.entry(path).or_insert(found);
                run.tell(&state);
            }
        }
        // The rest of the album: its loudness is there for its next song.
        let mut more = false;
        for (path, modified) in rest {
            if CALLS.load(Ordering::Relaxed) != call {
                return;
            }
            if let Some(found) = on_disk(&path).then(|| measure(&app, &path, modified, true)).flatten().and_then(|(_, loud, _)| SongLoudness::measured(loud)) {
                run.known.insert(path, found);
                more = true;
            }
        }
        if more {
            run.tell(&state);
        }
    });
    Ok(())
}

/// Not kept online only (OneDrive…): reading such a file would download it.
fn on_disk(path: &Path) -> bool {
    std::fs::metadata(path).is_ok_and(|meta| !(music_core::filesync::census::real().online_only)(path, &meta))
}

/// The file itself can be read now: what can't be decoded of it never will be. A drive gone or a file held by another
/// app is no answer, it is tried again another time.
fn opens(path: &Path) -> bool {
    std::fs::File::open(path).is_ok()
}

/// Trust boundary: a server song heard through, how loud it was (its server gave no figure). A radio or a podcast isn't
/// kept: neither plays the same twice.
fn worth_keeping(path: &str, lufs: f32, peak: f32) -> bool {
    use music_player::http::{PODCAST, PREFIX, RADIO};
    let song = path.strip_prefix(PREFIX).is_some_and(|rest| !rest.is_empty() && !rest.starts_with(RADIO) && !rest.starts_with(PODCAST));
    song && path.len() <= 1000 && (-70.0..=10.0).contains(&lufs) && (0.0..=16.0).contains(&peak)
}

#[tauri::command]
pub async fn keep_loudness(state: State<'_, AppState>, path: String, lufs: f32, peak: f32) -> Result<(), String> {
    if !worth_keeping(&path, lufs, peak) {
        return Err("Not a song's loudness".into());
    }
    state.lib().save_loudness(&path, SERVER_SONG, Some(lufs), peak).map_err(|e| e.to_string())
}

/// Volume normalisation: up to `limit` files of the library nobody measured yet, one after the other, out of the way. Returns
/// how many were measured (0: none left, or on battery).
#[tauri::command]
pub async fn loudness_scan(state: State<'_, AppState>, limit: usize) -> Result<usize, String> {
    if cfg!(mobile) || !quiet::on_mains() {
        return Ok(0);
    }
    let limit = limit.min(10);
    // Some of them may be gone or online only: more are looked at than measured.
    let files = state.lib().unmeasured_local(limit * 10).map_err(|e| e.to_string())?;
    let app = state.app.clone();
    let measured = tauri::async_runtime::spawn_blocking(move || {
        let there = files.into_iter().map(PathBuf::from).filter(|path| on_disk(path)).filter_map(|path| modified(&path).map(|m| (path, m)));
        there
            .take(limit)
            .filter(|(path, modified)| {
                let measured = measure(&app, path, *modified, true).is_some();
                // Can't be decoded: kept as silent, or it would come back for ever.
                let broken = !measured && opens(path);
                if broken {
                    let _ = app.state::<AppState>().lib().save_loudness(&path.to_string_lossy(), *modified, None, 0.0);
                }
                measured || broken
            })
            .count()
    });
    measured.await.map_err(|e| e.to_string())
}

/// What a local song's ends hold, as the earlier measures kept them (silence at the start and the end, loudness).
#[derive(serde::Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SongEnds {
    pub track_id: i64,
    /// Silence before the music, ms.
    pub head_ms: u64,
    /// Silence after the music, ms.
    pub tail_ms: u64,
    /// Integrated loudness, LUFS; none for a file measured silent.
    pub lufs: Option<f32>,
}

/// The kept silence `(start, end, total)` and loudness of a file → its ends.
fn ends_of(track_id: i64, silence: (u64, Option<u64>, u64), lufs: Option<f32>) -> SongEnds {
    let (start, end, total) = silence;
    SongEnds { track_id, head_ms: start.min(total), tail_ms: end.map_or(0, |e| total.saturating_sub(e)), lufs }
}

/// What is already known of these songs' ends (local files that played or were measured; nothing is decoded here), for
/// Settings › Playback › Sweet fades. Eight songs at most; a song with no measure is left out.
#[tauri::command]
pub async fn song_ends(state: State<'_, AppState>, track_ids: Vec<i64>) -> Result<Vec<SongEnds>, String> {
    let lib = state.lib();
    let mut out = Vec::new();
    for id in track_ids.into_iter().take(8) {
        let Some(path) = lib.local_path(id).map_err(|e| e.to_string())? else { continue };
        let Some(modified) = modified(Path::new(&path)) else { continue };
        let Some(silence) = lib.cached_silence(&path, modified).ok().flatten() else { continue };
        let lufs = lib.cached_loudness(&path, modified).ok().flatten().and_then(|(lufs, _)| lufs);
        out.push(ends_of(id, silence, lufs));
    }
    Ok(out)
}

fn busy() -> std::sync::MutexGuard<'static, Option<HashSet<PathBuf>>> {
    BUSY.lock().unwrap_or_else(PoisonError::into_inner)
}

/// One full decode of a local file, its answers kept (silences, loudness, shape); the same file being decoded by another
/// call: that one's answers, once it is done. None when the file can't be read. `quiet`: the decode stays out of the way; what
/// follows doesn't, or the library would stay locked for as long as the slowest disk priority takes to write.
fn measure(app: &AppHandle, path: &Path, modified: i64, quiet: bool) -> Option<(Trim, Loudness, Vec<u8>)> {
    let key = path.to_string_lossy().into_owned();
    let state = app.state::<AppState>();
    if !busy().get_or_insert_default().insert(path.to_path_buf()) {
        let start = std::time::Instant::now();
        while busy().get_or_insert_default().contains(path) && start.elapsed() < WAIT {
            std::thread::sleep(Duration::from_millis(100));
        }
        let lib = state.lib();
        let (start_ms, end_ms, total_ms) = lib.cached_silence(&key, modified).ok().flatten()?;
        let (lufs, peak) = lib.cached_loudness(&key, modified).ok().flatten()?;
        let shape = lib.cached_waveform(&key, modified).ok().flatten().unwrap_or_default();
        return Some((Trim { start_ms, end_ms, total_ms }, Loudness { lufs, peak }, shape));
    }
    let found = {
        let _quiet = quiet.then(quiet::Quiet::start);
        analyse(path).ok()
    };
    if let Some((t, loud, shape)) = &found {
        let lib = state.lib();
        let _ = lib.save_silence(&key, modified, t.start_ms, t.end_ms, t.total_ms);
        let _ = lib.save_loudness(&key, modified, loud.lufs, loud.peak);
        if !shape.is_empty() {
            let _ = lib.save_waveform(&key, modified, shape);
        }
    }
    busy().get_or_insert_default().remove(path);
    found
}

/// A local file's shape for the seek bar (Settings › Appearance › Progress bar › Song's shape): the cache, else one full
/// decode now, which keeps its silences and loudness too. None when it can't be read. Local files only: a stream's
/// audio is never taken for it.
#[tauri::command]
pub async fn local_waveform(state: State<'_, AppState>, path: String) -> Result<Option<Vec<u8>>, String> {
    let path = PathBuf::from(path);
    let Some(m) = modified(&path) else { return Ok(None) };
    if let Some(shape) = state.lib().cached_waveform(&path.to_string_lossy(), m).map_err(|e| e.to_string())? {
        return Ok(Some(shape));
    }
    let app = state.app.clone();
    let found = tauri::async_runtime::spawn_blocking(move || measure(&app, &path, m, false)).await.map_err(|e| e.to_string())?;
    Ok(found.map(|(_, _, shape)| shape).filter(|s| !s.is_empty()))
}

#[cfg(test)]
mod ends_tests {
    use super::ends_of;

    #[test]
    fn silences_become_head_and_tail() {
        let e = ends_of(7, (1200, Some(178_000), 180_000), Some(-14.5));
        assert_eq!((e.track_id, e.head_ms, e.tail_ms, e.lufs), (7, 1200, 2000, Some(-14.5)));
        let none = ends_of(8, (0, None, 90_000), None);
        assert_eq!((none.head_ms, none.tail_ms), (0, 0));
        // A forged cache row cannot make a negative tail or a head past the end.
        let odd = ends_of(9, (500_000, Some(900_000), 100_000), None);
        assert_eq!((odd.head_ms, odd.tail_ms), (100_000, 0));
    }
}

#[cfg(test)]
mod keep_tests {
    use super::{opens, worth_keeping};

    #[test]
    fn a_file_that_cannot_be_opened_now_is_not_taken_for_a_broken_one() {
        let broken = std::env::temp_dir().join(format!("legato-broken-{}.mp3", std::process::id()));
        std::fs::write(&broken, b"not a song").unwrap();
        assert!(opens(&broken));
        std::fs::remove_file(&broken).unwrap();
        assert!(!opens(&broken));
    }

    #[test]
    fn only_a_server_songs_plausible_loudness_is_kept() {
        assert!(worth_keeping("server:s1:a", -9.5, 1.0));
        for path in ["C:\\Music\\a.mp3", "server:", "server:radio:https://a.example/", "server:podcast:https://a.example/a.mp3"] {
            assert!(!worth_keeping(path, -9.5, 1.0), "{path}");
        }
        for (lufs, peak) in [(f32::NAN, 1.0), (-90.0, 1.0), (40.0, 1.0), (-9.5, -1.0), (-9.5, f32::INFINITY)] {
            assert!(!worth_keeping("server:s1:a", lufs, peak), "{lufs} {peak}");
        }
    }
}
