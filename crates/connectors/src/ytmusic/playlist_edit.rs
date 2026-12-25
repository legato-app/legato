//! A YouTube Music playlist's own details: name, description, who sees it.

use super::page::header;
use super::{Added, SIGNED_OUT, YouTubeMusic, accepted, all, refusal};
use anyhow::{Context, Result, bail};
use music_core::searchpace::refused;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmPrivacy")]
pub enum Privacy {
    Public,
    Unlisted,
    Private,
}

/// YouTube's own words for each.
const PRIVACIES: [(Privacy, &str); 3] = [(Privacy::Public, "PUBLIC"), (Privacy::Unlisted, "UNLISTED"), (Privacy::Private, "PRIVATE")];

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmPlaylistDetails")]
pub struct PlaylistDetails {
    pub name: String,
    pub description: String,
    pub privacy: Privacy,
    /// False: another account's, nothing can be changed.
    pub owned: bool,
}

/// Only what changes; None: left as it is.
#[derive(Debug, Clone, Default, PartialEq, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, optional_fields = nullable, rename = "YtmPlaylistChange")]
pub struct PlaylistChange {
    pub name: Option<String>,
    pub description: Option<String>,
    pub privacy: Option<Privacy>,
}

impl PlaylistChange {
    /// Within what YouTube takes: a name without `<` or `>`, a description of 5000 characters. A name of 1 to 100 of them,
    /// the library's own limit (YouTube's is 150): changed there, it must be there too here.
    pub fn valid(&self) -> bool {
        let name = self.name.as_deref().is_none_or(|name| !name.trim().is_empty() && name.trim().chars().count() <= 100 && !name.contains(['<', '>']));
        name && self.description.as_deref().is_none_or(|about| about.chars().count() <= 5000)
    }

    /// One action for each thing that changes.
    fn actions(&self) -> Vec<Value> {
        let name = self.name.as_deref().map(|name| json!({ "action": "ACTION_SET_PLAYLIST_NAME", "playlistName": name.trim() }));
        let about = self.description.as_deref().map(|about| json!({ "action": "ACTION_SET_PLAYLIST_DESCRIPTION", "playlistDescription": about }));
        let privacy = self.privacy.and_then(|to| PRIVACIES.iter().find(|(privacy, _)| *privacy == to));
        [name, about, privacy.map(|(_, said)| json!({ "action": "ACTION_SET_PLAYLIST_PRIVACY", "playlistPrivacy": said }))].into_iter().flatten().collect()
    }
}

/// A playlist made here that lives on YouTube Music.
#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmCreated")]
pub struct Created {
    /// Its row in the library.
    pub id: i64,
    /// Songs without a YouTube version, left out of it.
    pub left_out: usize,
}

/// Private and another account's, or deleted.
const NOT_SHOWN: &str = "YouTube Music doesn't show this playlist to the accounts you sync";

/// What a playlist's page says. Your own comes in an editable header, which alone names its privacy.
fn details(page: &Value, id: &str) -> Result<PlaylistDetails> {
    let shown = header(page, id);
    if shown.title.is_empty() {
        bail!(NOT_SHOWN);
    }
    let own = all(page, "musicEditablePlaylistDetailHeaderRenderer").into_iter().next();
    let privacy = match own {
        Some(own) => {
            let said = all(own, "privacy").into_iter().find_map(Value::as_str);
            // Never guessed: a public list shown as private would be a lie.
            PRIVACIES.iter().find(|(_, word)| said == Some(*word)).map(|(privacy, _)| *privacy).context("YouTube Music didn't say who sees this playlist")?
        }
        None => Privacy::Public,
    };
    Ok(PlaylistDetails { name: shown.title, description: shown.about.unwrap_or_default(), privacy, owned: own.is_some() })
}

impl YouTubeMusic {
    pub async fn playlist_details(&self, playlist_id: &str) -> Result<PlaylistDetails> {
        let id = format!("VL{playlist_id}");
        details(&self.call("browse", json!({ "browseId": id })).await?, &id)
    }

    /// One request, or none when nothing changes. Only YouTube's own "succeeded" counts: a 200 may ask something back
    /// (`showEngagementPanelEndpoint`) and have changed nothing.
    pub async fn change_playlist(&self, playlist_id: &str, change: &PlaylistChange) -> Result<()> {
        const REFUSED: &str = "YouTube Music refused to change the playlist";
        let actions = change.actions();
        if actions.is_empty() {
            return Ok(());
        }
        let answer = self.call("browse/edit_playlist", json!({ "playlistId": playlist_id, "actions": actions })).await?;
        accepted(&answer, REFUSED)?;
        if answer.get("status").is_none() || !all(&answer, "showEngagementPanelEndpoint").is_empty() {
            bail!(refusal(&answer).unwrap_or_else(|| REFUSED.into()));
        }
        Ok(())
    }

