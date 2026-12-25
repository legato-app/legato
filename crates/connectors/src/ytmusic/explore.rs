//! YouTube Music's Explore: new releases, moods and genres, charts by country, and the page behind a shelf's "More".

use super::home::{items, more, more_link};
use super::{Mood, More, Shelf, YouTubeMusic, all, continuation, text, valid_mood, valid_token};
use anyhow::Result;
use serde::Serialize;
use serde_json::{Value, json};

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmExplore")]
pub struct Explore {
    pub shelves: Vec<Shelf>,
}

/// "Moods & moments", "Genres": each mood's params open its page (`More` with id `FEmusic_moods_and_genres_category`).
#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmMoodGroup")]
pub struct MoodGroup {
    pub title: String,
    pub moods: Vec<Mood>,
}

/// The page behind a "More" link; a lone grid comes as one shelf without a title.
#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmMorePage")]
pub struct MorePage {
    pub shelves: Vec<Shelf>,
    pub next: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmCharts")]
pub struct Charts {
    /// Two letters; "ZZ" = the whole world.
    pub country: String,
    /// The countries YouTube Music has charts for.
    pub countries: Vec<String>,
    pub shelves: Vec<Shelf>,
}

/// Two capital letters: it goes into a request.
pub fn valid_country(country: &str) -> bool {
    country.len() == 2 && country.bytes().all(|b| b.is_ascii_uppercase())
}

/// A block of a page as a shelf: its header's title and link, its cards or rows. None: nothing the app can show in it.
fn shelf(block: &Value) -> Option<Shelf> {
    let header = block.get("header").and_then(|header| header.as_object()?.values().next()).unwrap_or(block);
    let items = block.get("contents").or_else(|| block.get("items")).map(items).filter(|items| !items.is_empty())?;
    Some(Shelf { title: header.get("title").and_then(text).unwrap_or_default(), items, more: more_link(header) })
}

/// Every shelf of a page in its order, whatever draws it: carousels, grids, lists of rows; a next page's too.
fn collect(page: &Value, found: &mut Vec<Shelf>) {
    match page {
        Value::Array(list) => list.iter().for_each(|child| collect(child, found)),
        Value::Object(fields) => {
            for (kind, child) in fields {
                match kind.as_str() {
                    "musicCarouselShelfRenderer" | "musicImmersiveCarouselShelfRenderer" | "gridRenderer" | "gridContinuation" | "musicShelfRenderer" | "musicShelfContinuation" => found.extend(shelf(child)),
                    // The rest of a grid comes bare, the rest of a page as blocks.
                    "continuationItems" => match shelf(&json!({ "items": child })) {
                        Some(rest) => found.push(rest),
                        None => collect(child, found),
                    },
                    _ => collect(child, found),
                }
            }
        }
        _ => {}
    }
}

fn page_shelves(page: &Value) -> Vec<Shelf> {
    let mut found = Vec::new();
    collect(page, &mut found);
    found
}

fn titled(page: &Value) -> Vec<Shelf> {
    page_shelves(page).into_iter().filter(|shelf| !shelf.title.trim().is_empty()).collect()
}

/// Podcasts have their own place in the app (RSS): known by the page they lead to, never by their words.
fn podcasts(shelf: &Shelf) -> bool {
    shelf.more.as_ref().is_some_and(|more| more.id.contains("non_music") || more.id.contains("podcast"))
}

fn mood_groups(page: &Value) -> Vec<MoodGroup> {
    let mood = |button: &Value| {
        let link = button.pointer("/clickCommand/browseEndpoint")?;
        (link.get("browseId")?.as_str()? == MOOD_PAGE).then_some(())?;
        let params = link.get("params")?.as_str().filter(|params| valid_mood(params))?;
        Some(Mood { title: button.get("buttonText").and_then(text)?, params: params.into() })
    };
    all(page, "gridRenderer")
        .into_iter()
        .filter_map(|grid| {
            let moods: Vec<Mood> = all(grid, "musicNavigationButtonRenderer").into_iter().filter_map(mood).collect();
            (!moods.is_empty()).then(|| MoodGroup { title: grid.pointer("/header/gridHeaderRenderer/title").and_then(text).unwrap_or_default(), moods })
        })
        .collect()
}

fn charts(page: &Value, asked: &str) -> Charts {
    let mut countries: Vec<String> = Vec::new();
    let mut picked = None;
    for choice in all(page, "musicFormBooleanChoice") {
        let Some(code) = choice.get("opaqueToken").and_then(Value::as_str).filter(|code| valid_country(code)) else { continue };
        if choice.get("selected").and_then(Value::as_bool) == Some(true) {
            picked = Some(code);
        }
        if !countries.iter().any(|known| known == code) {
            countries.push(code.into());
        }
    }
    // A country without charts: YouTube Music shows another one's, the one its list says.
    let known = countries.is_empty() || countries.iter().any(|country| country == asked);
    Charts { country: if known { asked } else { picked.unwrap_or("ZZ") }.into(), countries, shelves: titled(page) }
}

/// `asked`: the token this page was asked with.
fn more_of(page: &Value, asked: Option<&str>) -> MorePage {
    let shelves = page_shelves(page);
    let grid = ["gridRenderer", "gridContinuation", "continuationItems"].into_iter().flat_map(|kind| all(page, kind)).find_map(continuation);
    // A page without anything to show, or the same one again, ends the list.
    let next = grid.or_else(|| more(page)).filter(|token| !shelves.is_empty() && valid_token(token) && asked != Some(token));
    MorePage { shelves, next }
}

const MOOD_PAGE: &str = "FEmusic_moods_and_genres_category";

impl YouTubeMusic {
    pub async fn explore(&self) -> Result<Explore> {
        let page = self.call("browse", json!({ "browseId": "FEmusic_explore" })).await?;
        Ok(Explore { shelves: titled(&page).into_iter().filter(|shelf| !podcasts(shelf)).collect() })
    }

