//! The Related tab beside Up next and Lyrics.

use super::ytm_browse::{ask_quietly, kept};
use super::*;
use ytmusic::{Shelf, valid_id};

/// `video`: the song's YouTube id. Works signed out.
#[tauri::command]
pub async fn ytm_related(state: State<'_, AppState>, video: String) -> CmdResult<Vec<Shelf>> {
    // Trust boundary: the id goes into a YouTube request.
    if !valid_id(&video) {
        return Err("Invalid video".into());
    }
    kept(&state.cache.ytm_related, &video, |shelves| shelves.is_empty(), ask_quietly(async { state.ytm_or_public().related_to(&video).await })).await
}
