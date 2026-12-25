//! YouTube Music accounts: sign-out, which accounts sync, and each source's sync direction.

use super::*;

/// Signs every Google account out of the app; library kept.
#[tauri::command]
pub async fn ytm_sign_out(state: State<'_, AppState>) -> CmdResult<()> {
    ytm::sign_out(&state.app).map_err(err)?;
    let saved = state.lib().set_setting("ytm_accounts", &serde_json::json!([])).map_err(err);
    // Last: what is asked before the accounts change is still the old one's.
    state.cache.forget_account();
    state.cache.status.clear();
    saved
}

#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct YtmAccounts {
    signed_in: bool,
    /// Every Google account and channel in the session.
    accounts: Vec<Account>,
    /// Keys of accounts synced into the library.
    picked: Vec<String>,
}

#[tauri::command]
pub async fn ytm_accounts(state: State<'_, AppState>) -> CmdResult<YtmAccounts> {
    let Some(cookie) = ytm::session(&state.app) else { return Ok(YtmAccounts { signed_in: false, accounts: Vec::new(), picked: Vec::new() }) };
    let accounts = YouTubeMusic::new(&cookie).map_err(err)?.accounts().await.map_err(err)?;
    settle(&state, &accounts).map_err(err)?;
    let picked = state.ytm_picked();
    let picked = if picked.is_empty() { vec!["0".to_string()] } else { picked.iter().map(Account::key).collect() };
    Ok(YtmAccounts { signed_in: true, accounts, picked })
}

/// The accounts another PC picked, found among this session's (`Library::settle_accounts`).
fn settle(state: &AppState, session: &[Account]) -> anyhow::Result<()> {
    let changed = state.lib().settle_accounts(session)?;
    if changed {
        state.cache.forget_account();
        crate::profile::give_shared(&state.app, &state.lib());
        let _ = state.app.emit_to("main", "sync", music_core::syncmode::Merged { settings: 1, ..Default::default() });
    }
    Ok(())
}

/// Another PC's accounts wait: this PC's session is asked for its own, once. No session or no answer: at the next sync, or
/// when Settings shows the accounts.
pub fn find_received(app: &tauri::AppHandle) {
    if !app.state::<AppState>().lib().accounts_to_find() {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        let state = app.state::<AppState>();
        let Some(cookie) = ytm::session(&app) else { return };
        let Ok(ytm) = YouTubeMusic::new(&cookie) else { return };
        // An answer without any account says nothing of who is signed in.
        let Some(session) = ytm.accounts().await.ok().filter(|session| !session.is_empty()) else { return };
        if let Err(error) = settle(&state, &session) {
            crate::diag::warn("syncmode", "the other device's accounts weren't read", &error.to_string());
        }
    });
}

/// Accounts to sync (first one also gets exports).
#[tauri::command]
pub async fn set_ytm_accounts(state: State<'_, AppState>, accounts: Vec<Account>) -> CmdResult<()> {
    if !music_core::ytm_accounts::valid(&accounts) {
        return Err("Invalid accounts".into());
    }
    state.lib().save_shared_setting("ytm_accounts", &serde_json::json!(accounts), music_core::library::now_ms()).map_err(err)?;
    state.cache.forget_account();
    Ok(())
}

pub const NOT_SENT: &str = "Changes made here aren't sent to this YouTube Music account (Settings › Accounts › Sync)";

pub fn ytm_key(y: &YouTubeMusic) -> String {
    format!("youtube:{}", y.account_key())
}

/// Each account's sync direction; missing = both ways.
#[tauri::command]
pub async fn sync_directions(state: State<'_, AppState>) -> CmdResult<serde_json::Value> {
    Ok(state.lib().setting(DIRECTIONS).map_err(err)?.unwrap_or_else(|| serde_json::json!({})))
}

#[tauri::command]
pub async fn set_sync_direction(state: State<'_, AppState>, key: String, direction: Direction) -> CmdResult<()> {
    let lib = state.lib();
    let saved = service_sync::with_direction(lib.setting(DIRECTIONS).map_err(err)?.as_ref(), &key, direction);
    lib.save_shared_setting(DIRECTIONS, &saved, music_core::library::now_ms()).map_err(err)
}
