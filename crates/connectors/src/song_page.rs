//! A song's share link from another service (TIDAL, Amazon Music, Bandcamp, Instagram's audio pages, Shazam…):
//! metadata only. The song's page is read once, like a messaging app reads it for a link preview (its structured data,
//! then its `og:` tags), and the shell finds the song on YouTube. Nothing plays from that service, no account, no key.
//! Last.fm and Musixmatch links name the song in their path: nothing is asked. Only the hosts in `SERVICES` are asked,
//! redirects included: a pasted text never makes the app reach another one.

use crate::linklist::{REQUEST_TIMEOUT, capped_text};
use anyhow::{Result, bail, ensure};
use music_core::model::Track;
use music_core::musicness::Musicness;
use regex::Regex;
use reqwest::StatusCode;
use serde_json::Value;
use std::sync::LazyLock;
use url::Url;

/// Which side of a dash the song's title is on in that service's page titles.
#[derive(Clone, Copy, PartialEq, Debug)]
enum Dash {
    /// "Artist - Title", the usual way (and YouTube's).
    ArtistFirst,
    /// "Title - Artist".
    TitleFirst,
}

struct Service {
    name: &'static str,
    /// Exact host names; a leading dot: every name under that domain (an artist's own, on Bandcamp).
    hosts: &'static [&'static str],
    /// The page's path holds one of these (lower case); empty: any path but the home page.
    paths: &'static [&'static str],
    dash: Dash,
}

/// Every service whose song links are read here. The interface keeps the same list (`shared/format.ts` `songPageLink`).
const SERVICES: &[Service] = &[
    Service { name: "TIDAL", hosts: &["tidal.com", "www.tidal.com", "listen.tidal.com"], paths: &["/track/"], dash: Dash::ArtistFirst },
    Service { name: "Amazon Music", hosts: &["music.amazon.com", "music.amazon.co.uk", "music.amazon.de", "music.amazon.fr", "music.amazon.it", "music.amazon.es", "music.amazon.ca", "music.amazon.co.jp", "music.amazon.com.au", "music.amazon.com.br", "music.amazon.com.mx", "music.amazon.in"], paths: &["/tracks/", "/albums/"], dash: Dash::ArtistFirst },
    Service { name: "Qobuz", hosts: &["open.qobuz.com", "play.qobuz.com", "www.qobuz.com"], paths: &[], dash: Dash::ArtistFirst },
    Service { name: "Bandcamp", hosts: &[".bandcamp.com"], paths: &["/track/"], dash: Dash::ArtistFirst },
    Service { name: "Audiomack", hosts: &["audiomack.com", "www.audiomack.com"], paths: &[], dash: Dash::ArtistFirst },
    Service { name: "Anghami", hosts: &["play.anghami.com", "open.anghami.com", "anghami.com", "www.anghami.com"], paths: &[], dash: Dash::ArtistFirst },
    Service { name: "Boomplay", hosts: &["boomplay.com", "www.boomplay.com"], paths: &["/songs/", "/share/"], dash: Dash::TitleFirst },
    Service { name: "Napster", hosts: &["napster.com", "www.napster.com", "play.napster.com", "web.napster.com"], paths: &[], dash: Dash::ArtistFirst },
    Service { name: "Pandora", hosts: &["pandora.com", "www.pandora.com", "pandora.app.link"], paths: &[], dash: Dash::ArtistFirst },
    Service { name: "JioSaavn", hosts: &["jiosaavn.com", "www.jiosaavn.com"], paths: &["/song/"], dash: Dash::TitleFirst },
    Service { name: "Gaana", hosts: &["gaana.com", "www.gaana.com"], paths: &["/song/"], dash: Dash::TitleFirst },
    Service { name: "Yandex Music", hosts: &["music.yandex.ru", "music.yandex.com", "music.yandex.by", "music.yandex.kz"], paths: &["/track/"], dash: Dash::TitleFirst },
    Service { name: "KKBOX", hosts: &["kkbox.com", "www.kkbox.com"], paths: &[], dash: Dash::TitleFirst },
    Service { name: "Audius", hosts: &["audius.co"], paths: &[], dash: Dash::ArtistFirst },
    Service { name: "Beatport", hosts: &["beatport.com", "www.beatport.com"], paths: &["/track/"], dash: Dash::ArtistFirst },
    Service { name: "Shazam", hosts: &["shazam.com", "www.shazam.com"], paths: &["/song/", "/track/", "/snippet/"], dash: Dash::TitleFirst },
    Service { name: "Genius", hosts: &["genius.com"], paths: &[], dash: Dash::ArtistFirst },
    Service { name: "Last.fm", hosts: &["last.fm", "www.last.fm"], paths: &["/music/"], dash: Dash::ArtistFirst },
    Service { name: "Musixmatch", hosts: &["musixmatch.com", "www.musixmatch.com"], paths: &["/lyrics/"], dash: Dash::ArtistFirst },
    Service { name: "MusicBrainz", hosts: &["musicbrainz.org"], paths: &["/recording/"], dash: Dash::ArtistFirst },
    Service { name: "Instagram", hosts: &["instagram.com", "www.instagram.com"], paths: &["/audio/"], dash: Dash::TitleFirst },
    Service { name: "TikTok", hosts: &["tiktok.com", "www.tiktok.com"], paths: &["/music/"], dash: Dash::TitleFirst },
    // Links that lead to every service at once (an artist's or a label's release page).
    Service { name: "Odesli", hosts: &["song.link", "odesli.co"], paths: &[], dash: Dash::ArtistFirst },
    Service { name: "Linkfire", hosts: &[".lnk.to"], paths: &[], dash: Dash::ArtistFirst },
    Service { name: "Feature.fm", hosts: &["ffm.to"], paths: &[], dash: Dash::ArtistFirst },
    Service { name: "DistroKid", hosts: &["distrokid.com"], paths: &["/hyperfollow/"], dash: Dash::ArtistFirst },
];

