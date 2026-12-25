//! The account's listening history on YouTube Music, by day. Read only.

use super::{YouTubeMusic, all, rows, text};
use anyhow::Result;
use music_core::model::Track;
use serde::Serialize;
use serde_json::{Value, json};

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmHistoryDay")]
pub struct HistoryDay {
    /// "Today", "Last week"…, as YouTube Music says it.
    pub title: String,
    pub tracks: Vec<Track>,
}

/// A shelf for each day. None: nothing played, or the history paused, a message in their place.
fn days(page: &Value) -> Vec<HistoryDay> {
    let day = |shelf: &Value| HistoryDay { title: shelf.get("title").and_then(text).unwrap_or_default(), tracks: rows(shelf) };
    all(page, "musicShelfRenderer").into_iter().map(day).filter(|day| !day.tracks.is_empty()).collect()
}

impl YouTubeMusic {
    /// Its first page only (about 200 songs): one request.
    pub async fn history(&self) -> Result<Vec<HistoryDay>> {
        Ok(days(&self.call("browse", json!({ "browseId": "FEmusic_history" })).await?))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mockito::{Matcher, Server};

    fn title(said: &str) -> Value {
        json!({ "runs": [{ "text": said }] })
    }

    fn song(name: &str, video: &str) -> Value {
        json!({ "musicResponsiveListItemRenderer": { "playlistItemData": { "videoId": video }, "flexColumns": [
            { "musicResponsiveListItemFlexColumnRenderer": { "text": title(name) } },
            { "musicResponsiveListItemFlexColumnRenderer": { "text": title("Glass Harbour") } }
        ] } })
    }

    fn page(blocks: Vec<Value>) -> Value {
        json!({ "contents": { "singleColumnBrowseResultsRenderer": { "tabs": [{ "tabRenderer": { "content": { "sectionListRenderer": { "contents": blocks } } } }] } } })
    }

    #[tokio::test]
    async fn the_history_comes_day_by_day_in_one_request() {
        let mut server = Server::new_async().await;
        let shelf = |name: &str, songs: Vec<Value>| json!({ "musicShelfRenderer": { "title": title(name), "contents": songs, "continuations": [{ "nextContinuationData": { "continuation": "more" } }] } });
        let body = page(vec![shelf("Today", vec![song("Salt Maps", "v1"), song("Low Light", "v2")]), shelf("Podcasts gone", vec![]), shelf("Last week", vec![song("Salt Maps", "v1")])]);
        let asked = server.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "browseId": "FEmusic_history" }))).with_body(body.to_string()).expect(1).create_async().await;
        let read = YouTubeMusic::with_api(&server.url(), "SAPISID=abc").unwrap().history().await.unwrap();
        let read: Vec<_> = read.iter().map(|day| (day.title.as_str(), day.tracks.iter().map(|track| track.title.as_str()).collect::<Vec<_>>())).collect();
        assert_eq!(read, [("Today", vec!["Salt Maps", "Low Light"]), ("Last week", vec!["Salt Maps"])]);
        asked.assert_async().await;
    }

    #[test]
    fn an_empty_or_paused_history_is_no_day() {
        let notice = json!({ "musicNotifierShelfRenderer": { "message": title("Your history is paused") } });
        for nothing in [page(vec![json!({ "itemSectionRenderer": { "contents": [notice] } })]), json!({}), json!({ "musicShelfRenderer": 4 }), json!(null)] {
            assert_eq!(days(&nothing), [], "{nothing}");
        }
    }
}
