//! Artists followed on YouTube Music.

use super::ytm_browse::{ask_account, change_account};
use super::*;
use ytmusic::{ArtistLink, TOO_MANY_FOLLOWED, valid_channel};

/// One at a time: a page opened during a change waits for the account's answer, two opened at once read the list once.
static TURN: tokio::sync::Mutex<Told> = tokio::sync::Mutex::const_new(Told { account: String::new(), too_many: false });

/// What the pages say now: the account (`account_key`) of the last list given. `too_many`: that account follows more
/// than can be read; every page of theirs was asked to know it, so not once per artist opened.
struct Told {
    account: String,
    too_many: bool,
}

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
pub(crate) fn account_key(state: &AppState) -> String {
    state.ytm().map(|account| ytm_key(&account)).unwrap_or_default()
}

/// Asked of `account`, unless the page showed what another one follows (`read`: that one's `account_key`): refused.
async fn follow_as_shown(account: YouTubeMusic, read: &str, channel: &str, on: bool) -> anyhow::Result<()> {
    anyhow::ensure!(ytm_key(&account) == read, "The YouTube Music account changed: open the page again");
    account.follow(channel, on).await
}

/// `channel`: the artist page's `follow_id`.
#[tauri::command]
pub async fn ytm_follow(state: State<'_, AppState>, channel: String, on: bool) -> CmdResult<()> {
    // Trust boundary: the id goes into a YouTube request.
    if !valid_channel(&channel) {
        return Err("Invalid channel".into());
    }
    let turn = TURN.lock().await;
    let (read, id) = (turn.account.as_str(), channel.as_str());
    change_account(&state, |account| follow_as_shown(account, read, id, on)).await?;
    let kept = state.cache.ytm_followed.get(read).and_then(|list| after((*list).clone(), id, on));
    state.cache.ytm_followed.clear();
    if let Some(list) = kept {
        state.cache.ytm_followed.put(read, list);
    }
    state.cache.ytm_library.clear();
    Ok(())
}

#[tauri::command]
pub async fn ytm_followed(state: State<'_, AppState>) -> CmdResult<Vec<ArtistLink>> {
    followed(&state).await
}

/// Signed out: an error, nothing asked.
pub(crate) async fn followed(state: &AppState) -> CmdResult<Vec<ArtistLink>> {
    let mut turn = TURN.lock().await;
    let key = account_key(state);
    if turn.account != key {
        *turn = Told { account: key.clone(), too_many: false };
    }
    if turn.too_many {
        return Err(TOO_MANY_FOLLOWED.into());
    }
    if let Some(hit) = state.cache.ytm_followed.get(&key) {
        return Ok((*hit).clone());
    }
    let artists = ask_account(state, |account| async move { account.followed().await }).await;
    turn.too_many = artists.as_ref().is_err_and(|e| e.contains(TOO_MANY_FOLLOWED));
    let artists = artists?;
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

    #[test]
    fn an_account_picked_since_the_page_was_read_is_never_changed() {
        let mut server = mockito::Server::new();
        let asked = server.mock("POST", "/subscription/subscribe").match_query(mockito::Matcher::Any).with_body("{}").expect(1).create();
        let account = || YouTubeMusic::with_api(&server.url(), "SAPISID=abc").unwrap();
        let refused = tauri::async_runtime::block_on(follow_as_shown(account(), "youtube:another", "UC1", true)).unwrap_err();
        assert!(refused.to_string().contains("account changed"));
        assert!(tauri::async_runtime::block_on(follow_as_shown(account(), "", "UC1", true)).is_err(), "nothing read yet");
        tauri::async_runtime::block_on(follow_as_shown(account(), &ytm_key(&account()), "UC1", true)).unwrap();
        asked.assert();
    }
}
