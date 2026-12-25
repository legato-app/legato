//! YouTube Music's search over every kind: songs, videos, albums, artists, playlists, its top result and corrections.

use super::home::{items, row_card};
use super::{ARTISTS, HomeItem, ListRef, SONGS, VIDEOS, YouTubeMusic, all, continuation, page_type, text, valid_token};
use anyhow::Result;
use music_core::matching::normalize;
use music_core::model::Source;
use music_core::musicness::VideoType;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};

/// Search filters "Albums" and "Playlists": `SONGS`'s message, field 3 and field 5.
const ALBUMS: &str = "EgWKAQIYAWoMEA4QChADEAQQCRAF";
const PLAYLISTS: &str = "EgWKAQIoAWoMEA4QChADEAQQCRAF";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmSearchScope")]
pub enum SearchScope {
    All,
    Songs,
    Videos,
    Albums,
    Artists,
    Playlists,
}

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmSearchSection")]
pub struct SearchSection {
    pub scope: SearchScope,
    pub items: Vec<HomeItem>,
}

/// YouTube Music read the words another way.
#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmCorrected")]
pub struct Corrected {
    pub query: String,
    /// True: these are its results ("Showing results for"); false: only a suggestion ("Did you mean").
    pub applied: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct YtmSearch {
    pub top: Option<HomeItem>,
    pub sections: Vec<SearchSection>,
    pub corrected: Option<Corrected>,
    /// The next page's token (one kind only).
    pub next: Option<String>,
}

impl SearchScope {
    /// The site's filter for one kind; None: every kind.
    fn filter(self) -> Option<&'static str> {
        match self {
            Self::All => None,
            Self::Songs => Some(SONGS),
            Self::Videos => Some(VIDEOS),
            Self::Albums => Some(ALBUMS),
            Self::Artists => Some(ARTISTS),
            Self::Playlists => Some(PLAYLISTS),
        }
    }
}

/// What kind `item`, read from `found`, is: by the ids and types it carries, never by its words. `asked`: the filter it
/// came under. None: a profile, a podcast, an episode, or a video that doesn't say what it is.
fn scope_of(item: &HomeItem, found: &Value, asked: SearchScope) -> Option<SearchScope> {
    if item.channel.is_some() {
        return (page_type(found) != "MUSIC_PAGE_TYPE_USER_CHANNEL").then_some(SearchScope::Artists);
    }
    if let Some(list) = &item.list {
        return match list {
            ListRef::Browse { id } if id.starts_with("MPRE") => Some(SearchScope::Albums),
            ListRef::Browse { .. } => Some(SearchScope::Playlists),
            ListRef::Radio { .. } => None,
        };
    }
    // An episode links its podcast's page, whatever its video says.
    if all(found, "browseId").into_iter().filter_map(Value::as_str).any(|id| id.starts_with("MPSP") || id.starts_with("MPED")) {
        return None;
    }
    match all(found, "musicVideoType").into_iter().find_map(|kind| VideoType::from_innertube(kind.as_str()?)) {
        Some(VideoType::Podcast) => None,
        _ if matches!(asked, SearchScope::Songs | SearchScope::Videos) => Some(asked),
        Some(VideoType::Song) => Some(SearchScope::Songs),
        Some(VideoType::Official | VideoType::User) => Some(SearchScope::Videos),
        None => None,
    }
}

/// The rows of an answer by kind, each once, in its order.
fn sections(list: &Value, asked: SearchScope) -> Vec<SearchSection> {
    let mut found: Vec<SearchSection> = Vec::new();
    for row in all(list, "musicResponsiveListItemRenderer") {
        let Some(item) = row_card(row) else { continue };
        let Some(scope) = scope_of(&item, row, asked).filter(|scope| asked == SearchScope::All || asked == *scope) else { continue };
        let at = found.iter().position(|section| section.scope == scope).unwrap_or_else(|| {
            found.push(SearchSection { scope, items: Vec::new() });
            found.len() - 1
        });
        if !found[at].items.iter().any(|seen| same(seen, &item)) {
            found[at].items.push(item);
        }
    }
    found
}

fn same(a: &HomeItem, b: &HomeItem) -> bool {
    let video = |item: &HomeItem| item.track.as_ref().and_then(|track| track.ids.get(&Source::Youtube).cloned());
    a.channel == b.channel && a.list == b.list && video(a) == video(b)
}

