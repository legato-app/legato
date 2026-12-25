//! What the account saved on YouTube Music (albums, artists, uploads), read live.

use super::ytm_browse::{ask_account, kept};
use super::*;
use ytmusic::{LibraryPage, LibraryPart, valid_token};

/// `next`: the last page's token. Signed out: an error, the page offers to sign in instead of asking.
#[tauri::command]
pub async fn ytm_library(state: State<'_, AppState>, part: LibraryPart, next: Option<String>) -> CmdResult<LibraryPage> {
    let next = next.as_deref();
    // Trust boundary: the token goes into a YouTube request.
    if !next.is_none_or(valid_token) {
        return Err("Invalid page".into());
    }
    let key = format!("{part:?}/{}", next.unwrap_or(""));
    // Nothing saved yet: asked again next time, the user may have just saved their first.
    kept(&state.cache.ytm_library, &key, |page| page.items.is_empty(), ask_account(&state, |account| async move { account.library(part, next).await })).await
}