const NOT_A_SONG: &str = "This link doesn't lead to a song";
const NO_NAME: &str = "This page doesn't say which song it is: search its name instead";
const OWN_SOUND: &str = "This is someone's own sound, not a released song: nothing to find on YouTube";
const SIGN_IN: &str = "This site wants a sign-in to show this song: search its name instead";

fn host_of(service: &Service, host: &str) -> bool {
    service.hosts.iter().any(|h| match h.strip_prefix('.') {
        Some(domain) => host.strip_suffix(domain).is_some_and(|sub| sub.ends_with('.') && sub.len() > 1),
        None => host == *h,
    })
}

/// The service of a link on its own: https or http, no port, no user, a host from `SERVICES`, a path it reads.
fn service_of(url: &Url) -> Option<&'static Service> {
    if !matches!(url.scheme(), "http" | "https") || url.port().is_some() || !url.username().is_empty() || url.password().is_some() {
        return None;
    }
    let host = url.host_str()?.to_ascii_lowercase();
    let path = url.path().to_ascii_lowercase();
    // An Amazon album page is a song's only with the song picked in it.
    let album_only = path.starts_with("/albums/") && !url.query_pairs().any(|(k, _)| k == "trackAsin");
    SERVICES.iter().find(|s| host_of(s, &host) && path.len() > 1 && (s.paths.is_empty() || s.paths.iter().any(|p| path.contains(p))) && !(s.name == "Amazon Music" && album_only))
}

fn parse(text: &str) -> Option<Url> {
    let text = text.trim();
    if text.is_empty() || text.len() > 2048 || text.contains(char::is_whitespace) {
        return None;
    }
    Url::parse(text).ok().filter(|u| u.has_host()).or_else(|| Url::parse(&format!("https://{text}")).ok())
}

/// The service's name when the pasted text is one of its song links, the link alone.
pub fn service(text: &str) -> Option<&'static str> {
    parse(text).as_ref().and_then(service_of).map(|s| s.name)
}