/// The "Top result" card: its title carries the link, the rest is a shelf's card.
fn top(list: &Value) -> Option<HomeItem> {
    let shelf = all(list, "musicCardShelfRenderer").into_iter().next()?;
    let mut link = shelf.pointer("/title/runs/0/navigationEndpoint").or_else(|| shelf.get("onTap"))?.clone();
    // A song's link may name the radio that follows it: here it is the song.
    if let Some(watch) = link.get_mut("watchEndpoint").and_then(Value::as_object_mut) {
        watch.remove("playlistId");
    }
    let card = json!({ "title": shelf.get("title"), "subtitle": shelf.get("subtitle"), "thumbnailRenderer": shelf.get("thumbnail"), "navigationEndpoint": link });
    let item = items(&json!([{ "musicTwoRowItemRenderer": &card }])).pop()?;
    scope_of(&item, &card, SearchScope::All).map(|_| item)
}

fn corrected(page: &Value, asked: &str) -> Option<Corrected> {
    [("showingResultsForRenderer", true), ("didYouMeanRenderer", false)].into_iter().find_map(|(kind, applied)| {
        let said = all(page, kind).into_iter().next()?;
        let link = said.pointer("/correctedQueryEndpoint/searchEndpoint/query").and_then(Value::as_str).map(String::from);
        let query = link.or_else(|| said.get("correctedQuery").and_then(text))?.trim().to_string();
        (!query.is_empty() && query.chars().count() <= 200 && normalize(&query) != normalize(asked)).then_some(Corrected { query, applied })
    })
}

/// The results themselves: the first tab's list. A next page has none and is one whole.
fn result_list(page: &Value) -> &Value {
    all(page, "sectionListRenderer").into_iter().next().unwrap_or(page)
}

impl YouTubeMusic {
    /// Every kind at once, a few of each.
    pub async fn search_all(&self, query: &str) -> Result<YtmSearch> {
        let page = self.search(json!({ "query": query })).await?;
        let list = result_list(&page);
        Ok(YtmSearch { top: top(list), sections: sections(list, SearchScope::All), corrected: corrected(&page, query), next: None })
    }

