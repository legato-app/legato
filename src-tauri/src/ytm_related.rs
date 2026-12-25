//! The Related tab beside Up next and Lyrics.

use super::ytm_browse::ask_quietly;
use super::*;
use ytmusic::{Shelf, valid_id};

/// `video`: the song's YouTube id. Works signed out.
#[tauri::command]
pub async fn ytm_related(state: State<'_, AppState>, video: String) -> CmdResult<Vec<Shelf>> {
    // Trust boundary: the id goes into a YouTube request.
    if !valid_id(&video) {
        return Err("Invalid video".into());
    }
    if let Some(hit) = state.cache.ytm_related.get(&video) {
        return Ok((*hit).clone());
    }
    let shelves = ask_quietly(state.ytm_or_public().related_to(&video)).await?;
    // Nothing, or a shape nobody knows: asked again next time.
    if shelves.is_empty() {
        return Ok(shelves);
    }
    Ok((*state.cache.ytm_related.put(&video, shelves)).clone())
}