/// What a page names: the song's title and artist, or one line to split.
#[derive(Debug, PartialEq)]
enum Named {
    /// Said apart by the page itself: sure.
    Apart { title: String, artist: String },
    /// One line ("Title by Artist", "Artist - Title"): read as best it can be, its other reading kept.
    Line(String),
}

/// The song a link names, best reading first. A second one when the page's line could be read both ways round: the
/// shell searches it only when the first finds nothing.
async fn read(text: &str) -> Result<Vec<Track>> {
    let url = parse(text).filter(|u| service_of(u).is_some()).ok_or_else(|| anyhow::anyhow!(NOT_A_SONG))?;
    let service = service_of(&url).ok_or_else(|| anyhow::anyhow!(NOT_A_SONG))?;
    // Last.fm and Musixmatch name the song in the link: nothing to ask.
    if let Some(named) = from_path(&url) {
        return Ok(readings(named, service.dash, None));
    }
    let (page, landed) = fetch(url).await?;
    let landed_on = service_of(&landed);
    if landed_on.is_none() {
        let path = landed.path().to_ascii_lowercase();
        ensure!(!["login", "signin", "sign-in", "challenge"].iter().any(|w| path.contains(w)), SIGN_IN);
        bail!(NOT_A_SONG);
    }
    let named = from_page(&page).ok_or_else(|| anyhow::anyhow!(NO_NAME))?;
    Ok(readings(named, landed_on.unwrap_or(service).dash, image(&page)))
}

/// One GET, redirects followed only to the services' own hosts (a short link → its song page). The page, and where it
/// ended.
async fn fetch(url: Url) -> Result<(String, Url)> {
    let stay = reqwest::redirect::Policy::custom(|attempt| {
        if attempt.previous().len() > 5 {
            attempt.error("This link redirected too many times")
        } else if service_of(attempt.url()).is_some() || is_sign_in(attempt.url()) {
            attempt.follow()
        } else {
            attempt.stop()
        }
    });
    let client = crate::builder().redirect(stay).timeout(REQUEST_TIMEOUT).build()?;
    let res = client.get(url).header("user-agent", crate::spotify_embed::UA).header("accept-language", "en").send().await?;
    ensure!(![StatusCode::NOT_FOUND, StatusCode::GONE].contains(&res.status()), "This song's page doesn't exist any more");
    ensure!(![StatusCode::UNAUTHORIZED, StatusCode::FORBIDDEN].contains(&res.status()), SIGN_IN);
    // A redirect left unfollowed: it led off the services.
    ensure!(!res.status().is_redirection(), NOT_A_SONG);
    let landed = res.url().clone();
    Ok((capped_text(res.error_for_status()?).await?, landed))
}

/// A service's sign-in page (Instagram sends a visitor there): followed, so the app can say so.
fn is_sign_in(url: &Url) -> bool {
    let host = url.host_str().unwrap_or_default().to_ascii_lowercase();
    let path = url.path().to_ascii_lowercase();
    url.scheme() == "https" && SERVICES.iter().any(|s| host_of(s, &host)) && ["login", "signin", "sign-in"].iter().any(|w| path.contains(w))
}

/// Last.fm `/music/<artist>/_/<title>`, Musixmatch `/lyrics/<artist>/<title>`.
fn from_path(url: &Url) -> Option<Named> {
    let host = url.host_str()?.to_ascii_lowercase();
    let segments: Vec<String> = url.path_segments()?.filter(|s| !s.is_empty()).map(|s| s.replace('+', " ")).map(|s| percent(&s)).collect();
    let (artist, title) = match (host.trim_start_matches("www."), segments.as_slice()) {
        ("last.fm", [music, artist, underscore, title, ..]) if music == "music" && underscore == "_" => (artist.clone(), title.clone()),
        // Musixmatch's slugs put dashes for spaces.
        ("musixmatch.com", [lyrics, artist, title, ..]) if lyrics == "lyrics" => (artist.replace('-', " "), title.replace('-', " ")),
        _ => return None,
    };
    (!artist.trim().is_empty() && !title.trim().is_empty()).then(|| Named::Apart { title: title.trim().into(), artist: artist.trim().into() })
}

