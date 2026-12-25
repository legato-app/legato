//! A YouTube Music album's or playlist's page: its header, its songs, its other versions, and Save.

use super::home::{album_tracks, artist_links, last_thumb, shelves};
use super::{ArtistLink, ListRef, Shelf, YouTubeMusic, accepted, all, continuation, rows, text, valid_channel, valid_id};
use anyhow::{Result, bail};
use music_core::library::is_made_up_mix;
use music_core::model::Track;
use serde::Serialize;
use serde_json::{Value, json};

#[derive(Debug, Clone, Default, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmListPage")]
pub struct ListPage {
    /// Empty when the page came in an unknown shape.
    pub title: String,
    /// Album, EP, Single, Playlist, as YouTube Music says it.
    pub kind: Option<String>,
    pub by: Vec<ArtistLink>,
    pub year: Option<u16>,
    pub about: Option<String>,
    pub art: Option<String>,
    pub tracks: Vec<Track>,
    /// False: some songs couldn't be read.
    pub complete: bool,
    /// The list's id for `save_list` (an album's is not its page's id). None: nothing to save (your own playlist).
    pub save_id: Option<String>,
    /// In the account's library; None when signed out, or when the page doesn't say.
    pub saved: Option<bool>,
    /// The account it was read with (`account_key`), the one Save writes to; None when signed out.
    pub account: Option<String>,
    /// Other versions, related lists.
    pub shelves: Vec<Shelf>,
}

/// The page `id` without its songs. The header: today's, else the older one; your own playlist's sits in an editable one.
pub(super) fn header(page: &Value, id: &str) -> ListPage {
    let mut read = ListPage { shelves: shelves(page), ..Default::default() };
    let Some(header) = ["musicResponsiveHeaderRenderer", "musicDetailHeaderRenderer"].iter().find_map(|kind| all(page, kind).into_iter().next()) else { return read };
    let line = header.get("subtitle");
    let runs: Vec<&str> = line.and_then(|line| line.get("runs")?.as_array()).into_iter().flatten().filter_map(|run| run.get("text")?.as_str()).map(str::trim).collect();
    let year = |said: &&str| said.parse().ok().filter(|year| (1000..=2999).contains(year));
    read.title = header.get("title").and_then(text).unwrap_or_default();
    read.kind = runs.first().filter(|said| !said.is_empty() && year(said).is_none()).map(|said| said.to_string());
    read.year = runs.iter().find_map(year);
    read.by = [header.get("straplineTextOne"), line].into_iter().map(artist_links).find(|by| !by.is_empty()).or_else(|| owner(header)).unwrap_or_default();
    read.about = header.get("description").and_then(|about| text(about).or_else(|| all(about, "description").into_iter().find_map(text))).map(|about| about.trim().to_string()).filter(|about| !about.is_empty());
    read.art = last_thumb(header.get("thumbnail"));
    if all(page, "musicEditablePlaylistDetailHeaderRenderer").is_empty() {
        // Never another list's: a playlist's is its page's, an album's has its own kind and the header names one only.
        let its_own = |list: &str| id.strip_prefix("VL").map_or(list.starts_with("OLAK5uy_"), |playlist| list == playlist);
        let mut lists = all(header, "playlistId").into_iter().filter_map(Value::as_str).filter(|list| valid_id(list) && its_own(list) && !is_made_up_mix(list) && *list != "LM");
        read.save_id = lists.next().filter(|first| lists.all(|list| list == *first)).map(String::from);
        read.saved = read.save_id.as_deref().and_then(|list| saved(header, list));
    }
    read
}

/// A playlist's owner, shown with their picture instead of on a line.
fn owner(header: &Value) -> Option<Vec<ArtistLink>> {
    let face = header.pointer("/facepile/avatarStackViewModel")?;
    let name = face.pointer("/text/content")?.as_str().filter(|name| !name.trim().is_empty())?.to_string();
    let channel = all(face, "browseId").into_iter().filter_map(Value::as_str).find(|id| valid_channel(id)).map(String::from);
    Some(vec![ArtistLink { name, channel }])
}