    /// One kind, page by page (`next`: the last page's token).
    pub async fn search_scope(&self, query: &str, scope: SearchScope, next: Option<&str>) -> Result<YtmSearch> {
        let Some(filter) = scope.filter() else { return self.search_all(query).await };
        let page = self.search(next.map_or_else(|| json!({ "query": query, "params": filter }), |token| json!({ "continuation": token }))).await?;
        let list = result_list(&page);
        Ok(YtmSearch { top: None, sections: sections(list, scope), corrected: corrected(&page, query), next: continuation(list).filter(|token| valid_token(token)) })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ytmusic::quietly;
    use mockito::{Matcher, Server, ServerGuard};
    use music_core::searchpace::Quiet;
    use std::sync::Mutex;

    const COOKIE: &str = "SAPISID=abc; other=1";

    fn page(id: &str, kind: &str) -> Value {
        json!({ "browseEndpoint": { "browseId": id, "browseEndpointContextSupportedConfigs": { "browseEndpointContextMusicConfig": { "pageType": kind } } } })
    }

    fn watch(video: &str, kind: &str) -> Value {
        json!({ "watchEndpoint": { "videoId": video, "watchEndpointMusicSupportedConfigs": { "watchEndpointMusicConfig": { "musicVideoType": kind } } } })
    }

    fn row(title: &str, line: Value, rest: Value) -> Value {
        let column = |runs: Value| json!({ "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": runs } } });
        let mut row = json!({ "flexColumns": [column(json!([{ "text": title }])), column(line)] });
        row.as_object_mut().unwrap().extend(rest.as_object().unwrap().clone());
        json!({ "musicResponsiveListItemRenderer": row })
    }

    fn opens(title: &str, line: &str, id: &str, kind: &str) -> Value {
        row(title, json!([{ "text": line }]), json!({ "navigationEndpoint": page(id, kind) }))
    }

    fn plays(title: &str, video: &str, kind: &str) -> Value {
        let by = json!([{ "text": "Glass Harbour", "navigationEndpoint": page("UCharbour", "MUSIC_PAGE_TYPE_ARTIST") }]);
        row(title, by, json!({ "playlistItemData": { "videoId": video }, "overlay": watch(video, kind) }))
    }

    fn shelf(title: &str, rows: Vec<Value>) -> Value {
        json!({ "musicShelfRenderer": { "title": { "runs": [{ "text": title }] }, "contents": rows } })
    }

    fn answer(sections: Vec<Value>) -> Value {
        json!({ "contents": { "tabbedSearchResultsRenderer": { "tabs": [{ "tabRenderer": { "content": { "sectionListRenderer": { "contents": sections } } } }] } } })
    }

    fn top_card(title: &str, link: Value) -> Value {
        json!({ "musicCardShelfRenderer": { "title": { "runs": [{ "text": title, "navigationEndpoint": link }] }, "subtitle": { "runs": [{ "text": "Artist" }] }, "contents": [plays("Tidewater", "tide", "MUSIC_VIDEO_TYPE_ATV")] } })
    }

    async fn asked(server: &mut ServerGuard, body: Value, page: &Value) -> mockito::Mock {
        server.mock("POST", "/search").match_query(Matcher::Any).match_body(Matcher::PartialJson(body)).with_body(page.to_string()).expect(1).create_async().await
    }

    async fn all_of(sections: Vec<Value>) -> YtmSearch {
        let mut server = Server::new_async().await;
        asked(&mut server, json!({ "query": "harbor" }), &answer(sections)).await;
        YouTubeMusic::anonymous_with_api(&server.url()).search_all("harbor").await.unwrap()
    }

    fn titles(found: &YtmSearch) -> Vec<(SearchScope, Vec<&str>)> {
        found.sections.iter().map(|section| (section.scope, section.items.iter().map(|item| item.title.as_str()).collect())).collect()
    }

    #[tokio::test]
    async fn the_mixed_page_sorts_its_rows_by_what_they_open() {
        let found = all_of(vec![
            top_card("Glass Harbour", page("UCharbour", "MUSIC_PAGE_TYPE_ARTIST")),
            // Shelf names say nothing: each row does.
            shelf("Whatever", vec![plays("Tidewater", "tide", "MUSIC_VIDEO_TYPE_ATV"), plays("Night Bus", "bus", "MUSIC_VIDEO_TYPE_OMV"), plays("A new kind of thing", "odd", "MUSIC_VIDEO_TYPE_NEXT")]),
            shelf("Songs", vec![opens("Lanterns", "Album", "MPRElanterns", "MUSIC_PAGE_TYPE_ALBUM"), opens("Glass Harbour", "Artist", "UCharbour", "MUSIC_PAGE_TYPE_ARTIST")]),
            shelf("Community playlists", vec![opens("Harbour nights", "Playlist", "VLPLnights", "MUSIC_PAGE_TYPE_PLAYLIST")]),
            // Left out: a listener's profile, a podcast, an episode.
            shelf("Profiles", vec![opens("harbour_fan", "Profile", "UCfan", "MUSIC_PAGE_TYPE_USER_CHANNEL")]),
            shelf("Podcasts", vec![opens("Harbour talk", "Podcast", "MPSPtalk", "MUSIC_PAGE_TYPE_PODCAST_SHOW_DETAIL_PAGE"), plays("Episode 1", "ep1", "MUSIC_VIDEO_TYPE_PODCAST_EPISODE")]),
            shelf("Episodes", vec![row("Episode 2", json!([{ "text": "Harbour talk", "navigationEndpoint": page("MPSPtalk", "") }]), json!({ "playlistItemData": { "videoId": "ep2" }, "overlay": watch("ep2", "MUSIC_VIDEO_TYPE_UGC") }))]),
        ])
        .await;
        assert_eq!(found.top.as_ref().and_then(|top| top.channel.as_deref()), Some("UCharbour"));
        assert_eq!(
            titles(&found),
            [
                (SearchScope::Songs, vec!["Tidewater"]),
                (SearchScope::Videos, vec!["Night Bus"]),
                (SearchScope::Albums, vec!["Lanterns"]),
                (SearchScope::Artists, vec!["Glass Harbour"]),
                (SearchScope::Playlists, vec!["Harbour nights"]),
            ]
        );
        assert_eq!((found.corrected, found.next), (None, None));
    }

    #[tokio::test]
    async fn the_top_result_is_the_song_not_its_radio_and_never_a_podcast() {
        let mut song = watch("tide", "MUSIC_VIDEO_TYPE_ATV");
        song["watchEndpoint"]["playlistId"] = json!("RDAMVMtide");
        let top = all_of(vec![top_card("Tidewater", song)]).await.top.unwrap();
        assert_eq!((top.track.map(|track| track.ids[&Source::Youtube].clone()), top.list), (Some("tide".into()), None));
        let album = all_of(vec![top_card("Lanterns", page("MPRElanterns", "MUSIC_PAGE_TYPE_ALBUM"))]).await.top.unwrap();
        assert_eq!(album.list, Some(ListRef::Browse { id: "MPRElanterns".into() }));
        for link in [watch("ep1", "MUSIC_VIDEO_TYPE_PODCAST_EPISODE"), page("MPSPtalk", ""), page("UCfan", "MUSIC_PAGE_TYPE_USER_CHANNEL"), json!({})] {
            assert_eq!(all_of(vec![top_card("Harbour talk", link)]).await.top, None);
        }
    }

    /// Another layout: every row in an item section of its own.
    #[tokio::test]
    async fn rows_in_item_sections_are_read_too() {
        let alone = |row: Value| json!({ "itemSectionRenderer": { "contents": [row] } });
        let found = all_of(vec![alone(opens("Lanterns", "Album", "MPRElanterns", "MUSIC_PAGE_TYPE_ALBUM")), alone(opens("Low Tide", "Album", "MPRElow", "MUSIC_PAGE_TYPE_ALBUM"))]).await;
        assert_eq!(titles(&found), [(SearchScope::Albums, vec!["Lanterns", "Low Tide"])]);
    }

    #[tokio::test]
    async fn one_kind_comes_page_by_page() {
        let mut server = Server::new_async().await;
        let mut first = shelf("Albums", vec![opens("Lanterns", "Album", "MPRElanterns", "MUSIC_PAGE_TYPE_ALBUM"), opens("Glass Harbour", "Artist", "UCharbour", "MUSIC_PAGE_TYPE_ARTIST")]);
        first["musicShelfRenderer"]["continuations"] = json!([{ "nextContinuationData": { "continuation": "page2%3D" } }]);
        let asks_first = asked(&mut server, json!({ "query": "harbor", "params": ALBUMS }), &answer(vec![first])).await;
        let second = json!({ "continuationContents": { "musicShelfContinuation": { "contents": [opens("Low Tide", "Album", "MPRElow", "MUSIC_PAGE_TYPE_ALBUM")] } } });
        let asks_second = asked(&mut server, json!({ "continuation": "page2%3D" }), &second).await;
        let ytm = YouTubeMusic::anonymous_with_api(&server.url());
        let page = ytm.search_scope("harbor", SearchScope::Albums, None).await.unwrap();
        // Another kind among them is left out.
        assert_eq!((titles(&page), page.next.as_deref()), (vec![(SearchScope::Albums, vec!["Lanterns"])], Some("page2%3D")));
        let last = ytm.search_scope("harbor", SearchScope::Albums, page.next.as_deref()).await.unwrap();
        assert_eq!((titles(&last), last.next.as_deref()), (vec![(SearchScope::Albums, vec!["Low Tide"])], None));
        asks_first.assert_async().await;
        asks_second.assert_async().await;
    }

    #[tokio::test]
    async fn a_token_that_could_not_be_sent_back_ends_the_list() {
        let mut server = Server::new_async().await;
        let mut only = shelf("Songs", vec![plays("Tidewater", "tide", "")]);
        only["musicShelfRenderer"]["continuations"] = json!([{ "nextContinuationData": { "continuation": "not a token" } }]);
        asked(&mut server, json!({ "params": SONGS }), &answer(vec![only])).await;
        let page = YouTubeMusic::anonymous_with_api(&server.url()).search_scope("harbor", SearchScope::Songs, None).await.unwrap();
        assert_eq!((titles(&page), page.next.as_deref()), (vec![(SearchScope::Songs, vec!["Tidewater"])], None));
    }

    #[tokio::test]
    async fn both_corrections_are_read_and_the_words_typed_are_none() {
        let said = |kind: &str, words: Value| json!({ "itemSectionRenderer": { "contents": [{ kind: words }] } });
        let linked = json!({ "correctedQuery": { "runs": [{ "text": "har" }, { "text": "bour", "italics": true }] }, "correctedQueryEndpoint": { "searchEndpoint": { "query": "harbour" } } });
        let corrected = |applied| Some(Corrected { query: "harbour".into(), applied });
        assert_eq!(all_of(vec![said("showingResultsForRenderer", linked.clone())]).await.corrected, corrected(true));
        assert_eq!(all_of(vec![said("didYouMeanRenderer", linked)]).await.corrected, corrected(false));
        assert_eq!(all_of(vec![said("didYouMeanRenderer", json!({ "correctedQuery": { "runs": [{ "text": "har" }, { "text": "bour" }] } }))]).await.corrected, corrected(false));
        assert_eq!(all_of(vec![said("didYouMeanRenderer", json!({ "correctedQuery": { "runs": [{ "text": "Harbor" }] } }))]).await.corrected, None);
    }

    #[tokio::test]
    async fn no_results_and_unknown_shapes_are_empty() {
        let nothing = YtmSearch { top: None, sections: vec![], corrected: None, next: None };
        let odd = [
            json!(null),
            json!([]),
            json!({ "contents": 5 }),
            answer(vec![json!({ "itemSectionRenderer": { "contents": [{ "messageRenderer": { "text": { "runs": [{ "text": "No results" }] } } }] } })]),
            answer(vec![json!({ "musicCardShelfRenderer": { "title": 3, "onTap": { "watchEndpoint": [] } } }), json!({ "musicShelfRenderer": { "contents": [{ "musicResponsiveListItemRenderer": 7 }], "continuations": [{ "nextContinuationData": { "continuation": 9 } }] } })]),
            answer(vec![json!({ "didYouMeanRenderer": "x" }), json!({ "showingResultsForRenderer": { "correctedQueryEndpoint": { "searchEndpoint": { "query": 4 } } } })]),
        ];
        for page in &odd {
            let mut server = Server::new_async().await;
            server.mock("POST", "/search").match_query(Matcher::Any).with_body(page.to_string()).create_async().await;
            let ytm = YouTubeMusic::anonymous_with_api(&server.url());
            assert_eq!(ytm.search_all("harbor").await.unwrap(), nothing, "{page}");
            assert_eq!(ytm.search_scope("harbor", SearchScope::Artists, None).await.unwrap(), nothing, "{page}");
        }
    }

    /// Google's refusal: one request, then none, not even signed out.
    #[tokio::test]
    async fn a_refused_search_keeps_the_next_ones_quiet() {
        let mut server = Server::new_async().await;
        let refused = server.mock("POST", "/search").match_query(Matcher::Any).with_status(429).with_body("Sorry").expect(1).create_async().await;
        let ytm = YouTubeMusic::with_api(&server.url(), COOKIE).unwrap();
        let quiet = Mutex::new(Quiet::new());
        assert!(quietly(&quiet, ytm.search_all("harbor")).await.unwrap_err().to_string().contains("429"));
        assert!(quietly(&quiet, ytm.search_scope("harbor", SearchScope::Albums, None)).await.is_err());
        refused.assert_async().await;
    }

    /// The smoke test's mock (e2e/mock.mjs) answers a search over every kind with this file.
    #[tokio::test]
    async fn smoke_test_fixture_reads() {
        let mut server = Server::new_async().await;
        server.mock("POST", "/search").match_query(Matcher::Any).with_body(include_str!("../../../../e2e/fixtures/ytmusic-search-all.json")).create_async().await;
        let found = YouTubeMusic::anonymous_with_api(&server.url()).search_all("paper lanterns").await.unwrap();
        assert_eq!(found.top.as_ref().map(|top| top.title.as_str()), Some("Lanterns"));
        assert_eq!(titles(&found), [(SearchScope::Albums, vec!["Lanterns"]), (SearchScope::Artists, vec!["Glass Harbour"]), (SearchScope::Playlists, vec!["Lantern light"])]);
    }
}
