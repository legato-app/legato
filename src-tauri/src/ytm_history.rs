//! The account's listening history on YouTube Music. Read only.

use super::ytm_browse::ask_account;
use super::*;
use ytmusic::HistoryDay;

#[tauri::command]
pub async fn ytm_history(state: State<'_, AppState>) -> CmdResult<Vec<HistoryDay>> {
    if let Some(hit) = state.cache.ytm_history.get("") {
        return Ok((*hit).clone());
    }
    let days = ask_account(&state, |account| async move { account.history().await }).await?;
    Ok((*state.cache.ytm_history.put("", days)).clone())
}