    /// `create_playlist` with any number of videos: the first hundred go with it, the rest after, a hundred at a time.
    /// An error: nothing was made. The rest refused is no error, as the playlist is there: `Added::refused` says why.
    pub async fn new_playlist(&self, title: &str, video_ids: &[String]) -> Result<(String, Added)> {
        let (first, rest) = video_ids.split_at(video_ids.len().min(100));
        let id = self.create_playlist(title, first).await?;
        let mut added = match self.add_videos(&id, rest).await {
            Ok(added) => added,
            Err(e) => Added { refused: Some(format!("{e:#}")), ..Added::default() },
        };
        added.added.extend_from_slice(first);
        Ok((id, added))
    }
}

/// A playlist's details, and the key of the account it belongs to: the first of `accounts` YouTube Music lets edit it.
/// None: none of them. `known`: the owner seen last time, asked first. One request when the first asked owns it.
pub async fn details_of_owner(accounts: &[YouTubeMusic], playlist_id: &str, known: Option<&str>) -> Result<(PlaylistDetails, Option<String>)> {
    let (first, others): (Vec<_>, Vec<_>) = accounts.iter().partition(|account| Some(account.account_key().as_str()) == known);
    let (mut shown, mut failure) = (None, None);
    for account in first.into_iter().chain(others) {
        match account.playlist_details(playlist_id).await {
            Ok(details) if details.owned => return Ok((details, Some(account.account_key()))),
            Ok(details) => shown = Some(details),
            // Google's refusal and a dead session stop here. Another account's private list doesn't.
            Err(e) if refused(&e.to_string()) || e.to_string().starts_with(SIGNED_OUT) => return Err(e),
            Err(e) if [NOT_SHOWN, "→ 404 ", "→ 403 "].iter().any(|said| e.to_string().contains(said)) => {}
            // It may be the owner.
            Err(e) => failure = Some(e),
        }
    }
    match (failure, shown) {
        (Some(e), _) => Err(e),
        (None, Some(details)) => Ok((details, None)),
        (None, None) if accounts.is_empty() => bail!("Sign in to YouTube Music first (Settings › Accounts)"),
        (None, None) => bail!(NOT_SHOWN),
    }
}

#[cfg(test)]
mod tests {
    use super::super::MAYBE_MADE;
    use super::*;
    use mockito::{Matcher, Mock, Server, ServerGuard};

    const COOKIE: &str = "SAPISID=abc; other=1";

    #[test]
    fn a_change_stays_within_what_youtube_takes() {
        let named = |name: &str| PlaylistChange { name: Some(name.into()), ..Default::default() };
        assert!(PlaylistChange::default().valid() && named("Road trip").valid() && named(&"é".repeat(100)).valid());
        assert!(!named(" ").valid() && !named("a <b>").valid() && !named(&"a".repeat(101)).valid());
        assert!(!PlaylistChange { description: Some("a".repeat(5001)), ..Default::default() }.valid());
    }

    fn shown() -> Value {
        json!({ "musicResponsiveHeaderRenderer": { "title": { "runs": [{ "text": "Road trip" }] }, "subtitle": { "runs": [{ "text": "Playlist" }] }, "description": { "musicDescriptionShelfRenderer": { "description": { "runs": [{ "text": "Windows down" }] } } } } })
    }

    fn own(privacy: &str) -> Value {
        json!({ "header": { "musicEditablePlaylistDetailHeaderRenderer": { "header": shown(), "editHeader": { "musicPlaylistEditHeaderRenderer": { "privacy": privacy, "playlistId": "PL1" } } } } })
    }

    async fn answers(s: &mut ServerGuard, path: &str, account: &str, asked: Value, status: usize, body: &Value, times: usize) -> Mock {
        s.mock("POST", path).match_query(Matcher::Any).match_header("x-goog-authuser", account).match_body(Matcher::PartialJson(asked)).with_status(status).with_body(body.to_string()).expect(times).create_async().await
    }

    fn signed_in(s: &ServerGuard) -> YouTubeMusic {
        YouTubeMusic::with_api(&s.url(), COOKIE).unwrap()
    }

    #[test]
    fn a_page_says_whose_it_is_and_who_sees_it() {
        for (privacy, said) in PRIVACIES {
            assert_eq!(details(&own(said), "VLPL1").unwrap(), PlaylistDetails { name: "Road trip".into(), description: "Windows down".into(), privacy, owned: true });
        }
        assert!(!details(&json!({ "header": shown() }), "VLPL1").unwrap().owned);
        // A privacy never seen, a page of another shape: an error, never a guess.
        for page in [own("FRIENDS"), json!({}), json!([4])] {
            assert!(details(&page, "VLPL1").is_err(), "{page}");
        }
    }

