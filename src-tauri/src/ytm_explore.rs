//! YouTube Music's Explore: new releases, moods, charts, and the pages behind their "More" links. All work signed out.

use super::ytm_browse::ask_quietly;
use super::*;
use ytmusic::{Charts, Explore, MoodGroup, More, MorePage, valid_country, valid_token};

#[tauri::command]
pub async fn ytm_explore(state: State<'_, AppState>) -> CmdResult<Explore> {
    if let Some(hit) = state.cache.ytm_explore.get("") {
        return Ok((*hit).clone());
    }
    let explore = ask_quietly(state.ytm_or_public().explore()).await?;
    Ok((*state.cache.ytm_explore.put_unless(explore.shelves.is_empty(), "", explore)).clone())
}

#[tauri::command]
pub async fn ytm_moods(state: State<'_, AppState>) -> CmdResult<Vec<MoodGroup>> {
    if let Some(hit) = state.cache.ytm_moods.get("") {
        return Ok((*hit).clone());
    }
    let moods = ask_quietly(state.ytm_or_public().mood_groups()).await?;
    Ok((*state.cache.ytm_moods.put_unless(moods.is_empty(), "", moods)).clone())
}

/// `country`: two capital letters, "ZZ" = the whole world.
#[tauri::command]
pub async fn ytm_charts(state: State<'_, AppState>, country: String) -> CmdResult<Charts> {
    // Trust boundary: it goes into a YouTube request.
    if !valid_country(&country) {
        return Err("Invalid country".into());
    }
    if let Some(hit) = state.cache.ytm_charts.get(&country) {
        return Ok((*hit).clone());
    }
    let charts = ask_quietly(state.ytm_or_public().charts(&country)).await?;
    Ok((*state.cache.ytm_charts.put_unless(charts.shelves.is_empty(), &country, charts)).clone())
}

/// `next`: the last page's token.
#[tauri::command]
pub async fn ytm_more(state: State<'_, AppState>, more: More, next: Option<String>) -> CmdResult<MorePage> {
    // Trust boundary: id, params and token go into a YouTube request.
    if !more.valid() || !next.as_deref().is_none_or(valid_token) {
        return Err("Invalid page".into());
    }
    let key = format!("{}/{}", more.key(), next.as_deref().unwrap_or(""));
    if let Some(hit) = state.cache.ytm_more.get(&key) {
        return Ok((*hit).clone());
    }
    let page = ask_quietly(state.ytm_or_public().more_page(&more, next.as_deref())).await?;
    Ok((*state.cache.ytm_more.put_unless(page.shelves.is_empty(), &key, page)).clone())
}