/// What the header's save button, or its menu's line, would do next to `list` tells what is: a like to give, it isn't
/// saved. None when none says it, or when two disagree.
fn saved(header: &Value, list: &str) -> Option<bool> {
    let mut said = ["toggleButtonRenderer", "toggleMenuServiceItemRenderer"].iter().flat_map(|kind| all(header, kind)).filter_map(|toggle| {
        let like = toggle.pointer("/defaultServiceEndpoint/likeEndpoint")?;
        let next = like.get("status")?.as_str().filter(|_| like.pointer("/target/playlistId").and_then(Value::as_str) == Some(list))?;
        let flipped = toggle.get("isToggled").and_then(Value::as_bool).unwrap_or(false);
        // A thumb down is no save button.
        matches!(next, "LIKE" | "INDIFFERENT").then_some((next == "INDIFFERENT") != flipped)
    });
    let first = said.next()?;
    said.all(|other| other == first).then_some(first)
}

impl YouTubeMusic {
    /// The page of an album or a playlist (`ListRef::Browse`); a radio has none.
    pub async fn page(&self, list: &ListRef) -> Result<ListPage> {
        let ListRef::Browse { id } = list else { bail!("A radio has no page") };
        let first = self.call("browse", json!({ "browseId": id })).await?;
        let mut page = header(&first, id);
        if id.starts_with("MPRE") {
            page.tracks = album_tracks(&first);
            page.complete = !page.tracks.is_empty() && all(&first, "musicShelfRenderer").into_iter().all(|shelf| continuation(shelf).is_none());
        } else {
            let (pages, complete) = self.pages_after(&first).await?;
            page.tracks = pages.iter().flat_map(rows).collect();
            page.complete = complete;
        }
        page.account = self.sapisid.as_ref().map(|_| self.account_key());
        if page.account.is_none() {
            page.saved = None;
        }
        Ok(page)
    }

