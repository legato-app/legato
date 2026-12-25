//! The library for the interface: songs and playlists, changes since a version, local folders and their rescans, a pasted link added.

use music_core::local::{self, CountedFolder};
use std::collections::BTreeMap;
use super::*;

#[derive(Serialize, ts_rs::TS)]
#[ts(export)]
pub struct LibraryData {
    tracks: Vec<LibraryTrack>,
    playlists: Vec<LibraryPlaylist>,
    /// Track ids of every playlist in order: covers (first song, grid of 4) are picked from them.
    orders: HashMap<i64, Vec<i64>>,
    /// The songs folded into another, (old id, kept id): what the interface keeps by song id follows them.
    merged: Vec<(i64, i64)>,
}

/// The whole library. After an edit, `library_changes` brings what changed instead.
#[tauri::command]
pub async fn library(state: State<'_, AppState>) -> CmdResult<Response> {
    // Lock held while computing: no write can slip between the version read, the answer and the change log emptied.
    let lib = state.lib();
    let answer = state.cache.library.get_or((), lib.versions.library(), || {
        serde_json::to_string(&LibraryData { tracks: lib.tracks().map_err(err)?, playlists: lib.playlists().map_err(err)?, orders: lib.playlist_orders().map_err(err)?, merged: lib.merged_ids().map_err(err)? }).map_err(err)
    })?;
    lib.forget_changes().map_err(err)?;
    Ok(json(answer))
}

/// Songs and playlists written since the last library read (any write: likes, edits, syncs, Sync Mode), whole rows. None =
/// more than a few thousand songs: read the library whole.
#[tauri::command]
pub async fn library_changes(state: State<'_, AppState>) -> CmdResult<Option<Changes>> {
    state.lib().take_changes(5_000).map_err(err)
}

#[tauri::command]
pub async fn playlist_tracks(state: State<'_, AppState>, id: i64) -> CmdResult<Response> {
    let lib = state.lib();
    let answer = state.cache.playlist.get_or(id, lib.versions.library(), || serde_json::to_string(&lib.playlist_tracks(id).map_err(err)?).map_err(err))?;
    Ok(json(answer))
}

pub fn folders(lib: &Library) -> Vec<String> {
    lib.setting_as("folders").unwrap_or_default()
}

/// Audio files dropped on their own, outside the watched folders (`folders::add_dropped`).
pub fn loose_files(lib: &Library) -> Vec<String> {
    lib.setting_as("files").unwrap_or_default()
}

/// What the library's local files come from: the watched folders, and the files dropped on their own.
fn local_roots(lib: &Library) -> Vec<PathBuf> {
    folders(lib).into_iter().chain(loose_files(lib)).map(PathBuf::from).collect()
}

/// The library follows its folders and loose files as they are saved (`local::mirror`), off the IPC thread. Returns the
/// local file count. Save a new folder list first.
pub async fn rescan(app: &tauri::AppHandle) -> CmdResult<usize> {
    scan(app, |lib, progress| local::mirror(lib, &local_roots, progress)).await
}

/// The scan at launch (`deferred.rs`): what changed in the folders while Legato was closed. None = nothing did.
#[cfg(desktop)]
pub async fn rescan_changed(app: &tauri::AppHandle) -> CmdResult<Option<usize>> {
    scan(app, |lib, progress| local::mirror_changed(lib, &local_roots, progress)).await
}

type Progress<'a> = &'a (dyn Fn(usize, usize) + Sync);

/// Files read so far, told to the interface (at most every 200 ms, and the last): Songs shows it while a big folder reads.
async fn scan<T: Send + 'static>(app: &tauri::AppHandle, run: impl FnOnce(&Mutex<Library>, Progress) -> anyhow::Result<T> + Send + 'static) -> CmdResult<T> {
    let app = app.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let last = std::sync::atomic::AtomicU64::new(0);
        let started = std::time::Instant::now();
        run(&app.state::<AppState>().lib, &|done, total| {
            let now = started.elapsed().as_millis() as u64;
            if done == total || now >= last.load(Ordering::Relaxed) + 200 {
                last.store(now, Ordering::Relaxed);
                let _ = app.emit("scan-progress", [done, total]);
            }
        })
    })
    .await
    .map_err(err)?
    .map_err(err)
}