    #[tokio::test]
    async fn only_what_changes_is_sent_in_one_request() {
        let name = json!({ "action": "ACTION_SET_PLAYLIST_NAME", "playlistName": "Night drive" });
        let about = json!({ "action": "ACTION_SET_PLAYLIST_DESCRIPTION", "playlistDescription": "" });
        let privacy = json!({ "action": "ACTION_SET_PLAYLIST_PRIVACY", "playlistPrivacy": "UNLISTED" });
        let change = |name: Option<&str>, about: Option<&str>, privacy| PlaylistChange { name: name.map(Into::into), description: about.map(Into::into), privacy };
        for (change, actions) in [
            (change(Some(" Night drive "), None, None), json!([name])),
            (change(None, Some(""), None), json!([about])),
            (change(None, None, Some(Privacy::Unlisted)), json!([privacy])),
            (change(Some("Night drive"), Some(""), Some(Privacy::Unlisted)), json!([name, about, privacy])),
        ] {
            let mut s = Server::new_async().await;
            let sent = answers(&mut s, "/browse/edit_playlist", "0", json!({ "playlistId": "PL1", "actions": actions }), 200, &json!({ "status": "STATUS_SUCCEEDED" }), 1).await;
            signed_in(&s).change_playlist("PL1", &change).await.unwrap();
            sent.assert_async().await;
        }
        let mut s = Server::new_async().await;
        let sent = answers(&mut s, "/browse/edit_playlist", "0", json!({}), 200, &json!({}), 0).await;
        signed_in(&s).change_playlist("PL1", &PlaylistChange::default()).await.unwrap();
        sent.assert_async().await;
    }

    #[tokio::test]
    async fn a_200_that_is_no_success_is_a_refusal() {
        let change = PlaylistChange { privacy: Some(Privacy::Public), ..Default::default() };
        for (answer, why) in [
            (json!({ "status": "STATUS_FAILED" }), "refused to change"),
            (json!({}), "refused to change"),
            (json!({ "status": "STATUS_SUCCEEDED", "actions": [{ "showEngagementPanelEndpoint": {} }] }), "refused to change"),
            (json!({ "status": "STATUS_FAILED", "actions": [{ "notificationActionRenderer": { "responseText": { "runs": [{ "text": "Not yours" }] } } }] }), "YouTube Music: Not yours"),
        ] {
            let mut s = Server::new_async().await;
            answers(&mut s, "/browse/edit_playlist", "0", json!({}), 200, &answer, 1).await;
            let said = signed_in(&s).change_playlist("PL1", &change).await.unwrap_err().to_string();
            assert!(said.contains(why), "{said}");
        }
    }

    #[tokio::test]
    async fn the_owner_is_the_account_that_may_edit() {
        let two = |s: &ServerGuard| {
            let second = crate::ytmusic::Account { name: "Second".into(), handle: None, email: None, authuser: 1, page_id: None, photo: None };
            [signed_in(s), signed_in(s).as_account(&second)]
        };
        // The first owns it: the second isn't asked.
        let mut s = Server::new_async().await;
        answers(&mut s, "/browse", "0", json!({ "browseId": "VLPL1" }), 200, &own("PRIVATE"), 1).await;
        let other = answers(&mut s, "/browse", "1", json!({}), 200, &own("PRIVATE"), 0).await;
        assert_eq!(details_of_owner(&two(&s), "PL1", None).await.unwrap().1.as_deref(), Some("0"));
        other.assert_async().await;
        // A private one the first can't see is the second's.
        let mut s = Server::new_async().await;
        answers(&mut s, "/browse", "0", json!({}), 404, &json!({}), 1).await;
        answers(&mut s, "/browse", "1", json!({}), 200, &own("PRIVATE"), 1).await;
        assert_eq!(details_of_owner(&two(&s), "PL1", None).await.unwrap().1.as_deref(), Some("1"));
        // Known from last time: asked first, the other not at all.
        let mut s = Server::new_async().await;
        let other = answers(&mut s, "/browse", "0", json!({}), 404, &json!({}), 0).await;
        answers(&mut s, "/browse", "1", json!({}), 200, &own("PRIVATE"), 1).await;
        assert_eq!(details_of_owner(&two(&s), "PL1", Some("1")).await.unwrap().1.as_deref(), Some("1"));
        other.assert_async().await;
        // One that couldn't be read may be the owner: never told as nobody's. (400: a 5xx is asked again after a second.)
        let mut s = Server::new_async().await;
        answers(&mut s, "/browse", "0", json!({}), 400, &json!({}), 1).await;
        answers(&mut s, "/browse", "1", json!({}), 200, &json!({ "header": shown() }), 1).await;
        assert!(details_of_owner(&two(&s), "PL1", None).await.unwrap_err().to_string().contains("400"));
        // Shown to neither.
        let mut s = Server::new_async().await;
        answers(&mut s, "/browse", "0", json!({}), 404, &json!({}), 1).await;
        answers(&mut s, "/browse", "1", json!({}), 200, &json!({}), 1).await;
        assert_eq!(details_of_owner(&two(&s), "PL1", None).await.unwrap_err().to_string(), NOT_SHOWN);
        // Google refused: the second isn't tried in its place.
        let mut s = Server::new_async().await;
        answers(&mut s, "/browse", "0", json!({}), 429, &json!({}), 1).await;
        let other = answers(&mut s, "/browse", "1", json!({}), 200, &own("PRIVATE"), 0).await;
        assert!(details_of_owner(&two(&s), "PL1", None).await.is_err());
        other.assert_async().await;
        // Somebody else's.
        let mut s = Server::new_async().await;
        answers(&mut s, "/browse", "0", json!({}), 200, &json!({ "header": shown() }), 1).await;
        answers(&mut s, "/browse", "1", json!({}), 200, &json!({ "header": shown() }), 1).await;
        let (seen, owner) = details_of_owner(&two(&s), "PL1", None).await.unwrap();
        assert_eq!((seen.owned, owner), (false, None));
    }

