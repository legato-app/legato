//! The artists the account follows on YouTube Music.

use super::{ArtistLink, MAX_PAGES, YouTubeMusic, accepted, all, continuation, text, valid_channel};
use anyhow::{Context, Result, bail};
use serde_json::{Value, json};

/// `followed` gave up: more than `MAX_PAGES` of them.
pub const TOO_MANY_FOLLOWED: &str = "Too many followed artists to read them all";

/// A library page's list, or the next part of it.
const LISTS: [&str; 5] = ["musicShelfRenderer", "gridRenderer", "musicShelfContinuation", "gridContinuation", "appendContinuationItemsAction"];

pub(super) fn list(page: &Value) -> Option<&Value> {
    LISTS.iter().find_map(|kind| all(page, kind).into_iter().next())
}

/// Its artists. One whose id can't be read keeps its name: the app can't say that artist isn't followed.
fn artists(list: &Value) -> Vec<ArtistLink> {
    ["musicResponsiveListItemRenderer", "musicTwoRowItemRenderer"]
        .iter()
        .flat_map(|kind| all(list, kind))
        .filter_map(|row| {
            let name = row.get("title").or_else(|| row.pointer("/flexColumns/0/musicResponsiveListItemFlexColumnRenderer/text")).and_then(text)?;
            let id = row.pointer("/navigationEndpoint/browseEndpoint/browseId").and_then(Value::as_str);
            // `MPLA` before an artist's id: their page inside the library.
            let channel = id.map(|id| id.strip_prefix("MPLA").unwrap_or(id)).filter(|id| valid_channel(id)).map(String::from);
            Some(ArtistLink { name, channel })
        })
        .collect()
}

/// The page says in words that it holds nothing (not that a sign-in is missing).
pub(super) fn says_nothing(page: &Value) -> bool {
    !all(page, "messageRenderer").is_empty() && all(page, "signInEndpoint").is_empty()
}

impl YouTubeMusic {
    /// `channel`: the artist page's `follow_id`.
    pub async fn follow(&self, channel: &str, on: bool) -> Result<()> {
        let answer = self.call(if on { "subscription/subscribe" } else { "subscription/unsubscribe" }, json!({ "channelIds": [channel] })).await?;
        accepted(&answer, "YouTube Music refused to change the artists you follow")
    }