    /// Into the account's library, or out of it. `save_id`: the page's.
    pub async fn save_list(&self, save_id: &str, on: bool) -> Result<()> {
        let answer = self.call(if on { "like/like" } else { "like/removelike" }, json!({ "target": { "playlistId": save_id } })).await?;
        accepted(&answer, "YouTube Music refused to change your library")
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mockito::{Matcher, Server, ServerGuard};

    const COOKIE: &str = "SAPISID=abc; other=1";

    fn link(name: &str, kind: &str, id: &str) -> Value {
        json!({ "text": name, "navigationEndpoint": { "browseEndpoint": { "browseId": id, "browseEndpointContextSupportedConfigs": { "browseEndpointContextMusicConfig": { "pageType": kind } } } } })
    }

    fn song(video: &str, title: &str) -> Value {
        let column = json!({ "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": title }] } } });
        let by = json!({ "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [link("Glass Harbour", "MUSIC_PAGE_TYPE_ARTIST", "UC1")] } } });
        json!({ "musicResponsiveListItemRenderer": { "playlistItemData": { "videoId": video }, "flexColumns": [column, by] } })
    }

    fn save_button(next: &str, toggled: bool) -> Value {
        json!({ "toggleButtonRenderer": { "isToggled": toggled, "defaultServiceEndpoint": { "likeEndpoint": { "status": next, "target": { "playlistId": "OLAK5uy_1" } } } } })
    }

    fn album(button: Value) -> Value {
        json!({ "contents": { "twoColumnBrowseResultsRenderer": {
            "tabs": [{ "musicResponsiveHeaderRenderer": {
                "title": { "runs": [{ "text": "Night Tide" }] },
                "subtitle": { "runs": [{ "text": "Album" }, { "text": " • " }, { "text": "2020" }] },
                "straplineTextOne": { "runs": [link("Glass Harbour", "MUSIC_PAGE_TYPE_ARTIST", "UC1"), { "text": " & " }, link("Tidewater", "MUSIC_PAGE_TYPE_ARTIST", "UC2")] },
                "description": { "musicDescriptionShelfRenderer": { "description": { "runs": [{ "text": "Recorded by the sea.\n" }] } } },
                "thumbnail": { "musicThumbnailRenderer": { "thumbnail": { "thumbnails": [{ "url": "https://lh3.googleusercontent.com/n=w60-h60" }] } } },
                "buttons": [button, { "musicPlayButtonRenderer": { "playNavigationEndpoint": { "watchEndpoint": { "videoId": "v1", "playlistId": "OLAK5uy_1" } } } }, { "menuRenderer": { "items": [{ "menuNavigationItemRenderer": { "navigationEndpoint": { "watchPlaylistEndpoint": { "playlistId": "RDAMPLOLAK5uy_1" } } } }] } }]
            } }],
            "secondaryContents": { "sectionListRenderer": { "contents": [
                { "musicShelfRenderer": { "contents": [song("v1", "Paper Lanterns"), song("v2", "Low Water")] } },
                { "musicCarouselShelfRenderer": { "header": { "musicCarouselShelfBasicHeaderRenderer": { "title": { "runs": [{ "text": "Other versions" }] } } }, "contents": [{ "musicTwoRowItemRenderer": { "title": { "runs": [{ "text": "Night Tide (Live)" }] }, "navigationEndpoint": { "browseEndpoint": { "browseId": "MPREb_2" } } } }] } }
            ] } }
        } } })
    }

    async fn browse(s: &mut ServerGuard, asked: Value, answer: &Value) {
        s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(asked)).with_body(answer.to_string()).create_async().await;
    }

    fn list(id: &str) -> ListRef {
        ListRef::Browse { id: id.into() }
    }

    #[tokio::test]
    async fn an_album_page_has_its_header_songs_and_other_versions() {
        let mut s = Server::new_async().await;
        browse(&mut s, json!({ "browseId": "MPREb_1" }), &album(save_button("LIKE", false))).await;
        let page = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap().page(&list("MPREb_1")).await.unwrap();
        assert_eq!((page.title.as_str(), page.kind.as_deref(), page.year, page.about.as_deref()), ("Night Tide", Some("Album"), Some(2020), Some("Recorded by the sea.")));
        assert_eq!(page.by.iter().map(|by| (by.name.as_str(), by.channel.as_deref())).collect::<Vec<_>>(), [("Glass Harbour", Some("UC1")), ("Tidewater", Some("UC2"))]);
        assert_eq!(page.tracks.iter().map(|t| (t.title.as_str(), t.album.as_deref())).collect::<Vec<_>>(), [("Paper Lanterns", Some("Night Tide")), ("Low Water", Some("Night Tide"))]);
        assert_eq!((page.complete, page.art.is_some()), (true, true));
        assert_eq!((page.save_id.as_deref(), page.saved), (Some("OLAK5uy_1"), Some(false)), "the play button's list, never the radio's");
        assert_eq!((page.account.as_deref(), &page.shelves[0].items[0].list), (Some("0"), &Some(list("MPREb_2"))));
        // Signed out there is no library to say.
        let page = YouTubeMusic::anonymous_with_api(&s.url()).page(&list("MPREb_1")).await.unwrap();
        assert_eq!((page.tracks.len(), page.saved, page.account), (2, None, None));
    }

    #[test]
    fn the_save_button_tells_what_is_saved() {
        for (button, is) in [(save_button("LIKE", false), Some(false)), (save_button("LIKE", true), Some(true)), (save_button("INDIFFERENT", false), Some(true)), (save_button("INDIFFERENT", true), Some(false)), (json!({}), None)] {
            assert_eq!(header(&album(button), "MPREb_1").saved, is);
        }
    }

    #[test]
    fn an_odd_save_button_says_nothing() {
        let button = |status: Value, target: Value| json!({ "toggleButtonRenderer": { "defaultServiceEndpoint": { "likeEndpoint": { "status": status, "target": target } } } });
        let ours = json!({ "playlistId": "OLAK5uy_1" });
        let two = json!([save_button("LIKE", false), save_button("INDIFFERENT", false)]);
        for odd in [button(json!("DISLIKE"), ours.clone()), button(json!("SAVE"), ours.clone()), button(json!(1), ours), button(json!("LIKE"), json!({ "videoId": "v1" })), button(json!("LIKE"), json!({ "playlistId": "OLAK5uy_2" })), button(json!("INDIFFERENT"), json!(null)), two] {
            let page = header(&album(odd.clone()), "MPREb_1");
            assert_eq!((page.saved, page.title.as_str()), (None, "Night Tide"), "{odd}");
        }
    }

    #[test]
    fn save_never_names_another_list() {
        let head = |lists: Value| json!({ "musicResponsiveHeaderRenderer": { "title": { "runs": [{ "text": "Road trip" }] }, "buttons": lists } });
        let named = |lists: Value, id: &str| header(&head(lists), id).save_id;
        assert_eq!(named(json!([{ "playlistId": "PLother" }, { "playlistId": "PL1" }]), "VLPL1").as_deref(), Some("PL1"));
        assert_eq!(named(json!([{ "playlistId": "PLother" }]), "VLPL1"), None);
        assert_eq!(named(json!([{ "playlistId": "PLother" }, { "playlistId": "RDAMPLOLAK5uy_1" }]), "MPREb_1"), None, "an album's list has its own kind");
        assert_eq!(named(json!([{ "playlistId": "OLAK5uy_1" }, { "playlistId": "OLAK5uy_2" }]), "MPREb_1"), None, "two albums: which one is this page's?");
        assert_eq!(named(json!([{ "playlistId": "LM" }]), "VLLM"), None);
    }

    #[tokio::test]
    async fn an_album_with_songs_left_unread_says_so() {
        let mut s = Server::new_async().await;
        let mut long = album(json!({}));
        long["contents"]["twoColumnBrowseResultsRenderer"]["secondaryContents"]["sectionListRenderer"]["contents"][0]["musicShelfRenderer"]["continuations"] = json!([{ "nextContinuationData": { "continuation": "T2" } }]);
        browse(&mut s, json!({ "browseId": "MPREb_1" }), &long).await;
        let page = YouTubeMusic::anonymous_with_api(&s.url()).page(&list("MPREb_1")).await.unwrap();
        assert_eq!((page.tracks.len(), page.complete), (2, false));
    }

    #[tokio::test]
    async fn a_playlist_page_reads_every_song() {
        let mut s = Server::new_async().await;
        let head = json!({ "musicResponsiveHeaderRenderer": {
            "title": { "runs": [{ "text": "Road trip" }] }, "subtitle": { "runs": [{ "text": "Playlist" }, { "text": " • " }, { "text": "2024" }] },
            "facepile": { "avatarStackViewModel": { "text": { "content": "Someone" }, "rendererContext": { "commandContext": { "onTap": { "innertubeCommand": { "browseEndpoint": { "browseId": "UC7" } } } } } } },
            "buttons": [{ "musicPlayButtonRenderer": { "playNavigationEndpoint": { "watchEndpoint": { "playlistId": "PL1" } } } }]
        } });
        let first = json!({ "header": head, "contents": [{ "musicPlaylistShelfRenderer": { "contents": [song("v1", "Paper Lanterns")], "continuations": [{ "nextContinuationData": { "continuation": "T2" } }] } }, { "musicShelfRenderer": { "contents": [song("x", "A suggestion")] } }] });
        browse(&mut s, json!({ "browseId": "VLPL1" }), &first).await;
        browse(&mut s, json!({ "continuation": "T2" }), &json!({ "items": [song("v2", "Low Water")] })).await;
        let page = YouTubeMusic::anonymous_with_api(&s.url()).page(&list("VLPL1")).await.unwrap();
        assert_eq!(page.tracks.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), ["Paper Lanterns", "Low Water"]);
        assert_eq!((page.title.as_str(), page.kind.as_deref(), page.year, page.complete, page.save_id.as_deref()), ("Road trip", Some("Playlist"), Some(2024), true, Some("PL1")));
        assert_eq!(page.by, [ArtistLink { name: "Someone".into(), channel: Some("UC7".into()) }]);
    }

    #[test]
    fn reads_the_older_header_and_offers_no_save_for_your_own_playlist() {
        let old = json!({ "musicDetailHeaderRenderer": {
            "title": { "runs": [{ "text": "Night Tide" }] }, "subtitle": { "runs": [{ "text": "EP" }, { "text": " • " }, link("Glass Harbour", "MUSIC_PAGE_TYPE_ARTIST", "UC1"), { "text": " • " }, { "text": "2019" }] },
            "description": { "runs": [{ "text": "Older words" }] },
            "menu": { "menuRenderer": { "topLevelButtons": [{ "buttonRenderer": { "navigationEndpoint": { "watchPlaylistEndpoint": { "playlistId": "OLAK5uy_9" } } } }] } }
        } });
        let page = header(&json!({ "header": old }), "MPREb_1");
        assert_eq!((page.kind.as_deref(), page.year, page.about.as_deref(), page.save_id.as_deref()), (Some("EP"), Some(2019), Some("Older words"), Some("OLAK5uy_9")));
        assert_eq!(page.by[0].name, "Glass Harbour");
        let own = header(&json!({ "header": { "musicEditablePlaylistDetailHeaderRenderer": { "header": old } } }), "MPREb_1");
        assert_eq!((own.title.as_str(), own.save_id, own.saved), ("Night Tide", None, None));
    }

    #[tokio::test]
    async fn an_unknown_answer_gives_an_empty_page() {
        for odd in [json!(null), json!([]), json!(4), json!({ "musicResponsiveHeaderRenderer": 3 }), json!({ "musicResponsiveHeaderRenderer": { "title": [], "subtitle": { "runs": "no" }, "buttons": [{ "toggleButtonRenderer": 1, "playlistId": 9 }], "facepile": { "avatarStackViewModel": { "text": { "content": 5 } } }, "description": 7 } })] {
            for id in ["MPREb_1", "VLPL1"] {
                let mut s = Server::new_async().await;
                browse(&mut s, json!({ "browseId": id }), &odd).await;
                assert_eq!(YouTubeMusic::with_api(&s.url(), COOKIE).unwrap().page(&list(id)).await.unwrap(), ListPage { account: Some("0".into()), ..Default::default() }, "{id}: {odd}");
            }
        }
    }

    #[tokio::test]
    async fn save_sends_the_list_and_a_refusal_is_an_error() {
        let mut s = Server::new_async().await;
        let target = |id: &str| Matcher::PartialJson(json!({ "target": { "playlistId": id } }));
        let like = s.mock("POST", "/like/like").match_query(Matcher::Any).match_body(target("OLAK5uy_1")).with_body("{}").create_async().await;
        let unlike = s.mock("POST", "/like/removelike").match_query(Matcher::Any).match_body(target("OLAK5uy_1")).with_body("{}").create_async().await;
        s.mock("POST", "/like/like").match_query(Matcher::Any).match_body(target("PLrefused")).with_body(json!({ "status": "STATUS_FAILED", "actions": [{ "addToToastAction": { "item": { "notificationActionRenderer": { "responseText": { "runs": [{ "text": "Your library is full" }] } } } } }] }).to_string()).create_async().await;
        s.mock("POST", "/like/like").match_query(Matcher::Any).match_body(target("PLgone")).with_status(404).create_async().await;
        let account = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap();
        account.save_list("OLAK5uy_1", true).await.unwrap();
        account.save_list("OLAK5uy_1", false).await.unwrap();
        like.assert_async().await;
        unlike.assert_async().await;
        assert_eq!(account.save_list("PLrefused", true).await.unwrap_err().to_string(), "YouTube Music: Your library is full");
        assert!(account.save_list("PLgone", true).await.is_err());
    }
}