    #[tokio::test]
    async fn a_new_playlist_is_private_and_asked_once() {
        let mut s = Server::new_async().await;
        let made = answers(&mut s, "/playlist/create", "0", json!({ "title": "Night drive", "privacyStatus": "PRIVATE", "videoIds": ["v1"] }), 200, &json!({ "playlistId": "PLnew" }), 1).await;
        assert_eq!(signed_in(&s).create_playlist("Night drive", &["v1".into()]).await.unwrap(), "PLnew");
        made.assert_async().await;
        // Over a hundred: the rest follows. Refused, the playlist and its first hundred are still said.
        let videos: Vec<String> = (0..102).map(|n| format!("v{n}")).collect();
        for (status, taken) in [(200, 102), (429, 100)] {
            let mut s = Server::new_async().await;
            let made = answers(&mut s, "/playlist/create", "0", json!({ "videoIds": videos[..100] }), 200, &json!({ "playlistId": "PLnew" }), 1).await;
            let rest = json!({ "playlistId": "PLnew", "actions": [{ "action": "ACTION_ADD_VIDEO", "addedVideoId": "v100" }, { "action": "ACTION_ADD_VIDEO", "addedVideoId": "v101" }] });
            let more = answers(&mut s, "/browse/edit_playlist", "0", rest, status, &json!({ "status": "STATUS_SUCCEEDED" }), 1).await;
            let (id, added) = signed_in(&s).new_playlist("Night drive", &videos).await.unwrap();
            assert_eq!((id.as_str(), added.added.len(), added.refused.is_some()), ("PLnew", taken, status == 429));
            made.assert_async().await;
            more.assert_async().await;
        }
        // Not asked again, whatever came back; `maybe`: it may have been made all the same, and that is what is said.
        for (status, answer, maybe) in [(200, json!({}), true), (503, json!({}), true), (200, json!({ "status": "STATUS_FAILED", "playlistId": "PLnew" }), false), (400, json!({}), false), (429, json!({}), false)] {
            let mut s = Server::new_async().await;
            let made = answers(&mut s, "/playlist/create", "0", json!({}), status, &answer, 1).await;
            let said = signed_in(&s).create_playlist("Night drive", &[]).await.unwrap_err();
            assert_eq!(said.to_string() == MAYBE_MADE, maybe, "{status} {answer}: {said:#}");
            made.assert_async().await;
        }
        // The answer cut after it was taken, then nobody there at all (nothing went out).
        let mut s = Server::new_async().await;
        let cut = s.mock("POST", "/playlist/create").match_query(Matcher::Any).with_body(r#"{"playlistId":"PL"#).expect(1).create_async().await;
        assert_eq!(signed_in(&s).create_playlist("Night drive", &[]).await.unwrap_err().to_string(), MAYBE_MADE);
        cut.assert_async().await;
        let nobody = YouTubeMusic::with_api("http://127.0.0.1:1", COOKIE).unwrap();
        assert_ne!(nobody.create_playlist("Night drive", &[]).await.unwrap_err().to_string(), MAYBE_MADE);
    }
}