#[tauri::command]
pub async fn local_folders(state: State<'_, AppState>) -> CmdResult<Vec<String>> {
    Ok(folders(&state.lib()))
}

#[tauri::command]
pub async fn set_local_folders(state: State<'_, AppState>, folders: Vec<String>) -> CmdResult<usize> {
    // Trust boundary: absolute folders, a new one only if it exists; one already saved stays while its drive is unplugged.
    let clean = music_core::local::keep_watched(folders, &self::folders(&state.lib()));
    // With its time: the profiles share the folders, the newest choice winning.
    state.lib().save_shared_setting("folders", &serde_json::json!(clean), music_core::library::now_ms()).map_err(err)?;
    crate::profile::give_shared(&state.app, &state.lib());
    folders::watch(&state.app, &clean);
    rescan(&state.app).await
}

/// The user's Music and Downloads folders with their songs counted, offered before either is watched. The paths are
/// the system's own: none comes from the page.
#[tauri::command]
pub async fn count_songs(app: tauri::AppHandle) -> CmdResult<Vec<CountedFolder>> {
    use tauri::Manager;
    let offered: Vec<PathBuf> = [app.path().audio_dir(), app.path().download_dir()].into_iter().flatten().collect();
    tauri::async_runtime::spawn_blocking(move || offered.iter().map(|folder| local::count_songs(folder, local::COUNT_MOST, local::COUNT_TIME)).collect()).await.map_err(err)
}

/// A folder picked in Android's folder picker (`MainActivity.kt`, `FolderTree.kt`): its real path, once it reads. None when
/// Legato can't read it (another provider, a volume with no folder, a folder Android hides): never watched, since a scan
/// that reads nothing would take its songs out of the library.
#[tauri::command]
pub async fn picked_folder(authority: String, id: String, volumes: HashMap<String, String>) -> CmdResult<Option<String>> {
    let Some(path) = local::tree_path(&authority, &id, &volumes) else { return Ok(None) };
    let reads = tauri::async_runtime::spawn_blocking({
        let path = PathBuf::from(&path);
        move || path.is_dir() && std::fs::read_dir(&path).is_ok()
    })
    .await
    .map_err(err)?;
    Ok(reads.then_some(path))
}

#[tauri::command]
pub async fn rescan_local(state: State<'_, AppState>) -> CmdResult<usize> {
    // The user's word: a folder emptied under a watched one is empty, not a drive to wait for.
    scan(&state.app, |lib, progress| local::mirror_asked(lib, &local_roots, progress)).await
}

/// Each playlist's cover layout (`music_core::cover_layouts`).
#[tauri::command]
pub async fn cover_layouts(state: State<'_, AppState>) -> CmdResult<BTreeMap<String, String>> {
    Ok(state.lib().setting_as(music_core::cover_layouts::ROW).unwrap_or_default())
}

/// One playlist's cover layout set (None: taken off), stamped for Sync Mode. Returns them all.
#[tauri::command]
pub async fn set_cover_layout(state: State<'_, AppState>, key: String, layout: Option<String>) -> CmdResult<BTreeMap<String, String>> {
    use music_core::cover_layouts::{ROW, set_layout};
    let lib = state.lib();
    let row = set_layout(lib.setting(ROW).map_err(err)?.as_ref(), &key, layout.as_deref()).map_err(err)?;
    lib.save_shared_setting(ROW, &row, music_core::library::now_ms()).map_err(err)?;
    Ok(lib.setting_as(ROW).unwrap_or_default())
}

/// Pasted link → library track: a YouTube video, or another service's song found on YouTube (`links::song_link`). Returns its library id, and
/// "Artist – Title" for the notice.
#[tauri::command]
pub async fn add_link(state: State<'_, AppState>, url: String) -> CmdResult<(i64, String)> {
    // Trust boundary: clipboard text.
    if url.len() > 2048 {
        return Err("Link too long".into());
    }
    let url = url.trim();
    let t = match links::song_link(&state, url).await? {
        Some(t) => t,
        None => youtube_link(&state, url).await.map_err(err)?,
    };
    let id = {
        // Added by hand: a song removed earlier comes back.
        let lib = state.lib();
        lib.unremove(&t).map_err(err)?;
        lib.upsert_track(&t).map_err(err)?
    };
    Ok((id, format!("{} – {}", t.artist, t.title)))
}
