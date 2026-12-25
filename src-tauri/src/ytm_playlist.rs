//! A YouTube Music playlist changed from here (its name, description, privacy), and a new one made on the account.

use super::ytm_browse::ask_quietly;
use super::*;
use std::collections::BTreeMap;
use ytmusic::{Created, PlaylistChange, PlaylistDetails, YouTubeMusic, details_of_owner};

/// The account each playlist was seen to belong to (YouTube id → account key) when its details were read: the only one a
/// change is ever sent with.
static OWNERS: Mutex<BTreeMap<String, String>> = Mutex::new(BTreeMap::new());

/// The account took the change and the library didn't: said, as the next sync brings it.
const NOT_HERE: &str = "Done on YouTube Music, not here";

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
    let list = playlist.as_str();
    let (details, owner) = ask_quietly(with_ytm(&state, |accounts| async move { details_of_owner(&accounts, list).await })).await?;
    let mut owners = OWNERS.lock().unwrap();
    match owner {
        Some(key) => owners.insert(playlist, key),
        None => owners.remove(&playlist),
    };
    Ok(details)
}

#[tauri::command]
pub async fn ytm_playlist_save(state: State<'_, AppState>, id: i64, change: PlaylistChange) -> CmdResult<()> {
    if !change.valid() {
        return Err("Invalid playlist details".into());
    }
    let playlist = youtube_id(&state, id)?;
    let owner = OWNERS.lock().unwrap().get(&playlist).cloned().ok_or("Only playlists you own on YouTube Music can be changed.")?;
    if !state.direction(&format!("youtube:{owner}")).pushes() {
        return Err(NOT_SENT.into());
    }
    let (list, key, asked) = (playlist.as_str(), owner.as_str(), &change);
    let by_owner = |accounts: Vec<YouTubeMusic>| async move {
        let account = accounts.into_iter().find(|account| account.account_key() == key).context("That Google account isn't synced any more")?;
        account.change_playlist(list, asked).await
    };
    ask_quietly(with_ytm(&state, by_owner)).await?;
    state.cache.ytm_pages.clear();
    state.cache.ytm_library.clear();
    if let Some(name) = &change.name {
        state.lib().rename_imported(id, name).map_err(|e| format!("{NOT_HERE}: {}", err(e)))?;
    }
    Ok(())
}

/// A private playlist on the account with these library songs, and its row here.
#[tauri::command]
pub async fn ytm_playlist_create(name: String, track_ids: Vec<i64>) -> CmdResult<Created> {
    let _ = (name, track_ids);
    Err("Not built yet".into())
}
