//! Artists followed on YouTube Music.

use super::ytm_browse::{ask_account, change_account};
use super::*;
use ytmusic::{ArtistLink, valid_channel};

/// One at a time: a page opened during a change waits for the account's answer, two opened at once read the list once.
static TURN: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());

/// The list kept, after a change the account took: right with no new reading. None: it has to be read again (the artist
/// left is in it under another id). An artist just followed has no name here until then.
fn after(mut kept: Vec<ArtistLink>, channel: &str, on: bool) -> Option<Vec<ArtistLink>> {
    let before = kept.len();
    kept.retain(|artist| artist.channel.as_deref() != Some(channel));
    if on {
        kept.push(ArtistLink { name: String::new(), channel: Some(channel.into()) });
        return Some(kept);
    }
    (kept.len() < before).then_some(kept)
}

/// The account whose artists these are: another one's list is never taken for its own.
fn account_key(state: &AppState) -> String {
    state.ytm().map(|account| ytm_key(&account)).unwrap_or_default()
}

/// `channel`: the artist page's `follow_id`.
#[tauri::command]
pub async fn ytm_follow(state: State<'_, AppState>, channel: String, on: bool) -> CmdResult<()> {
    // Trust boundary: the id goes into a YouTube request.
    if !valid_channel(&channel) {
        return Err("Invalid channel".into());
    }
    let _turn = TURN.lock().await;
    let key = account_key(&state);
    let id = channel.as_str();
    change_account(&state, |account| async move { account.follow(id, on).await }).await?;
    let kept = state.cache.ytm_followed.get(&key).and_then(|list| after((*list).clone(), id, on));
    state.cache.ytm_followed.clear();
    if let Some(list) = kept {
        state.cache.ytm_followed.put(&key, list);
    }
    state.cache.ytm_library.clear();
    Ok(())
}

#[tauri::command]
pub async fn ytm_followed(state: State<'_, AppState>) -> CmdResult<Vec<ArtistLink>> {
    let _turn = TURN.lock().await;
    let key = account_key(&state);
    if let Some(hit) = state.cache.ytm_followed.get(&key) {
        return Ok((*hit).clone());
    }
    let artists = ask_account(&state, |account| async move { account.followed().await }).await?;
    Ok((*state.cache.ytm_followed.put(&key, artists)).clone())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_list_kept_follows_a_change() {
        let link = |name: &str, channel: &str| ArtistLink { name: name.into(), channel: Some(channel.into()) };
        let list = vec![link("Glass Harbour", "UC1"), link("Tidewater", "UC2")];
        assert_eq!(after(list.clone(), "UC1", false), Some(vec![link("Tidewater", "UC2")]));
        assert_eq!(after(list.clone(), "UC3", true).unwrap().last(), Some(&link("", "UC3")));
        assert_eq!(after(list.clone(), "UC1", true).unwrap().len(), 2, "never twice");
        assert_eq!(after(list, "UCother", false), None, "listed under another id: read again");
    }
}