fn percent(s: &str) -> String {
    url::form_urlencoded::parse(format!("x={s}").as_bytes()).next().map(|(_, v)| v.into_owned()).unwrap_or_else(|| s.to_string())
}

static LD_JSON: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?is)<script[^>]*type\s*=\s*["']application/ld\+json["'][^>]*>(.*?)</script>"#).unwrap());
static META: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?is)<meta\s[^>]*>"#).unwrap());
static ATTR: LazyLock<Regex> = LazyLock::new(|| Regex::new(r#"(?is)\b(property|name|content)\s*=\s*(?:"([^"]*)"|'([^']*)')"#).unwrap());
static TITLE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap());

/// The page's `<meta>` tag named `key` (property= or name=), decoded.
fn meta(page: &str, key: &str) -> Option<String> {
    META.find_iter(page).find_map(|tag| {
        let (mut named, mut content) = (false, None);
        for a in ATTR.captures_iter(tag.as_str()) {
            let value = a.get(2).or(a.get(3)).map_or("", |m| m.as_str());
            match a[1].to_ascii_lowercase().as_str() {
                "content" => content = Some(value.to_string()),
                _ => named |= value.eq_ignore_ascii_case(key),
            }
        }
        content.filter(|_| named).map(|c| crate::podcast::text(&c)).filter(|c| !c.is_empty())
    })
}

/// A `MusicRecording` in the page's structured data: its name and its artist.
fn recording(value: &Value) -> Option<(String, String)> {
    match value {
        Value::Array(items) => items.iter().find_map(recording),
        Value::Object(fields) => {
            let is_song = match fields.get("@type") {
                Some(Value::String(t)) => t == "MusicRecording",
                Some(Value::Array(types)) => types.iter().any(|t| t == "MusicRecording"),
                _ => false,
            };
            let named = |v: &Value| match v {
                Value::String(s) => Some(s.clone()),
                Value::Object(o) => o.get("name")?.as_str().map(String::from),
                Value::Array(a) => a.first().and_then(|first| first.get("name").and_then(Value::as_str).or(first.as_str())).map(String::from),
                _ => None,
            };
            let found = is_song.then(|| Some((fields.get("name").and_then(named)?, fields.get("byArtist").and_then(named)?))).flatten();
            found.or_else(|| fields.get("@graph").and_then(recording))
        }
        _ => None,
    }
}

fn from_page(page: &str) -> Option<Named> {
    let structured = LD_JSON.captures_iter(page).find_map(|c| recording(&serde_json::from_str(c[1].trim()).ok()?));
    if let Some((title, artist)) = structured.map(|(t, a)| (crate::podcast::text(&t), crate::podcast::text(&a))).filter(|(t, a)| !t.is_empty() && !a.is_empty()) {
        return Some(Named::Apart { title, artist });
    }
    let line = meta(page, "og:title").or_else(|| meta(page, "twitter:title")).or_else(|| TITLE.captures(page).map(|c| crate::podcast::text(&c[1])))?;
    if let Some(artist) = meta(page, "music:musician_description").or_else(|| meta(page, "twitter:audio:artist_name")) {
        return Some(Named::Apart { title: tidy(&line), artist });
    }
    let line = tidy(&line);
    (!line.is_empty()).then_some(Named::Line(line))
}

static SITE_TAIL: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)\s+(?:\||•|::)\s+.*$|\s+on\s+(?:TIDAL|Amazon Music|Qobuz|Audiomack|Anghami|Boomplay|Napster|Pandora|JioSaavn|Gaana|KKBOX|Audius|Beatport|Shazam|Apple Music|Spotify|Deezer)\b.*$|:\s+Song Lyrics.*$|\s+Lyrics$|\.\s+(?:Слушать|Listen)\b.*$").unwrap());
static LISTEN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(?:Listen to|Stream|Play)\s+").unwrap());
static BY: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(.+?),?\s+by\s+(.+)$").unwrap());
static DOT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(.+?)\s+·\s+(.+?)(?:\s+·\s+.*)?$").unwrap());
static DASH: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(.+?)\s+[-–—]\s+(.+)$").unwrap());
static OWN: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(?:original (?:audio|sound)|son original|audio original|sonido original|originalton|suono originale)\b").unwrap());

