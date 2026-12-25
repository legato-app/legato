//! The Related tab of a song: what YouTube Music puts beside it.

use super::home::shelves;
use super::{Shelf, YouTubeMusic, all, valid_id};
use anyhow::Result;
use serde_json::{Value, json};

/// The page behind the song's Related tab: told by its type, never by the tab's name.
fn related_page(next: &Value) -> Option<&str> {
    all(next, "tabRenderer").into_iter().find_map(|tab| {
        let link = tab.pointer("/endpoint/browseEndpoint")?;
        let kind = link.pointer("/browseEndpointContextSupportedConfigs/browseEndpointContextMusicConfig/pageType")?;
        (kind == "MUSIC_PAGE_TYPE_TRACK_RELATED").then(|| link.get("browseId")?.as_str().filter(|id| valid_id(id)))?
    })
}

impl YouTubeMusic {
    /// Two requests: the song's tabs, then its Related one. Empty: the song has no such tab.
    pub async fn related_to(&self, video_id: &str) -> Result<Vec<Shelf>> {
        let next = self.call("next", json!({ "videoId": video_id, "isAudioOnly": true })).await?;
        let Some(id) = related_page(&next) else { return Ok(Vec::new()) };
        Ok(shelves(&self.call("browse", json!({ "browseId": id })).await?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::ytmusic::quietly;
    use mockito::{Matcher, Mock, Server, ServerGuard};
    use music_core::searchpace::Quiet;
    use std::sync::Mutex;

    fn tab(name: &str, kind: &str, id: &str) -> Value {
        json!({ "tabRenderer": { "title": name, "endpoint": { "browseEndpoint": { "browseId": id, "browseEndpointContextSupportedConfigs": { "browseEndpointContextMusicConfig": { "pageType": kind } } } } } })
    }

    fn tabs(more: Vec<Value>) -> Value {
        let first = vec![json!({ "tabRenderer": { "title": "Up next", "content": {} } }), tab("Lyrics", "MUSIC_PAGE_TYPE_TRACK_LYRICS", "MPLYt_1")];
        json!({ "contents": { "tabs": ([first, more].concat()) } })
    }

    async fn answers(s: &mut ServerGuard, path: &str, asked: Value, status: usize, body: &Value, times: usize) -> Mock {
        s.mock("POST", path).match_query(Matcher::Any).match_body(Matcher::PartialJson(asked)).with_status(status).with_body(body.to_string()).expect(times).create_async().await
    }

    #[tokio::test]
    async fn the_related_tab_is_read_in_two_requests() {
        let mut s = Server::new_async().await;
        let column = |words: &str| json!({ "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": words }] } } });
        let song = json!({ "musicResponsiveListItemRenderer": { "playlistItemData": { "videoId": "low" }, "flexColumns": [column("Low Water"), column("Tidewater")] } });
        let artist = json!({ "musicTwoRowItemRenderer": { "title": { "runs": [{ "text": "Tidewater" }] }, "navigationEndpoint": { "browseEndpoint": { "browseId": "UCtide", "browseEndpointContextSupportedConfigs": { "browseEndpointContextMusicConfig": { "pageType": "MUSIC_PAGE_TYPE_ARTIST" } } } } } });
        let shelf = |title: &str, item: Value| json!({ "musicCarouselShelfRenderer": { "header": { "musicCarouselShelfBasicHeaderRenderer": { "title": { "runs": [{ "text": title }] } } }, "contents": [item] } });
        // The tab's name says nothing: its type does.
        let next = answers(&mut s, "/next", json!({ "videoId": "paper" }), 200, &tabs(vec![tab("Whatever", "MUSIC_PAGE_TYPE_TRACK_RELATED", "MPTRt_1")]), 1).await;
        let page = answers(&mut s, "/browse", json!({ "browseId": "MPTRt_1" }), 200, &json!({ "contents": [shelf("You might also like", song), shelf("Similar artists", artist), { "musicDescriptionShelfRenderer": {} }] }), 1).await;
        let found = YouTubeMusic::anonymous_with_api(&s.url()).related_to("paper").await.unwrap();
        assert_eq!(found.iter().map(|shelf| (shelf.title.as_str(), shelf.items[0].title.as_str())).collect::<Vec<_>>(), [("You might also like", "Low Water"), ("Similar artists", "Tidewater")]);
        assert!(found[0].items[0].track.is_some() && found[1].items[0].channel.as_deref() == Some("UCtide"));
        next.assert_async().await;
        page.assert_async().await;
    }

    #[tokio::test]
    async fn no_such_tab_or_an_unknown_page_is_empty() {
        for next in [tabs(vec![]), tabs(vec![tab("Related", "MUSIC_PAGE_TYPE_TRACK_RELATED", "not an id")]), json!([4])] {
            let mut s = Server::new_async().await;
            answers(&mut s, "/next", json!({}), 200, &next, 1).await;
            let page = answers(&mut s, "/browse", json!({}), 200, &json!({}), 0).await;
            assert!(YouTubeMusic::anonymous_with_api(&s.url()).related_to("paper").await.unwrap().is_empty());
            page.assert_async().await;
        }
        let mut s = Server::new_async().await;
        answers(&mut s, "/next", json!({}), 200, &tabs(vec![tab("Related", "MUSIC_PAGE_TYPE_TRACK_RELATED", "MPTRt_1")]), 1).await;
        answers(&mut s, "/browse", json!({}), 200, &json!({ "contents": [{ "a new kind of shelf": 1 }] }), 1).await;
        assert!(YouTubeMusic::anonymous_with_api(&s.url()).related_to("paper").await.unwrap().is_empty());
    }

    #[tokio::test]
    async fn a_refusal_stops_the_second_request_and_the_next_songs() {
        let mut s = Server::new_async().await;
        let next = answers(&mut s, "/next", json!({}), 429, &json!({}), 1).await;
        let page = answers(&mut s, "/browse", json!({}), 200, &json!({}), 0).await;
        let (yt, quiet) = (YouTubeMusic::anonymous_with_api(&s.url()), Mutex::new(Quiet::new()));
        assert!(quietly(&quiet, yt.related_to("paper")).await.is_err());
        let held = quietly(&quiet, yt.related_to("low")).await.unwrap_err();
        assert!(held.to_string().contains("refused a moment ago"), "{held}");
        next.assert_async().await;
        page.assert_async().await;
    }
}
