//! Artists followed on YouTube Music.

use super::ytm_browse::{ask_account, change_account};
use super::*;
use ytmusic::{ArtistLink, valid_channel};

#[tauri::command]
pub async fn ytm_follow(state: State<'_, AppState>, channel: String, on: bool) -> CmdResult<()> {
    // Trust boundary: the id goes into a YouTube request.
    if !valid_channel(&channel) {
        return Err("Invalid channel".into());
    }
    let id = channel.as_str();
    change_account(&state, |account| async move { account.follow(id, on).await }).await?;
    state.cache.ytm_followed.clear();
    state.cache.ytm_library.clear();
    Ok(())
}

#[tauri::command]
pub async fn ytm_followed(state: State<'_, AppState>) -> CmdResult<Vec<ArtistLink>> {
    if let Some(hit) = state.cache.ytm_followed.get("") {
        return Ok((*hit).clone());
    }
    let artists = ask_account(&state, |account| async move { account.followed().await }).await?;
    Ok((*state.cache.ytm_followed.put("", artists)).clone())
}
