//! Keyless YouTube helpers: video links, oEmbed metadata, artist/title from video titles.
//! Account features (library, search, export) live in `ytmusic` (Google sign-in).

use crate::google::{ask_aside, refusals};
use anyhow::Result;
use music_core::matching::{only_tags, read_credit};
use music_core::model::{Source, Track};
use regex::Regex;
use serde::Deserialize;
use std::collections::BTreeMap;
use std::sync::LazyLock;
use url::Url;

static TOPIC: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(.+) - Topic$").unwrap());
static DASH: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(.+?)\s+[-–—]\s+(.+)$").unwrap());
static CHANNEL_NOISE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\s*VEVO$|\s*-?\s*Official$").unwrap());
static VIDEO_ID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?:youtube\.com/(?:watch\?(?:[^#]*&)?v=|shorts/|embed/|live/)|youtu\.be/)([\w-]{11})").unwrap());

/// Guess (artist, title). "X - Topic" channel = clean metadata; else "Artist - Title", bracketed tags kept out of the
/// artist (`read_credit`); else channel, also when the right of the dash is only tags (`only_tags`).
pub fn parse_video(title: &str, channel: &str) -> (String, String) {
    if let Some(c) = TOPIC.captures(channel) {
        return (c[1].to_string(), title.to_string());
    }
    if let Some(c) = DASH.captures(title).filter(|sides| !only_tags(&sides[2])) {
        return read_credit(&c[1], &c[2], |_| false);
    }
    (CHANNEL_NOISE.replace_all(channel, "").into_owned(), title.to_string())
}

/// `parse_video`'s reading put right for a video titled backwards (`music_core::matching::read_credit`).
pub fn turn_round(track: &mut Track, raw_title: &str, channel: &str, known: impl Fn(&str) -> bool) {
    // Only what the dash split: a topic channel and a channel's name are the artist already.
    if TOPIC.is_match(channel) {
        return;
    }
    if let Some(sides) = DASH.captures(raw_title).filter(|sides| !only_tags(&sides[2])) {
        (track.artist, track.title) = read_credit(&sides[1], &sides[2], known);
    }
}

/// Keyless video metadata endpoint.
pub const OEMBED: &str = "https://www.youtube.com/oembed";

static PLAYLIST_ID: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^\s*(?:https?://)?(?:(?:www|m|music)\.)?youtube\.com/(?:playlist|watch)\?(?:[^#\s]*&)?list=([\w-]{2,80})(?:[&#]\S*)?\s*$").unwrap());

/// Playlist id from a YouTube / YouTube Music playlist's link, the link alone. A link that names a video is that song's,
/// its list left aside. Same rule as `youtubeList` in the interface (shared/format.ts).
pub fn playlist_id(link: &str) -> Option<String> {
    if video_id(link).is_some() {
        return None;
    }
    PLAYLIST_ID.captures(link).map(|c| c[1].to_string())
}

/// Video id from a YouTube / YouTube Music / Shorts / youtu.be link.
pub fn video_id(link: &str) -> Option<String> {
    VIDEO_ID.captures(link).map(|c| c[1].to_string())
}

#[derive(Deserialize)]
struct OEmbed {
    title: String,
    author_name: String,
}

/// Track from a pasted or shared link, no key or login (oEmbed). oEmbed has no duration. `known` artists tell a title
/// written backwards (`turn_round`).
pub async fn track_from_link(link: &str, oembed: &str, known: impl Fn(&str) -> bool) -> Result<Track> {
    let id = video_id(link).ok_or_else(|| anyhow::anyhow!("YouTube link not recognized"))?;
    let watch = format!("https://www.youtube.com/watch?v={id}");
    let url = Url::parse_with_params(oembed, &[("url", watch.as_str()), ("format", "json")])?;
    let o: OEmbed = ask_aside(&refusals(oembed), "YouTube link", crate::http().get(url)).await?.json().await?;
    let (artist, title) = parse_video(&o.title, &o.author_name);
    let mut track = Track { title, artist, art: Some(music_core::model::youtube_art(&id)), ids: BTreeMap::from([(Source::Youtube, id)]), ..Default::default() };
    turn_round(&mut track, &o.title, &o.author_name, known);
    Ok(track)
}

/// oEmbed answered that there is nothing to name: the video is private, gone, or no video. Any other error says nothing of it.
pub fn no_such_video(error: &str) -> bool {
    error.contains("→ 4") && !crate::refused(error)
}

/// May this video play in an embed? oEmbed answers 401 when its owner turned embedding off (or it's private): false.
/// Any other answer about the video (fine, removed) = true: the embed itself says the rest. An error: not known.
pub async fn embeddable(id: &str, oembed: &str) -> Result<bool> {
    let watch = format!("https://www.youtube.com/watch?v={id}");
    let url = Url::parse_with_params(oembed, &[("url", watch.as_str()), ("format", "json")])?;
    match ask_aside(&refusals(oembed), "YouTube link", crate::http().get(url)).await {
        Err(e) if e.to_string().contains("→ 401") => Ok(false),
        Err(e) if no_such_video(&e.to_string()) => Ok(true),
        answer => answer.map(|_| true),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use mockito::{Matcher, Server};
    use serde_json::{Value, json};

    #[test]
    fn parses_video_titles() {
        for (title, channel, artist, out) in [
            ("Get Lucky", "Daft Punk - Topic", "Daft Punk", "Get Lucky"),
            ("Daft Punk - Get Lucky (Official Audio) ft. Pharrell Williams", "DaftPunkVEVO", "Daft Punk", "Get Lucky (Official Audio) ft. Pharrell Williams"),
            ("Stromae – Alors on danse", "stromae", "Stromae", "Alors on danse"),
            ("Hello", "AdeleVEVO", "Adele", "Hello"),
            ("Bad Guy", "Billie Eilish Official", "Billie Eilish", "Bad Guy"),
            // 2026-12-12: brackets after the dash are no title; the whole title stays, the channel is the artist.
            ("Song - ( Best Part ) - ( Slowed )", "Some Uploads", "Some Uploads", "Song - ( Best Part ) - ( Slowed )"),
            ("Song - (Slowed + Reverb)", "Some Uploads", "Some Uploads", "Song - (Slowed + Reverb)"),
            ("Artist - (Title)", "Some Uploads", "Artist", "(Title)"),
        ] {
            assert_eq!(parse_video(title, channel), (artist.to_string(), out.to_string()), "{title}");
        }
    }

    #[test]
    fn a_bracketed_tag_never_lands_in_the_artist() {
        let known = |key: &str| key == "playboi carti";
        for (open, close) in [("[", "]"), ("(", ")")] {
            let tag = format!("{open}Alternate intro{close}");
            for raw in [format!("Playboi Carti - Long Time {tag}"), format!("Long Time {tag} - Playboi Carti"), format!("{tag} Playboi Carti - Long Time"), format!("Playboi Carti - {tag} Long Time"), format!("Long Time - {tag} Playboi Carti")] {
                for channel in ["Some Uploads", "PlayboiCartiVEVO"] {
                    let (artist, title) = parse_video(&raw, channel);
                    let mut track = Track { artist, title, ..Default::default() };
                    turn_round(&mut track, &raw, channel, known);
                    assert_eq!(track.artist, "Playboi Carti", "{raw}");
                    // A tag already after the title stays as written, a moved one comes in parentheses.
                    assert!(track.title == format!("Long Time {tag}") || track.title == "Long Time (Alternate intro)", "{raw}: {}", track.title);
                }
                // A topic channel's metadata: its name is the artist, the title whole.
                assert_eq!(parse_video(&raw, "Playboi Carti - Topic"), ("Playboi Carti".to_string(), raw.clone()));
            }
        }
        // Before the artists are known, a tag still stays out of the name.
        assert_eq!(parse_video("Long Time [Alternate intro] - Playboi Carti", "x"), ("Long Time".to_string(), "Playboi Carti (Alternate intro)".to_string()));
    }

    #[test]
    fn a_backwards_title_is_turned_round_only_where_the_dash_split_it() {
        let known = |key: &str| key == "doja cat";
        let read = |raw: &str, channel: &str| {
            let (artist, title) = parse_video(raw, channel);
            let mut track = Track { artist, title, ..Default::default() };
            turn_round(&mut track, raw, channel, known);
            (track.artist, track.title)
        };
        let pair = |artist: &str, title: &str| (artist.to_string(), title.to_string());
        assert_eq!(read("like that - doja cat *slowed*", "VinyllMusic"), pair("doja cat", "like that *slowed*"));
        assert_eq!(read("Doja Cat - Like That", "VinyllMusic"), pair("Doja Cat", "Like That"));
        // No dash: the channel's name is the artist, never the title.
        assert_eq!(read("Doja Cat", "VinyllMusic"), pair("VinyllMusic", "Doja Cat"));
    }

    #[tokio::test]
    async fn the_catalog_s_names_tell_a_search_and_never_a_link() {
        let run = |name: &str, kind: &str| json!({ "text": name, "navigationEndpoint": { "browseEndpoint": { "browseEndpointContextSupportedConfigs": { "browseEndpointContextMusicConfig": { "pageType": kind } } } } });
        let column = |runs: Value| json!({ "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": runs } } });
        let row = json!({ "musicResponsiveListItemRenderer": {
            "playlistItemData": { "videoId": "aaaaaaaaaaa" },
            "flexColumns": [column(json!([{ "text": "Lanterns" }])), column(json!([run("Zed Quill", "MUSIC_PAGE_TYPE_ARTIST"), run("Yellow", "MUSIC_PAGE_TYPE_ARTIST"), run("Quill Reuploads", "MUSIC_PAGE_TYPE_USER_CHANNEL")]))],
        } });
        let read = |raw: &str| {
            let (artist, title) = parse_video(raw, "Some Channel");
            let mut track = Track { artist, title, ..Default::default() };
            turn_round(&mut track, raw, "Some Channel", crate::ytmusic::catalog_artist);
            (track.artist, track.title)
        };
        let pair = |artist: &str, title: &str| (artist.to_string(), title.to_string());
        assert_eq!(read("lanterns - zed quill *slowed*"), pair("lanterns", "zed quill *slowed*"));
        assert_eq!(crate::ytmusic::parse_rows(&row).len(), 1);
        assert_eq!(read("lanterns - zed quill *slowed*"), pair("zed quill", "lanterns *slowed*"));
        // An uploader's channel is no artist.
        assert_eq!(read("lanterns - quill reuploads"), pair("lanterns", "quill reuploads"));
        // A band named "Yellow" seen while browsing: a pasted "Coldplay - Yellow" stays as written.
        let mut server = Server::new_async().await;
        server.mock("GET", "/oembed").match_query(Matcher::Any).with_body(r#"{"title":"Coldplay - Yellow","author_name":"Some Channel"}"#).expect(2).create_async().await;
        let oembed = format!("{}/oembed", server.url());
        let link = "https://youtu.be/aaaaaaaaaaa";
        // Handed the catalog's names, as a search is, it would turn.
        let searched = track_from_link(link, &oembed, crate::ytmusic::catalog_artist).await.unwrap();
        assert_eq!((searched.artist, searched.title), pair("Yellow", "Coldplay"));
        // A link is handed the library's artists, and nothing adds the catalog's to them.
        let pasted = track_from_link(link, &oembed, |key| key == "lanterns").await.unwrap();
        assert_eq!((pasted.artist, pasted.title), pair("Coldplay", "Yellow"));
    }

    #[test]
    fn finds_video_id_in_links() {
        for link in ["https://www.youtube.com/watch?v=jNQXAC9IVRw", "https://music.youtube.com/watch?list=RD&v=jNQXAC9IVRw&t=3", "https://youtu.be/jNQXAC9IVRw?si=x", "https://www.youtube.com/shorts/jNQXAC9IVRw", "https://www.youtube.com/embed/jNQXAC9IVRw"] {
            assert_eq!(video_id(link).as_deref(), Some("jNQXAC9IVRw"), "{link}");
        }
        assert_eq!(video_id("https://open.spotify.com/track/abc"), None);
    }

    #[tokio::test]
    async fn builds_track_from_link_via_oembed() {
        let mut s = Server::new_async().await;
        s.mock("GET", "/oembed")
            .match_query(Matcher::UrlEncoded("url".into(), "https://www.youtube.com/watch?v=5NV6Rdv1a3I".into()))
            .with_body(r#"{"title":"Daft Punk - Get Lucky (Official Audio)","author_name":"DaftPunkVEVO"}"#)
            .create_async()
            .await;
        let t = track_from_link("https://youtu.be/5NV6Rdv1a3I", &format!("{}/oembed", s.url()), |_| false).await.unwrap();
        assert_eq!((t.artist.as_str(), t.title.as_str(), t.ids[&Source::Youtube].as_str()), ("Daft Punk", "Get Lucky (Official Audio)", "5NV6Rdv1a3I"));
        assert_eq!(t.art.as_deref(), Some("https://i.ytimg.com/vi/5NV6Rdv1a3I/hqdefault.jpg"));
        assert!(track_from_link("https://example.com", &s.url(), |_| false).await.is_err());
    }

    #[test]
    fn a_playlists_link_is_told_from_a_songs() {
        for link in ["https://www.youtube.com/playlist?list=PLabc-1_2", " music.youtube.com/playlist?list=PLabc-1_2&si=x ", "https://m.youtube.com/playlist?app=desktop&list=PLabc-1_2#top", "https://www.youtube.com/watch?list=PLabc-1_2"] {
            assert_eq!(playlist_id(link).as_deref(), Some("PLabc-1_2"), "{link}");
        }
        for link in ["https://www.youtube.com/watch?v=5NV6Rdv1a3I&list=PLabc", "https://www.youtube.com/watch?list=PLabc&v=5NV6Rdv1a3I", "https://youtu.be/5NV6Rdv1a3I?list=PLabc", "https://evil.example/youtube.com/playlist?list=PLabc", "https://youtube.com.evil.example/playlist?list=PLabc", "https://www.youtube.com/playlist?list="] {
            assert_eq!(playlist_id(link), None, "{link}");
        }
    }

    #[tokio::test]
    async fn refused_or_gone_videos_are_errors() {
        let mut s = Server::new_async().await;
        // oEmbed: 401 = private or embedding off, 404 = removed.
        for (id, status) in [("aaaaaaaaaaa", 401), ("bbbbbbbbbbb", 404)] {
            s.mock("GET", "/oembed").match_query(Matcher::UrlEncoded("url".into(), format!("https://www.youtube.com/watch?v={id}"))).with_status(status).create_async().await;
        }
        let oembed = format!("{}/oembed", s.url());
        for id in ["aaaaaaaaaaa", "bbbbbbbbbbb"] {
            let e = track_from_link(&format!("https://youtu.be/{id}"), &oembed, |_| false).await.unwrap_err();
            assert!(format!("{e:#}").contains(if id.starts_with('a') { "401" } else { "404" }), "{e:#}");
        }
        // Embedding off: known before the embed fails; removed: left to the embed.
        assert!(!embeddable("aaaaaaaaaaa", &oembed).await.unwrap());
        assert!(embeddable("bbbbbbbbbbb", &oembed).await.unwrap());
    }
}
