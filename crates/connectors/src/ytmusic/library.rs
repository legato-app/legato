//! What the account saved on YouTube Music: albums, artists, uploads. Read live, never copied into the library.

use super::home::items;
use super::{HomeItem, YouTubeMusic, all, continuation, valid_token};
use anyhow::{Context, Result};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmLibraryPart")]
pub enum LibraryPart {
    Albums,
    Artists,
    Uploads,
}

impl LibraryPart {
    fn page(self) -> &'static str {
        match self {
            Self::Albums => "FEmusic_liked_albums",
            Self::Artists => "FEmusic_library_corpus_artists",
            Self::Uploads => "FEmusic_library_privately_owned_tracks",
        }
    }

    /// The rest of a page (its "Shuffle all" row, a tile that makes something new) is none of them.
    fn holds(self, item: &HomeItem) -> bool {
        match self {
            Self::Albums => item.list.is_some(),
            Self::Artists => item.channel.is_some(),
            Self::Uploads => item.track.is_some(),
        }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmLibraryPage")]
pub struct LibraryPage {
    pub items: Vec<HomeItem>,
    pub next: Option<String>,
}

/// The page's list, or the next part of it, and where its cards and rows are.
const LISTS: [(&str, &str); 5] = [("gridRenderer", "items"), ("musicShelfRenderer", "contents"), ("gridContinuation", "items"), ("musicShelfContinuation", "contents"), ("appendContinuationItemsAction", "continuationItems")];

/// Ids as the rest of the app knows them. `MPLA` before an artist's: their page inside the account's library. An
/// uploaded song's video sits in its menu only.
fn known_ids(mut contents: Value) -> Value {
    for row in contents.as_array_mut().into_iter().flatten() {
        for kind in ["musicTwoRowItemRenderer", "musicResponsiveListItemRenderer"] {
            let Some(row) = row.get_mut(kind).filter(|row| row.is_object()) else { continue };
            if let Some(id) = row.pointer_mut("/navigationEndpoint/browseEndpoint/browseId")
                && let Some(own) = id.as_str().and_then(|id| id.strip_prefix("MPLA"))
            {
                *id = json!(own);
            }
            let video = all(row, "queueTarget").into_iter().find_map(|target| target.get("videoId")).cloned();
            if let Some(video) = video
                && row.get("playlistItemData").is_none()
            {
                row["playlistItemData"] = json!({ "videoId": video });
            }
        }
    }
    contents
}

impl YouTubeMusic {
    /// 25 at a time. `next`: the last page's token.
    pub async fn library(&self, part: LibraryPart, next: Option<&str>) -> Result<LibraryPage> {
        let asked = match next {
            Some(token) => json!({ "continuation": token }),
            None => json!({ "browseId": part.page() }),
        };
        let page = self.call("browse", asked).await?;
        let list = LISTS.iter().find_map(|(kind, contents)| Some((all(&page, kind).into_iter().next()?, contents)));
        let Some((list, contents)) = list else {
            // In words that nothing is saved, not that a sign-in is missing. Any other answer isn't "nothing".
            let nothing = !all(&page, "messageRenderer").is_empty() && all(&page, "signInEndpoint").is_empty();
            return nothing.then(|| LibraryPage { items: Vec::new(), next: None }).context("YouTube Music's answer couldn't be read");
        };
        let mut items = items(&known_ids(list.get(contents).cloned().unwrap_or_default()));
        items.retain(|item| part.holds(item));
        // The same page again would never end.
        Ok(LibraryPage { items, next: continuation(list).filter(|token| valid_token(token) && next != Some(token)) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ytmusic::ListRef;
    use mockito::{Matcher, Server, ServerGuard};

    fn album(name: &str, id: &str) -> Value {
        json!({ "musicTwoRowItemRenderer": { "title": { "runs": [{ "text": name }] }, "subtitle": { "runs": [{ "text": "Album" }, { "text": " • " }, { "text": "Glass Harbour" }] }, "navigationEndpoint": { "browseEndpoint": { "browseId": id } } } })
    }

    fn row(name: &str, more: Value) -> Value {
        let mut row = json!({ "flexColumns": [{ "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": name }] } } }, { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": "Tidewater" }] } } }] });
        row.as_object_mut().unwrap().extend(more.as_object().unwrap().clone());
        json!({ "musicResponsiveListItemRenderer": row })
    }

    fn next(token: &str) -> Value {
        json!([{ "nextContinuationData": { "continuation": token } }])
    }

    async fn answers(asked: Value, answer: Value) -> (ServerGuard, YouTubeMusic) {
        let mut s = Server::new_async().await;
        s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(asked)).with_body(answer.to_string()).expect(1).create_async().await;
        let account = YouTubeMusic::with_api(&s.url(), "SAPISID=abc; other=1").unwrap();
        (s, account)
    }

    fn names(page: &LibraryPage) -> Vec<&str> {
        page.items.iter().map(|item| item.title.as_str()).collect()
    }

    #[tokio::test]
    async fn saved_albums_come_page_after_page_with_their_own_pages() {
        // Another shelf's token isn't the grid's next page.
        let first = json!({ "other": next("NO"), "gridRenderer": { "items": [album("Night Tide", "MPREb_1"), album("Somebody", "UC1")], "continuations": next("T2") } });
        let (_s, account) = answers(json!({ "browseId": "FEmusic_liked_albums" }), first).await;
        let page = account.library(LibraryPart::Albums, None).await.unwrap();
        assert_eq!((names(&page), page.next.as_deref()), (vec!["Night Tide"], Some("T2")));
        assert_eq!(page.items[0].list, Some(ListRef::Browse { id: "MPREb_1".into() }));
        let (_s, account) = answers(json!({ "continuation": "T2" }), json!({ "gridContinuation": { "items": [album("Low Water", "MPREb_2")], "continuations": next("T2") } })).await;
        let page = account.library(LibraryPart::Albums, Some("T2")).await.unwrap();
        assert_eq!((names(&page), page.next.as_deref()), (vec!["Low Water"], None), "the same token again: the end");
    }

    #[tokio::test]
    async fn followed_artists_open_their_own_page_not_the_librarys() {
        let to = |id: &str| json!({ "navigationEndpoint": { "browseEndpoint": { "browseId": id } } });
        let shelf = json!({ "musicShelfRenderer": { "contents": [row("Tidewater", to("MPLAUC2")), row("Lantern Coast", to("UC3")), row("Shuffle all", json!({}))] } });
        let (_s, account) = answers(json!({ "browseId": "FEmusic_library_corpus_artists" }), shelf).await;
        let page = account.library(LibraryPart::Artists, None).await.unwrap();
        assert_eq!(page.items.iter().map(|item| item.channel.as_deref().unwrap()).collect::<Vec<_>>(), ["UC2", "UC3"]);
    }

    #[tokio::test]
    async fn an_uploaded_songs_video_is_read_from_its_menu() {
        let menu = json!({ "menu": { "items": [{ "menuServiceItemRenderer": { "serviceEndpoint": { "queueAddEndpoint": { "queueTarget": { "videoId": "up1" } } } } }] } });
        let (_s, account) = answers(json!({ "browseId": "FEmusic_library_privately_owned_tracks" }), json!({ "musicShelfRenderer": { "contents": [row("Shuffle all", json!({})), row("Demo tape", menu)] } })).await;
        let page = account.library(LibraryPart::Uploads, None).await.unwrap();
        assert_eq!(page.items.iter().map(|item| item.track.as_ref().unwrap().ids.values().next().unwrap().as_str()).collect::<Vec<_>>(), ["up1"]);
    }

    #[tokio::test]
    async fn nothing_saved_is_empty_and_an_answer_nobody_knows_an_error() {
        let message = json!({ "messageRenderer": { "text": { "runs": [{ "text": "Albums you save show up here" }] } } });
        let sign_in = json!({ "messageRenderer": { "button": { "signInEndpoint": {} } } });
        for (answer, nothing) in [(message, true), (json!({ "gridRenderer": { "items": [4, "x", { "musicTwoRowItemRenderer": [] }, { "musicResponsiveListItemRenderer": 3 }] } }), true), (json!({ "gridRenderer": 3 }), true), (sign_in, false), (json!(null), false), (json!({ "contents": 3 }), false)] {
            let (_s, account) = answers(json!({}), answer.clone()).await;
            assert_eq!(account.library(LibraryPart::Albums, None).await.ok().map(|page| page.items), nothing.then(Vec::new), "{answer}");
        }
    }
}