    /// Every one of them, one request per 25. An error when some couldn't be read: a part of them would tell that an
    /// artist isn't followed when they are.
    pub async fn followed(&self) -> Result<Vec<ArtistLink>> {
        let mut page = self.call("browse", json!({ "browseId": "FEmusic_library_corpus_artists" })).await?;
        if list(&page).is_none() && says_nothing(&page) {
            return Ok(Vec::new());
        }
        let mut found = Vec::new();
        for _ in 0..MAX_PAGES {
            let part = list(&page).context("YouTube Music's list of followed artists couldn't be read")?;
            found.extend(artists(part));
            let Some(token) = continuation(part) else { return Ok(found) };
            page = self.call("browse", json!({ "continuation": token })).await?;
        }
        bail!(TOO_MANY_FOLLOWED)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mockito::{Matcher, Server, ServerGuard};

    fn row(name: &str, id: &str) -> Value {
        json!({ "musicResponsiveListItemRenderer": { "navigationEndpoint": { "browseEndpoint": { "browseId": id } }, "flexColumns": [{ "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": name }] } } }, { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "1.2M subscribers" }] } } }] } })
    }

    fn next(token: &str) -> Value {
        json!([{ "nextContinuationData": { "continuation": token } }])
    }

    async fn browse(s: &mut ServerGuard, asked: Value, answer: Value) -> mockito::Mock {
        s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(asked)).with_body(answer.to_string()).expect(1).create_async().await
    }

    fn account(s: &ServerGuard) -> YouTubeMusic {
        YouTubeMusic::with_api(&s.url(), "SAPISID=abc; other=1").unwrap()
    }

    const FIRST: &str = "FEmusic_library_corpus_artists";

    #[tokio::test]
    async fn follow_and_unfollow_send_the_artist_and_a_refusal_is_an_error() {
        let mut s = Server::new_async().await;
        let body = |id: &str| Matcher::PartialJson(json!({ "channelIds": [id] }));
        let on = s.mock("POST", "/subscription/subscribe").match_query(Matcher::Any).match_body(body("UC1")).with_body(r#"{"actions":[]}"#).expect(1).create_async().await;
        let off = s.mock("POST", "/subscription/unsubscribe").match_query(Matcher::Any).match_body(body("UC1")).with_body("{}").expect(1).create_async().await;
        s.mock("POST", "/subscription/subscribe").match_query(Matcher::Any).match_body(body("UCrefused")).with_body(r#"{"status":"STATUS_FAILED"}"#).create_async().await;
        let limited = s.mock("POST", "/subscription/subscribe").match_query(Matcher::Any).match_body(body("UClimited")).with_status(429).with_body("Sorry").expect(1).create_async().await;
        account(&s).follow("UC1", true).await.unwrap();
        account(&s).follow("UC1", false).await.unwrap();
        on.assert_async().await;
        off.assert_async().await;
        assert!(account(&s).follow("UCrefused", true).await.unwrap_err().to_string().contains("refused"));
        assert!(account(&s).follow("UClimited", true).await.unwrap_err().to_string().contains("429"));
        limited.assert_async().await;
    }

    #[tokio::test]
    async fn the_followed_artists_are_read_over_two_pages() {
        let mut s = Server::new_async().await;
        // A token outside the list (another shelf's) isn't its next page.
        let first = json!({ "tabs": [{ "musicShelfRenderer": { "contents": [row("Glass Harbour", "UC1"), row("Tidewater", "MPLAUC2")], "continuations": next("T2") } }], "other": next("NO") });
        let one = browse(&mut s, json!({ "browseId": FIRST }), first).await;
        let two = browse(&mut s, json!({ "continuation": "T2" }), json!({ "continuationContents": { "musicShelfContinuation": { "contents": [row("Lantern Coast", "UC3"), row("No Page", "odd")] } } })).await;
        let link = |name: &str, channel: Option<&str>| ArtistLink { name: name.into(), channel: channel.map(String::from) };
        assert_eq!(account(&s).followed().await.unwrap(), [link("Glass Harbour", Some("UC1")), link("Tidewater", Some("UC2")), link("Lantern Coast", Some("UC3")), link("No Page", None)]);
        one.assert_async().await;
        two.assert_async().await;
    }

    #[tokio::test]
    async fn a_list_cut_short_is_an_error_never_a_part_of_it() {
        for cut in [json!({}), json!({ "musicShelfContinuation": { "contents": [], "continuations": next("T2") } })] {
            let mut s = Server::new_async().await;
            browse(&mut s, json!({ "browseId": FIRST }), json!({ "musicShelfRenderer": { "contents": [row("Glass Harbour", "UC1")], "continuations": next("T2") } })).await;
            s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "continuation": "T2" }))).with_body(cut.to_string()).create_async().await;
            assert!(account(&s).followed().await.is_err(), "{cut}");
        }
    }

    #[tokio::test]
    async fn nobody_followed_is_an_empty_list_and_an_unknown_answer_an_error() {
        let message = json!({ "itemSectionRenderer": { "contents": [{ "messageRenderer": { "text": { "runs": [{ "text": "Artists you follow show up here" }] } } }] } });
        let sign_in = json!({ "messageRenderer": { "button": { "signInEndpoint": {} } } });
        for (answer, nobody) in [(message, true), (json!({ "gridRenderer": { "items": [] } }), true), (sign_in, false), (json!(null), false), (json!([4, "x"]), false), (json!({ "contents": 3 }), false)] {
            let mut s = Server::new_async().await;
            browse(&mut s, json!({ "browseId": FIRST }), answer.clone()).await;
            assert_eq!(account(&s).followed().await.ok(), nobody.then(Vec::new), "{answer}");
        }
        assert!(artists(&json!({ "musicTwoRowItemRenderer": [], "musicResponsiveListItemRenderer": { "flexColumns": 3 } })).is_empty());
    }
}
