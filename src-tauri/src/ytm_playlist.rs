//! A YouTube Music playlist changed from here (its name, description, privacy), and a new one made on the account.

use super::ytm_browse::{ask_account, change_account};
use super::*;
use ytmusic::{Created, PlaylistChange, PlaylistDetails};

/// The YouTube id of an imported playlist. Liked Music has no details to change.
fn youtube_id(state: &AppState, id: i64) -> CmdResult<String> {
    let playlists = state.lib().playlists().map_err(err)?;
    let found = playlists.into_iter().find(|p| p.id == id && p.source == Source::Youtube && !p.custom && !p.source_id.starts_with("LM"));
    found.map(|p| p.source_id).ok_or_else(|| "Not a YouTube Music playlist".into())
}

/// `id`: the playlist's row in the library.
#[tauri::command]
pub async fn ytm_playlist_details(state: State<'_, AppState>, id: i64) -> CmdResult<PlaylistDetails> {
    let playlist = youtube_id(&state, id)?;
    let playlist = playlist.as_str();
    ask_account(&state, |account| async move { account.playlist_details(playlist).await }).await
}

#[tauri::command]
pub async fn ytm_playlist_save(state: State<'_, AppState>, id: i64, change: PlaylistChange) -> CmdResult<()> {
    if !change.valid() {
        return Err("Invalid playlist details".into());
    }
    let playlist = youtube_id(&state, id)?;
    let (playlist, change) = (playlist.as_str(), &change);
    change_account(&state, |account| async move { account.change_playlist(playlist, change).await }).await
}

/// A private playlist on the account with these library songs, and its row here.
#[tauri::command]
pub async fn ytm_playlist_create(name: String, track_ids: Vec<i64>) -> CmdResult<Created> {
    let _ = (name, track_ids);
    Err("Not built yet".into())
}