/// The site's name, "Listen to…" and "Lyrics" taken off a page's title.
fn tidy(line: &str) -> String {
    let mut line = line.trim().to_string();
    // "… Lyrics | Genius Lyrics": one tail, then the next.
    for _ in 0..3 {
        let shorter = SITE_TAIL.replace(&line, "").trim().to_string();
        if shorter == line {
            break;
        }
        line = shorter;
    }
    LISTEN.replace(&line, "").trim().to_string()
}

/// The page's picture, a cover the art proxy allows only.
fn image(page: &str) -> Option<String> {
    meta(page, "og:image").filter(|u| crate::art::allowed(u))
}

fn track(title: &str, artist: &str, art: Option<String>) -> Track {
    Track { title: title.trim().into(), artist: artist.trim().into(), art, musicness: Some(Musicness::Music), ..Default::default() }
}

/// The page's naming as songs to search, best first; someone's own sound is said plainly.
fn readings(named: Named, dash: Dash, art: Option<String>) -> Vec<Track> {
    match named {
        Named::Apart { title, artist } => vec![track(&title, &artist, art)],
        Named::Line(line) => {
            let (first, second) = if let Some(c) = BY.captures(&line) {
                ((c[1].to_string(), c[2].to_string()), None)
            } else if let Some(c) = DOT.captures(&line) {
                ((c[1].to_string(), c[2].to_string()), None)
            } else if let Some(c) = DASH.captures(&line) {
                let (left, right) = (c[1].to_string(), c[2].to_string());
                // Which side is the title: the service's habit first, the other way round second.
                match dash {
                    Dash::TitleFirst => ((left.clone(), right.clone()), Some((right, left))),
                    Dash::ArtistFirst => ((right.clone(), left.clone()), Some((left, right))),
                }
            } else {
                // A title alone: searched as it is.
                ((line.clone(), String::new()), None)
            };
            let mut out = vec![track(&first.0, &first.1, art.clone())];
            out.extend(second.map(|(title, artist)| track(&title, &artist, art)));
            out
        }
    }
}

/// Someone's own sound (Instagram's "Original audio", TikTok's "original sound"): no released song behind it.
fn own_sound(tracks: &[Track]) -> bool {
    tracks.first().is_some_and(|t| OWN.is_match(&t.title) || OWN.is_match(&t.artist))
}