    pub async fn mood_groups(&self) -> Result<Vec<MoodGroup>> {
        Ok(mood_groups(&self.call("browse", json!({ "browseId": "FEmusic_moods_and_genres" })).await?))
    }

    pub async fn charts(&self, country: &str) -> Result<Charts> {
        Ok(charts(&self.call("browse", json!({ "browseId": "FEmusic_charts", "formData": { "selectedValues": [country] } })).await?, country))
    }

    /// `next`: the last page's token.
    pub async fn more_page(&self, more: &More, next: Option<&str>) -> Result<MorePage> {
        let mut body = next.map_or_else(|| json!({ "browseId": more.id }), |token| json!({ "continuation": token }));
        if let (None, Some(params)) = (next, &more.params) {
            body["params"] = json!(params);
        }
        Ok(more_of(&self.call("browse", body).await?, next))
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mockito::Matcher;

    fn title(said: &str) -> Value {
        json!({ "runs": [{ "text": said }] })
    }

    fn album(name: &str, id: &str) -> Value {
        json!({ "musicTwoRowItemRenderer": { "title": title(name), "subtitle": title("Album"), "navigationEndpoint": { "browseEndpoint": { "browseId": id } } } })
    }

    fn carousel(name: &str, more: &str, contents: Vec<Value>) -> Value {
        json!({ "musicCarouselShelfRenderer": {
            "header": { "musicCarouselShelfBasicHeaderRenderer": { "title": title(name), "moreContentButton": { "buttonRenderer": { "navigationEndpoint": { "browseEndpoint": { "browseId": more } } } } } },
            "contents": contents
        } })
    }

    fn page(sections: Vec<Value>) -> Value {
        json!({ "contents": { "singleColumnBrowseResultsRenderer": { "tabs": [{ "tabRenderer": { "content": { "sectionListRenderer": { "contents": sections } } } }] } } })
    }

    fn button(name: &str, id: &str, params: &str) -> Value {
        json!({ "musicNavigationButtonRenderer": { "buttonText": title(name), "clickCommand": { "browseEndpoint": { "browseId": id, "params": params } } } })
    }

    fn names(shelves: &[Shelf]) -> Vec<(&str, Vec<&str>)> {
        shelves.iter().map(|shelf| (shelf.title.as_str(), shelf.items.iter().map(|item| item.title.as_str()).collect())).collect()
    }

    /// A chart's row: its rank only when signed in.
    fn ranked(name: &str, channel: &str, rank: Option<&str>) -> Value {
        let mut row = json!({ "navigationEndpoint": { "browseEndpoint": { "browseId": channel } }, "flexColumns": [
            { "musicResponsiveListItemFlexColumnRenderer": { "text": title(name) } },
            { "musicResponsiveListItemFlexColumnRenderer": { "text": title("2.1M subscribers") } }
        ] });
        if let Some(rank) = rank {
            row["customIndexColumn"] = json!({ "musicCustomIndexColumnRenderer": { "text": title(rank), "icon": { "iconType": "ARROW_DROP_UP" } } });
        }
        json!({ "musicResponsiveListItemRenderer": row })
    }

    #[tokio::test]
    async fn explore_keeps_the_music_in_the_pages_order() {
        let mut server = mockito::Server::new_async().await;
        let body = page(vec![
            json!({ "gridRenderer": { "items": [button("Charts", "FEmusic_charts", "")] } }),
            carousel("New albums & singles", "FEmusic_new_releases_albums", vec![album("Salt Maps", "MPREsalt")]),
            carousel("Moods & genres", "FEmusic_moods_and_genres", vec![button("Chill", MOOD_PAGE, "ggMP")]),
            carousel("Popular episodes", "FEmusic_top_non_music_audio_episodes", vec![album("A talk", "VLPLtalk")]),
            carousel("Trending", "VLPLtrend", vec![ranked("Tidewater", "UCtide", None)]),
        ]);
        let asked = server.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "browseId": "FEmusic_explore" }))).with_body(body.to_string()).expect(1).create_async().await;
        let explore = YouTubeMusic::anonymous_with_api(&server.url()).explore().await.unwrap();
        assert_eq!(names(&explore.shelves), [("New albums & singles", vec!["Salt Maps"]), ("Trending", vec!["Tidewater"])]);
        assert_eq!(explore.shelves[0].more.as_ref().map(|more| more.id.as_str()), Some("FEmusic_new_releases_albums"));
        asked.assert_async().await;
    }

    #[test]
    fn moods_come_by_group_with_what_opens_them() {
        let grid = |name: &str, items: Vec<Value>| json!({ "gridRenderer": { "header": { "gridHeaderRenderer": { "title": title(name) } }, "items": items } });
        let groups = mood_groups(&page(vec![
            grid("Moods & moments", vec![button("Chill", MOOD_PAGE, "ggMPchill"), button("Odd", MOOD_PAGE, "not ok"), button("Elsewhere", "FEmusic_home", "ggMP")]),
            grid("Genres", vec![button("Jazz", MOOD_PAGE, "ggMPjazz")]),
            grid("Empty", vec![]),
        ]));
        let read: Vec<_> = groups.iter().map(|group| (group.title.as_str(), group.moods.iter().map(|mood| (mood.title.as_str(), mood.params.as_str())).collect::<Vec<_>>())).collect();
        assert_eq!(read, [("Moods & moments", vec![("Chill", "ggMPchill")]), ("Genres", vec![("Jazz", "ggMPjazz")])]);
    }

    #[test]
    fn a_page_of_carousels_and_grids_keeps_its_order() {
        let read = more_of(
            &page(vec![
                carousel("Chill playlists", "VLPLa", vec![album("Slow tide", "VLPLslow")]),
                json!({ "itemSectionRenderer": { "contents": [{ "gridRenderer": { "header": { "gridHeaderRenderer": { "title": title("Community playlists") } }, "items": [album("Harbour nights", "VLPLnights")] } }] } }),
                json!({ "musicImmersiveCarouselShelfRenderer": { "header": { "musicImmersiveCarouselShelfBasicHeaderRenderer": { "title": title("Featured") } }, "contents": [album("Low light", "VLPLlow")] } }),
            ]),
            None,
        );
        assert_eq!(names(&read.shelves), [("Chill playlists", vec!["Slow tide"]), ("Community playlists", vec!["Harbour nights"]), ("Featured", vec!["Low light"])]);
        assert_eq!(read.next, None);
    }

    #[tokio::test]
    async fn a_lone_grid_goes_on_page_after_page() {
        let mut server = mockito::Server::new_async().await;
        let token = |token: &str| json!([{ "nextContinuationData": { "continuation": token } }]);
        let first = page(vec![json!({ "gridRenderer": { "items": [album("Salt Maps", "MPREsalt")], "continuations": token("tok1") } })]);
        let second = json!({ "continuationContents": { "gridContinuation": { "items": [album("Low Light", "MPRElow")], "continuations": token("tok2") } } });
        let third = json!({ "onResponseReceivedActions": [{ "appendContinuationItemsAction": { "continuationItems": [album("Undertow", "MPREunder"), { "continuationItemRenderer": { "continuationEndpoint": { "continuationCommand": { "token": "tok2" } } } }] } }] });
        let mut asked = Vec::new();
        for (wanted, answer) in [(json!({ "browseId": "MPADUCtide", "params": "ggMI" }), &first), (json!({ "continuation": "tok1" }), &second), (json!({ "continuation": "tok2" }), &third)] {
            asked.push(server.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(wanted)).with_body(answer.to_string()).expect(1).create_async().await);
        }
        let yt = YouTubeMusic::anonymous_with_api(&server.url());
        let more = More { id: "MPADUCtide".into(), params: Some("ggMI".into()) };
        let mut read = yt.more_page(&more, None).await.unwrap();
        assert_eq!((names(&read.shelves), read.next.as_deref()), (vec![("", vec!["Salt Maps"])], Some("tok1")));
        read = yt.more_page(&more, Some("tok1")).await.unwrap();
        assert_eq!((names(&read.shelves), read.next.as_deref()), (vec![("", vec!["Low Light"])], Some("tok2")));
        read = yt.more_page(&more, Some("tok2")).await.unwrap();
        assert_eq!((names(&read.shelves), read.next), (vec![("", vec!["Undertow"])], None), "the same page again: the end");
        for request in asked {
            request.assert_async().await;
        }
    }

    #[test]
    fn a_next_page_with_nothing_to_show_ends_the_list() {
        let empty = json!({ "continuationContents": { "gridContinuation": { "items": [], "continuations": [{ "nextContinuationData": { "continuation": "tok3" } }] } } });
        assert_eq!(more_of(&empty, Some("tok2")), MorePage { shelves: vec![], next: None });
    }

    fn chart_page(rank: Option<&str>) -> Value {
        let choice = |code: &str, selected: bool| json!({ "payload": { "musicFormBooleanChoice": { "opaqueToken": code, "selected": selected } } });
        let mut read = page(vec![json!({ "musicShelfRenderer": { "subheaders": [] } }), carousel("Top artists", "", vec![ranked("Tidewater", "UCtide", rank), ranked("Glass Harbour", "UCgh", rank)])]);
        read["frameworkUpdates"] = json!({ "entityBatchUpdate": { "mutations": [choice("ZZ", true), choice("FR", false), choice("FR", false), choice("not a country", false)] } });
        read
    }

    #[test]
    fn charts_read_the_same_with_and_without_ranks() {
        let plain = charts(&chart_page(None), "FR");
        assert_eq!(plain, charts(&chart_page(Some("1")), "FR"));
        assert_eq!((plain.country.as_str(), plain.countries.clone()), ("FR", vec!["ZZ".to_string(), "FR".into()]));
        assert_eq!(names(&plain.shelves), [("Top artists", vec!["Tidewater", "Glass Harbour"])]);
        assert_eq!(plain.shelves[0].items[0].channel.as_deref(), Some("UCtide"));
    }

    #[tokio::test]
    async fn a_country_without_charts_says_whose_it_shows() {
        assert_eq!(charts(&chart_page(None), "AQ").country, "ZZ");
        let mut server = mockito::Server::new_async().await;
        let body = json!({ "browseId": "FEmusic_charts", "formData": { "selectedValues": ["AQ"] } });
        let asked = server.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(body)).with_body(json!({}).to_string()).expect(1).create_async().await;
        let read = YouTubeMusic::anonymous_with_api(&server.url()).charts("AQ").await.unwrap();
        assert_eq!(read, Charts { country: "AQ".into(), countries: vec![], shelves: vec![] });
        asked.assert_async().await;
    }

    #[test]
    fn unknown_shapes_give_nothing() {
        for odd in [json!(null), json!([]), json!(4), json!({ "gridRenderer": 3 }), json!({ "gridRenderer": { "items": "x", "header": [] } }), json!({ "musicCarouselShelfRenderer": { "header": {}, "contents": [{ "musicTwoRowItemRenderer": 1 }] } }), json!({ "continuationItems": { "a": 1 } }), json!({ "musicFormBooleanChoice": { "opaqueToken": 5 } })] {
            assert_eq!(more_of(&odd, None), MorePage { shelves: vec![], next: None }, "{odd}");
            assert!(mood_groups(&odd).is_empty(), "{odd}");
            assert_eq!(charts(&odd, "FR"), Charts { country: "FR".into(), countries: vec![], shelves: vec![] }, "{odd}");
        }
    }
}
