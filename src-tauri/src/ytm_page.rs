//! A YouTube Music album's or playlist's page, and Save (into the account's library).

use super::ytm_browse::{ask_quietly, change_account};
use super::*;
use ytmusic::{ListPage, valid_id};

/// Signed out: the public page.
#[tauri::command]
pub async fn ytm_page(state: State<'_, AppState>, list: ListRef) -> CmdResult<ListPage> {
    // Trust boundary: the id goes into a YouTube request. A radio has no page.
    if !list.valid() || !matches!(list, ListRef::Browse { .. }) {
        return Err("Invalid list".into());
    }
    let key = list.key();
    if let Some(hit) = state.cache.ytm_pages.get(&key) {
        return Ok((*hit).clone());
    }
    let page = ask_quietly(state.ytm_or_public().page(&list)).await?;
    // Cut short: asked whole again next time.
    if !page.complete {
        return Ok(page);
    }
    Ok((*state.cache.ytm_pages.put(&key, page)).clone())
}

/// `save_id`, `account`: the page's. Another account picked since then: refused, the page said what the last one saved.
#[tauri::command]
pub async fn ytm_save(state: State<'_, AppState>, list: ListRef, save_id: String, account: String, on: bool) -> CmdResult<()> {
    if !list.valid() || !valid_id(&save_id) {
        return Err("Invalid list".into());
    }
    if state.ytm().is_some_and(|now| now.account_key() != account) {
        return Err("The YouTube Music account changed: open the page again".into());
    }
    let id = save_id.as_str();
    change_account(&state, |account| async move { account.save_list(id, on).await }).await?;
    // The page kept says so too, with no request; what the library lists has changed.
    let key = list.key();
    if let Some(page) = state.cache.ytm_pages.get(&key) {
        state.cache.ytm_pages.put(&key, ListPage { saved: Some(on), ..(*page).clone() });
    }
    state.cache.ytm_library.clear();
    Ok(())
}