/// `read`'s answer checked: someone's own sound is refused in plain words.
pub async fn songs(text: &str) -> Result<Vec<Track>> {
    let found = read(text).await?;
    ensure!(!own_sound(&found), OWN_SOUND);
    Ok(found)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn knows_each_services_song_links_and_nothing_else() {
        for (link, want) in [
            ("https://tidal.com/browse/track/77646169", "TIDAL"),
            ("https://tidal.com/track/77646169/u", "TIDAL"),
            ("https://listen.tidal.com/track/77646169", "TIDAL"),
            ("https://music.amazon.fr/tracks/B07QJ9T1NY", "Amazon Music"),
            ("https://music.amazon.com/albums/B07QK3H7L5?trackAsin=B07QJ9T1NY", "Amazon Music"),
            ("https://www.instagram.com/reels/audio/1936886923644991", "Instagram"),
            ("https://open.qobuz.com/track/12345", "Qobuz"),
            ("https://forss.bandcamp.com/track/flickermood", "Bandcamp"),
            ("https://audiomack.com/artist/song/title", "Audiomack"),
            ("https://www.boomplay.com/songs/12345", "Boomplay"),
            ("https://www.shazam.com/song/1440857786/better-together", "Shazam"),
            ("https://genius.com/Daft-punk-harder-better-faster-stronger-lyrics", "Genius"),
            ("https://www.last.fm/music/Daft+Punk/_/One+More+Time", "Last.fm"),
            ("https://www.instagram.com/reels/audio/1936886923644991/", "Instagram"),
            ("https://www.tiktok.com/music/original-sound-7123", "TikTok"),
            ("https://song.link/s/abc", "Odesli"),
            ("https://daftpunk.lnk.to/RAM", "Linkfire"),
            ("  music.yandex.ru/album/1/track/2  ", "Yandex Music"),
        ] {
            assert_eq!(service(link), Some(want), "{link}");
        }
        for not in [
            "",
            "daft punk",
            "https://tidal.com/",
            "https://tidal.com/browse/artist/1",
            "https://bandcamp.com/track/x",
            "https://evil.example/tidal.com/track/1",
            "https://tidal.com.evil.example/track/1",
            "https://evilbandcamp.com/track/x",
            "https://tidal.com@evil.example/track/1",
            "https://tidal.com:8443/track/1",
            "ftp://tidal.com/track/1",
            "https://www.instagram.com/reel/Cx1/",
            "https://music.amazon.com/albums/B07QK3H7L5",
            "https://music.yandex.ru/album/1",
            "https://www.tiktok.com/@someone/video/1",
            "https://tidal.com/track/1 and more",
            "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
        ] {
            assert_eq!(service(not), None, "{not}");
        }
    }

    #[test]
    fn reads_the_song_from_structured_data_first() {
        // Bandcamp's way (cut down): a MusicRecording with its artist.
        let page = r#"<head><meta property="og:title" content="Flickermood, by Forss"><script type="application/ld+json">{"@type":"MusicRecording","name":"Flickermood","byArtist":{"@type":"MusicGroup","name":"Forss"}}</script></head>"#;
        assert_eq!(from_page(page), Some(Named::Apart { title: "Flickermood".into(), artist: "Forss".into() }));
        let graph = r#"<script type='application/ld+json'>{"@graph":[{"@type":"WebPage"},{"@type":["MusicRecording"],"name":"Hey &amp; Ho","byArtist":[{"name":"A"}]}]}</script>"#;
        assert_eq!(from_page(graph), Some(Named::Apart { title: "Hey & Ho".into(), artist: "A".into() }));
        let musician = r#"<meta content="One More Time" property="og:title"/><meta name="music:musician_description" content="Daft Punk">"#;
        assert_eq!(from_page(musician), Some(Named::Apart { title: "One More Time".into(), artist: "Daft Punk".into() }));
        assert_eq!(from_page("<html><body>nothing</body></html>"), None);
    }

    #[test]
    fn reads_a_page_title_each_way_services_write_it() {
        let first = |line: &str, dash| {
            let t = readings(Named::Line(tidy(line)), dash, None);
            (t[0].title.clone(), t[0].artist.clone(), t.len())
        };
        let s = |a: &str, b: &str, n| (a.to_string(), b.to_string(), n);
        assert_eq!(first("One More Time by Daft Punk on TIDAL", Dash::ArtistFirst), s("One More Time", "Daft Punk", 1));
        assert_eq!(first("Listen to One More Time by Daft Punk | Pandora", Dash::ArtistFirst), s("One More Time", "Daft Punk", 1));
        assert_eq!(first("Flickermood, by Forss", Dash::ArtistFirst), s("Flickermood", "Forss", 1));
        assert_eq!(first("Better Together · Jack Johnson | Instagram", Dash::TitleFirst), s("Better Together", "Jack Johnson", 1));
        assert_eq!(first("Daft Punk – Harder, Better, Faster, Stronger Lyrics | Genius Lyrics", Dash::ArtistFirst), s("Harder, Better, Faster, Stronger", "Daft Punk", 2));
        assert_eq!(first("Better Together - Jack Johnson: Song Lyrics, Music Videos & Concerts", Dash::TitleFirst), s("Better Together", "Jack Johnson", 2));
        assert_eq!(first("Kalinka — Red Army Choir. Слушать онлайн на Яндекс Музыке", Dash::TitleFirst), s("Kalinka", "Red Army Choir", 2));
        assert_eq!(first("Just a title", Dash::ArtistFirst), s("Just a title", "", 1));
        // The other reading, second.
        let both = readings(Named::Line("Daft Punk - One More Time".into()), Dash::ArtistFirst, None);
        assert_eq!((both[1].title.as_str(), both[1].artist.as_str()), ("Daft Punk", "One More Time"));
    }

    #[test]
    fn names_a_song_from_its_link_alone_where_the_path_says_it() {
        let named = |link: &str| from_path(&parse(link).unwrap());
        assert_eq!(named("https://www.last.fm/music/Daft+Punk/_/One+More+Time"), Some(Named::Apart { title: "One More Time".into(), artist: "Daft Punk".into() }));
        assert_eq!(named("https://www.last.fm/music/Sigur+R%C3%B3s/_/Hopp%C3%ADpolla"), Some(Named::Apart { title: "Hoppípolla".into(), artist: "Sigur Rós".into() }));
        assert_eq!(named("https://www.musixmatch.com/lyrics/Daft-Punk/One-More-Time"), Some(Named::Apart { title: "One More Time".into(), artist: "Daft Punk".into() }));
        assert_eq!(named("https://www.last.fm/music/Daft+Punk"), None);
        assert_eq!(named("https://tidal.com/track/1"), None);
    }

    #[test]
    fn someones_own_sound_is_no_song() {
        for line in ["Original audio · someone", "original sound - someone", "Son original · quelqu'un"] {
            assert!(own_sound(&readings(Named::Line(line.into()), Dash::TitleFirst, None)), "{line}");
        }
        assert!(!own_sound(&readings(Named::Line("Originality · Someone".into()), Dash::TitleFirst, None)));
    }

    #[test]
    fn a_cover_only_from_hosts_the_art_proxy_allows() {
        assert_eq!(image(r#"<meta property="og:image" content="https://evil.example/x.jpg">"#), None);
    }

    #[tokio::test]
    async fn a_redirect_off_the_services_is_not_followed() {
        let mut s = mockito::Server::new_async().await;
        s.mock("GET", "/away").with_status(302).with_header("location", "https://evil.example/x").create_async().await;
        s.mock("GET", "/gone").with_status(404).create_async().await;
        s.mock("GET", "/wall").with_status(403).create_async().await;
        s.mock("GET", "/page").with_body(r#"<meta property="og:title" content="One More Time by Daft Punk | Audiomack">"#).create_async().await;
        let get = |p: &str| fetch(Url::parse(&format!("{}{p}", s.url())).unwrap());
        assert_eq!(get("/away").await.unwrap_err().to_string(), NOT_A_SONG);
        assert_eq!(get("/gone").await.unwrap_err().to_string(), "This song's page doesn't exist any more");
        assert_eq!(get("/wall").await.unwrap_err().to_string(), SIGN_IN);
        let (page, _) = get("/page").await.unwrap();
        let named = readings(from_page(&page).unwrap(), Dash::ArtistFirst, None);
        assert_eq!((named[0].title.as_str(), named[0].artist.as_str()), ("One More Time", "Daft Punk"));
    }

    #[test]
    fn redirects_stay_on_the_services_and_sign_in_pages_are_told() {
        assert!(is_sign_in(&Url::parse("https://www.instagram.com/accounts/login/?next=/reels/audio/1/").unwrap()));
        assert!(!is_sign_in(&Url::parse("https://evil.example/login").unwrap()));
        assert!(!is_sign_in(&Url::parse("https://www.instagram.com/reels/audio/1/").unwrap()));
    }
}
