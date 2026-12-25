//! YouTube Music's Explore: new releases, moods, charts, and the pages behind their "More" links. All work signed out.

use super::ytm_browse::{ask_quietly, kept};
use super::*;
use ytmusic::{Charts, Explore, MoodGroup, More, MorePage, valid_country, valid_token};

#[tauri::command]
pub async fn ytm_explore(state: State<'_, AppState>) -> CmdResult<Explore> {
    kept(&state.cache.ytm_explore, "", |explore| explore.shelves.is_empty(), ask_quietly(async { state.ytm_or_public().explore().await })).await
}

#[tauri::command]
pub async fn ytm_moods(state: State<'_, AppState>) -> CmdResult<Vec<MoodGroup>> {
    kept(&state.cache.ytm_moods, "", |groups| groups.is_empty(), ask_quietly(async { state.ytm_or_public().mood_groups().await })).await
}

/// `country`: two capital letters, "ZZ" = the whole world.
#[tauri::command]
pub async fn ytm_charts(state: State<'_, AppState>, country: String) -> CmdResult<Charts> {
    // Trust boundary: it goes into a YouTube request.
    if !valid_country(&country) {
        return Err("Invalid country".into());
    }
    kept(&state.cache.ytm_charts, &country, |charts| charts.shelves.is_empty(), ask_quietly(async { state.ytm_or_public().charts(&country).await })).await
}

/// `next`: the last page's token.
#[tauri::command]
pub async fn ytm_more(state: State<'_, AppState>, more: More, next: Option<String>) -> CmdResult<MorePage> {
    // Trust boundary: id, params and token go into a YouTube request.
    if !more.valid() || !next.as_deref().is_none_or(valid_token) {
        return Err("Invalid page".into());
    }
    let key = format!("{}/{}", more.key(), next.as_deref().unwrap_or(""));
    kept(&state.cache.ytm_more, &key, |page| page.shelves.is_empty(), ask_quietly(async { state.ytm_or_public().more_page(&more, next.as_deref()).await })).await
}
