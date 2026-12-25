//! YouTube Music through its own web API ("InnerTube", what music.youtube.com calls), with the user's web session
//! (Google sign-in in the app window, like Pear Desktop / ytmusicapi). No keys, no Data API quota.
//! Unofficial: response shapes change, so parsing walks the JSON for known renderers instead of fixed paths.

use crate::linklist::LinkList;
use anyhow::{Context, Result, anyhow, bail, ensure};
use async_trait::async_trait;
use music_core::lyrics::Line;
use music_core::library::is_made_up_mix;
use music_core::matching::{is_count, primary_artist, same_song_upload};
use music_core::model::{Connector, PlaylistRead, PlaylistRef, PlaylistsRead, Source, Track};
use music_core::musicness::{Clues, VideoType, classify};
use music_core::searchpace::PERSON_PACE;
use regex::Regex;
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha1::{Digest, Sha1};
use std::collections::{BTreeMap, HashSet, VecDeque};
use std::sync::{LazyLock, Mutex};
use std::time::{SystemTime, UNIX_EPOCH};

mod explore;
mod follow;
mod history;
mod home;
mod library;
mod page;
mod playlist_edit;
mod related;
mod search;
pub use explore::{Charts, Explore, MoodGroup, MorePage, valid_country};
pub use follow::TOO_MANY_FOLLOWED;
pub use history::HistoryDay;
pub use home::{Artist, ArtistLink, Home, HomeItem, ListRef, Mood, More, Shelf, quietly, valid_channel, valid_id, valid_mood, valid_token};
pub use library::{LibraryPage, LibraryPart};
pub use page::ListPage;
pub use playlist_edit::{Created, PlaylistChange, PlaylistDetails, Privacy, details_of_owner};
pub use search::{Corrected, SearchScope, SearchSection, YtmSearch};

pub const API: &str = "https://music.youtube.com/youtubei/v1";
/// Start of the error when Google refuses the session as signed out (401): its cookies went stale (src-tauri ytm.rs).
pub const SIGNED_OUT: &str = "YouTube Music signed you out";
/// Start of the error when it takes no like at all: about the account, never a try for the videos sent.
pub const NO_LIKES: &str = "YouTube Music takes no likes right now";
const ORIGIN: &str = "https://music.youtube.com";
const UA: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/141.0.0.0 Safari/537.36";
/// YouTube Music's Android app as client: the only one given timed lyrics (ytmusicapi `as_mobile`, checked 2026-10-24).
const MOBILE: (&str, &str, &str) = ("ANDROID_MUSIC", "7.21.50", "21");
/// Search filter "Songs" (protobuf params the site sends).
const SONGS: &str = "EgWKAQIIAWoMEA4QChADEAQQCRAF";
/// Filter "Videos": same message, field II → IQ.
const VIDEOS: &str = "EgWKAQIQAWoMEA4QChADEAQQCRAF";
/// Search filter: artists.
const ARTISTS: &str = "EgWKAQIgAWoMEA4QChADEAQQCRAF";
const MAX_PAGES: usize = 60;

static DURATION: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"^(?:(\d+):)?(\d{1,2}):(\d{2})$").unwrap());
static THUMB_SIZE: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"=w\d+-h\d+").unwrap());
static AUTHUSER: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"authuser=(\d+)").unwrap());

/// One identity in the session: a Google account (authuser) or one of its brand channels (page id).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmAccount")]
pub struct Account {
    pub name: String,
    pub handle: Option<String>,
    /// Google account the identity belongs to.
    pub email: Option<String>,
    pub authuser: u32,
    pub page_id: Option<String>,
    /// Profile picture (still or animated).
    #[serde(default)]
    #[ts(optional = nullable)]
    pub photo: Option<String>,
}

impl Account {
    /// Stable key for settings ("1" or "1:pageid").
    pub fn key(&self) -> String {
        match &self.page_id {
            Some(p) => format!("{}:{p}", self.authuser),
            None => self.authuser.to_string(),
        }
    }
}

pub struct YouTubeMusic {
    api: String,
    cookie: String,
    /// None: signed out (public pages only).
    sapisid: Option<String>,
    authuser: u32,
    page_id: Option<String>,
    /// Set for extra accounts: their Liked Music gets its own id and name.
    account: Option<Account>,
    http: reqwest::Client,
    refusals: crate::google::Refusals,
}

pub(crate) fn cookie_value<'a>(cookie: &'a str, name: &str) -> Option<&'a str> {
    cookie.split("; ").find_map(|kv| kv.strip_prefix(name)?.strip_prefix('='))
}

fn client_version() -> String {
    site_version(1)
}

/// "<major>.YYYYMMDD.01.00" like the sites (YouTube Music 1, YouTube 2); today's date keeps it plausible.
pub(crate) fn site_version(major: u32) -> String {
    let days = SystemTime::now().duration_since(UNIX_EPOCH).map_or(0, |d| d.as_secs() / 86_400) as i64;
    // Civil date from days since epoch (Howard Hinnant).
    let z = days + 719_468;
    let era = z.div_euclid(146_097);
    let doe = z - era * 146_097;
    let yoe = (doe - doe / 1460 + doe / 36_524 - doe / 146_096) / 365;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = if mp < 10 { mp + 3 } else { mp - 9 };
    let y = yoe + era * 400 + i64::from(m <= 2);
    format!("{major}.{y:04}{m:02}{d:02}.01.00")
}

/// `SAPISIDHASH <ts>_<sha1("<ts> <SAPISID> <origin>")>`: proof of the session, as the site computes it.
pub fn sapisid_hash(sapisid: &str, ts: u64) -> String {
    sapisid_hash_for(sapisid, ts, ORIGIN)
}

/// Same for another Google origin (www.youtube.com).
pub(crate) fn sapisid_hash_for(sapisid: &str, ts: u64, origin: &str) -> String {
    let digest = Sha1::digest(format!("{ts} {sapisid} {origin}").as_bytes());
    format!("SAPISIDHASH {ts}_{}", digest.iter().map(|b| format!("{b:02x}")).collect::<String>())
}

pub(crate) fn text(v: &Value) -> Option<String> {
    v.get("simpleText").and_then(Value::as_str).map(String::from).or_else(|| {
        let runs = v.get("runs")?.as_array()?;
        Some(runs.iter().filter_map(|r| r.get("text")?.as_str()).collect())
    })
}

/// Every object under `key`, depth-first, whatever the layout.
fn find<'a>(v: &'a Value, key: &str, out: &mut Vec<&'a Value>) {
    match v {
        Value::Object(m) => {
            for (k, child) in m {
                if k == key {
                    out.push(child);
                }
                find(child, key, out);
            }
        }
        Value::Array(a) => a.iter().for_each(|c| find(c, key, out)),
        _ => {}
    }
}

/// YouTube Music's E badge somewhere in a row or card (`musicInlineBadgeRenderer`'s icon).
pub(crate) fn explicit_badge(v: &Value) -> bool {
    all(v, "iconType").iter().any(|i| i.as_str() == Some("MUSIC_EXPLICIT_BADGE"))
}

pub(crate) fn all<'a>(v: &'a Value, key: &str) -> Vec<&'a Value> {
    let mut out = Vec::new();
    find(v, key, &mut out);
    out
}

/// Lyrics page → (text, source).
fn lyrics_of(page: &Value) -> Option<(String, String)> {
    let shelf = all(page, "musicDescriptionShelfRenderer").into_iter().next()?;
    let body = text(shelf.get("description")?)?;
    let source = shelf.get("footer").and_then(text).unwrap_or_default();
    (!body.trim().is_empty()).then_some((body, source))
}

/// Lyrics YouTube Music has for a video.
#[derive(Debug, PartialEq)]
pub enum YtLyrics {
    /// Start and end of each line, and the source line ("Source: LyricFind"…).
    Timed(Vec<Line>, String),
    /// Text only, and its source line.
    Plain(String, String),
}

/// Android client's lyrics page → timed lines (`timedLyricsData`: `lyricLine` + `cueRange` in ms, as strings).
fn timed_lyrics_of(page: &Value) -> Option<(Vec<Line>, String)> {
    let data = all(page, "timedLyricsData").into_iter().find_map(Value::as_array)?;
    let ms = |c: &Value, k: &str| c.get(k).and_then(|v| v.as_str().and_then(|s| s.parse().ok()).or_else(|| v.as_u64()?.try_into().ok()));
    let mut lines = Vec::new();
    for d in data {
        let cue = d.get("cueRange")?;
        let text = d.get("lyricLine").and_then(Value::as_str).unwrap_or("").trim();
        // ♪ alone = nothing sung: shown as a break.
        let text = if text.chars().all(|c| c == '♪' || c.is_whitespace()) { "" } else { text };
        lines.push(Line { ms: ms(cue, "startTimeMilliseconds")?, text: text.to_string(), end_ms: ms(cue, "endTimeMilliseconds") });
    }
    lines.sort_by_key(|l| l.ms);
    let source = all(page, "sourceMessage").into_iter().find_map(|v| v.as_str().map(String::from).or_else(|| text(v))).unwrap_or_default();
    lines.iter().any(|l| !l.text.is_empty()).then_some((lines, source))
}

/// Result of adding videos to a playlist.
#[derive(Debug, Default, PartialEq)]
pub struct Added {
    pub added: Vec<String>,
    /// Already in the playlist: YouTube refuses duplicates.
    pub already: Vec<String>,
    /// Why some videos were refused, when others went in.
    pub refused: Option<String>,
}

/// What became of likes, sent one by one.
#[derive(Debug, Default)]
pub struct Liked {
    pub taken: Vec<String>,
    /// Videos YouTube Music can't like (deleted, blocked…), each with its answer: the others were sent all the same.
    pub refused: Vec<(String, String)>,
    /// Why the rest wasn't sent: Google's refusal, the network, or no like taken at all.
    pub stopped: Option<anyhow::Error>,
}

/// Refused this many times in a row: maybe not about the videos any more.
const LIKES_REFUSED_IN_A_ROW: usize = 5;

enum Edit {
    Done,
    Duplicate,
    Refused(String),
}

/// Duplicate refusal: STATUS_FAILED + "add anyway?" dialog whose button re-sends with DEDUPE_OPTION_SKIP.
fn is_duplicate(v: &Value) -> bool {
    !all(v, "dedupeOption").is_empty() || all(v, "dialogMessages").iter().filter_map(|m| m.as_array()).flatten().filter_map(text).any(|t| t.to_lowercase().contains("already"))
}

/// Message YouTube shows with a refusal (dialog or toast).
fn refusal(v: &Value) -> Option<String> {
    let dialog = all(v, "dialogMessages").into_iter().filter_map(Value::as_array).flatten().filter_map(text);
    let toast = ["responseText", "successResponseText"].into_iter().flat_map(|k| all(v, k)).filter_map(text);
    dialog.chain(toast).map(|t| t.trim().to_string()).find(|t| !t.is_empty()).map(|t| format!("YouTube Music: {t}"))
}

/// `create_playlist` without a clear answer: a second one could make two.
pub const MAYBE_MADE: &str = "YouTube Music gave no clear answer: the playlist may have been made";

/// The request went out and what came of it isn't known: a 5xx, an answer cut or never come. Offline, nothing went out.
fn lost_answer(e: &anyhow::Error) -> bool {
    e.downcast_ref::<reqwest::Error>().map_or_else(|| e.to_string().contains("→ 5"), |e| !e.is_connect())
}

/// A change's answer: HTTP 200 can still carry a refusal, in its `status`. `failed`: said when YouTube gives no words.
fn accepted(answer: &Value, failed: &str) -> Result<()> {
    match answer.get("status").and_then(Value::as_str) {
        None | Some("STATUS_SUCCEEDED") => Ok(()),
        Some(status) => bail!(refusal(answer).unwrap_or_else(|| format!("{failed} ({status})"))),
    }
}

fn page_type(run: &Value) -> &str {
    run.pointer("/navigationEndpoint/browseEndpoint/browseEndpointContextSupportedConfigs/browseEndpointContextMusicConfig/pageType").and_then(Value::as_str).unwrap_or("")
}

pub(crate) fn parse_duration(s: &str) -> Option<u32> {
    let c = DURATION.captures(s.trim())?;
    let n = |i| c.get(i).map_or(0, |m| m.as_str().parse::<u32>().unwrap_or(0));
    Some(((n(1) * 60 + n(2)) * 60 + n(3)) * 1000)
}

/// Artists YouTube Music's catalog has named since the app started, as `primary_artist` keys them: in a video search
/// they tell a title written backwards (`youtube::turn_round`), with no request of their own.
static CATALOG_ARTISTS: LazyLock<Mutex<HashSet<String>>> = LazyLock::new(Default::default);
// shortcut: no name noted past this many (a very long run of browsing); drop the oldest if that ever shows.
const MAX_CATALOG_ARTISTS: usize = 20_000;

/// Notes the catalog's artists among a byline's runs (an uploader's channel is none).
fn note_artists<'a>(runs: impl IntoIterator<Item = &'a Value>) {
    let names = runs.into_iter().filter(|run| page_type(run) == "MUSIC_PAGE_TYPE_ARTIST").filter_map(|run| run.get("text")?.as_str());
    let mut noted = CATALOG_ARTISTS.lock().unwrap();
    let room = MAX_CATALOG_ARTISTS.saturating_sub(noted.len());
    noted.extend(names.map(primary_artist).take(room));
}

/// Has the catalog named this artist (a `primary_artist` key)?
pub fn catalog_artist(key: &str) -> bool {
    CATALOG_ARTISTS.lock().unwrap().contains(key)
}

/// One list row (song in search, playlist, library) → track. None for rows without a playable video.
fn row_track(row: &Value) -> Option<Track> {
    row_track_with(row, None)
}

/// Same; `fallback` = artist when the row names none (album pages: in the header).
fn row_track_with(row: &Value, fallback: Option<&str>) -> Option<Track> {
    let video_id = row
        .pointer("/playlistItemData/videoId")
        .or_else(|| all(row, "watchEndpoint").into_iter().find_map(|w| w.get("videoId")))
        .and_then(Value::as_str)?
        .to_string();
    let cols: Vec<&Value> = row.get("flexColumns")?.as_array()?.iter().filter_map(|c| c.pointer("/musicResponsiveListItemFlexColumnRenderer/text")).collect();
    let title = text(cols.first()?)?;
    let runs: Vec<&Value> = cols.iter().skip(1).filter_map(|c| c.get("runs")?.as_array()).flatten().collect();
    note_artists(runs.iter().copied());
    let artists: Vec<String> = runs.iter().filter(|r| page_type(r) == "MUSIC_PAGE_TYPE_ARTIST" || page_type(r) == "MUSIC_PAGE_TYPE_USER_CHANNEL").filter_map(|r| r.get("text")?.as_str().map(String::from)).collect();
    let album = runs.iter().find(|r| page_type(r) == "MUSIC_PAGE_TYPE_ALBUM").and_then(|r| r.get("text")?.as_str().map(String::from));
    let fixed = row.get("fixedColumns").map(|f| all(f, "text").into_iter().filter_map(text).collect::<Vec<_>>()).unwrap_or_default();
    let duration_ms = runs.iter().filter_map(|r| r.get("text")?.as_str()).chain(fixed.iter().map(String::as_str)).find_map(parse_duration);
    // No linked artist (plain videos): first plain run that isn't a type label, separator or count.
    let artist = if artists.is_empty() {
        let plain = || runs.iter().filter_map(|r| r.get("text")?.as_str());
        // Only a count to go by: kept with no artist, as a dropped row would leave a synced playlist.
        let nameless = || plain().any(is_count).then_some("");
        plain().find(|t| !matches!(*t, "Song" | "Video" | "Episode" | " • " | " & " | ", ") && !is_count(t) && parse_duration(t).is_none()).or(fallback.filter(|f| !f.is_empty())).or_else(nameless)?.to_string()
    } else {
        artists.join(", ")
    };
    let art = row.pointer("/thumbnail/musicThumbnailRenderer/thumbnail/thumbnails").and_then(Value::as_array).and_then(|t| t.last()?.get("url")?.as_str()).map(big_thumb);
    // YouTube Music says what the video is (song, official video, anyone's upload, podcast): the classifier decides.
    let video_type = all(row, "musicVideoType").into_iter().find_map(|v| VideoType::from_innertube(v.as_str()?));
    let musicness = Some(classify(&Clues { title: &title, channel: &artist, duration_ms, artist_badge: false, video_type, live: false }));
    Some(Track { title, artist, album, duration_ms, isrc: None, ids: BTreeMap::from([(Source::Youtube, video_id)]), art, musicness, explicit: explicit_badge(row) })
}

/// googleusercontent thumbs are sized in the URL ("=w60-h60-l90-rj"): ask for 544 px.
fn big_thumb(url: &str) -> String {
    THUMB_SIZE.replace(url, "=w544-h544").into_owned()
}

/// (video id, playlist item id) of each playlist row: one item id per occurrence, needed to remove it.
fn item_ids(v: &Value) -> Vec<(String, String)> {
    all(v, "musicResponsiveListItemRenderer")
        .into_iter()
        .filter_map(|row| {
            let data = row.get("playlistItemData")?;
            Some((data.get("videoId")?.as_str()?.to_string(), data.get("playlistSetVideoId")?.as_str()?.to_string()))
        })
        .collect()
}

fn rows(v: &Value) -> Vec<Track> {
    all(v, "musicResponsiveListItemRenderer").into_iter().filter_map(row_track).collect()
}

/// "1,204 songs", "12 tracks" → how many.
fn song_count(said: &str) -> Option<usize> {
    let (count, unit) = said.trim().split_once(' ')?;
    matches!(unit, "song" | "songs" | "track" | "tracks" | "video" | "videos").then(|| count.replace(',', "").parse().ok())?
}

/// Playlist pages also carry a "Suggestions" shelf: keep the playlist shelf (rows + its continuation) only.
fn playlist_shelf(page: &Value) -> &Value {
    all(page, "musicPlaylistShelfRenderer").into_iter().next().unwrap_or(page)
}

#[cfg(test)]
pub(crate) fn parse_rows(page: &Value) -> Vec<Track> {
    rows(page)
}

#[cfg(test)]
fn playlist_rows(page: &Value) -> (Vec<Track>, Option<String>) {
    let shelf = playlist_shelf(page);
    (rows(shelf), continuation(shelf))
}

fn continuation(v: &Value) -> Option<String> {
    all(v, "continuationCommand").into_iter().chain(all(v, "nextContinuationData")).find_map(|c| c.get("token").or_else(|| c.get("continuation"))?.as_str().map(String::from))
}

/// Identities from the account switcher response.
fn parse_accounts(v: &Value) -> Vec<Account> {
    let mut out = Vec::new();
    for section in all(v, "accountSectionListRenderer") {
        let email = all(section, "accountItemSectionHeaderRenderer").first().and_then(|h| text(h.get("title")?));
        for item in all(section, "accountItem") {
            let tokens = all(item, "supportedTokens").into_iter().filter_map(Value::as_array).flatten().collect::<Vec<_>>();
            let authuser = tokens.iter().filter_map(|t| t.pointer("/accountSigninToken/signinUrl")?.as_str()).find_map(|u| AUTHUSER.captures(u)?[1].parse().ok()).unwrap_or(0);
            let page_id = tokens.iter().find_map(|t| t.pointer("/pageIdToken/pageId")?.as_str().map(String::from));
            let Some(name) = item.get("accountName").and_then(text) else { continue };
            let photo = item.pointer("/accountPhoto/thumbnails").and_then(Value::as_array).and_then(|t| t.last()?.get("url")?.as_str()).map(String::from);
            out.push(Account { name, handle: item.get("channelHandle").and_then(text), email: email.clone(), authuser, page_id, photo });
        }
    }
    out
}

impl YouTubeMusic {
    /// `cookie` = Cookie header of music.youtube.com from the sign-in window.
    pub fn new(cookie: &str) -> Result<Self> {
        Self::with_api(API, cookie)
    }

    pub fn with_api(api: &str, cookie: &str) -> Result<Self> {
        let sapisid = cookie_value(cookie, "SAPISID").or_else(|| cookie_value(cookie, "__Secure-3PAPISID")).context("Not signed in to YouTube Music")?.to_string();
        Ok(Self { api: api.into(), cookie: cookie.into(), sapisid: Some(sapisid), authuser: 0, page_id: None, account: None, http: crate::http(), refusals: crate::google::refusals(api) })
    }

    /// Signed out: public pages (artists, albums, playlists) without account headers.
    pub fn anonymous() -> Self {
        Self::anonymous_with_api(API)
    }

    pub fn anonymous_with_api(api: &str) -> Self {
        Self { api: api.into(), cookie: String::new(), sapisid: None, authuser: 0, page_id: None, account: None, http: crate::http(), refusals: crate::google::refusals(api) }
    }

    /// Same session, acting as `account`.
    pub fn as_account(mut self, account: &Account) -> Self {
        self.authuser = account.authuser;
        self.page_id = account.page_id.clone();
        self.account = (account.key() != "0").then(|| account.clone());
        self
    }

    async fn call(&self, endpoint: &str, body: Value) -> Result<Value> {
        self.call_as(endpoint, body, None).await
    }

    /// `client`: (name, version, header id) instead of the web player's, e.g. MOBILE.
    async fn call_as(&self, endpoint: &str, mut body: Value, client: Option<(&str, &str, &str)>) -> Result<Value> {
        let web = client_version();
        let (name, version, id) = client.unwrap_or(("WEB_REMIX", &web, "67"));
        let version = version.to_string();
        body["context"] = json!({ "client": { "clientName": name, "clientVersion": version, "hl": "en" }, "user": {} });
        let ts = SystemTime::now().duration_since(UNIX_EPOCH)?.as_secs();
        let mut req = self
            .http
            .post(format!("{}/{endpoint}?prettyPrint=false", self.api))
            .header("x-origin", ORIGIN)
            .header("origin", ORIGIN)
            .header("user-agent", UA)
            .header("x-youtube-client-name", id)
            .header("x-youtube-client-version", &version)
            .json(&body);
        if let Some(sapisid) = &self.sapisid {
            req = req.header("cookie", &self.cookie).header("authorization", sapisid_hash(sapisid, ts)).header("x-goog-authuser", self.authuser.to_string());
        }
        if let Some(p) = &self.page_id {
            req = req.header("x-goog-pageid", p);
        }
        let what = format!("YouTube Music {endpoint}");
        // A creation that failed may have made it all the same: never sent twice.
        let answer = if endpoint == "playlist/create" { crate::google::ask_once(&self.refusals, &what, req).await } else { crate::google::ask(&self.refusals, &what, req).await };
        match answer {
            Err(e) if e.to_string().contains("→ 401") => bail!("{SIGNED_OUT} ({endpoint} → 401 Unauthorized): sign in again in Settings › Accounts"),
            answer => Ok(answer?.json().await?),
        }
    }

    /// Google accounts and channels signed in to this session.
    pub async fn accounts(&self) -> Result<Vec<Account>> {
        Ok(parse_accounts(&self.call("account/accounts_list", json!({})).await?))
    }

    /// Uploads (other channels' copies of a song included).
    pub async fn search_videos(&self, query: &str) -> Result<Vec<Track>> {
        self.search_rows(query, VIDEOS).await
    }

    pub async fn search_songs(&self, query: &str) -> Result<Vec<Track>> {
        self.search_rows(query, SONGS).await
    }

    /// A search with this session; refused as signed out (cookies gone stale, 401), the same search as a visitor: the public
    /// catalog needs no account, and a dead session must not take it away (2026-11-13). Any other refusal (a 429, a "Sorry"
    /// page) is Google's answer for this address and is not asked again another way.
    async fn search(&self, body: Value) -> Result<Value> {
        match self.call("search", body.clone()).await {
            Err(e) if self.sapisid.is_some() && e.to_string().starts_with(SIGNED_OUT) => Self::anonymous_with_api(&self.api).call("search", body).await,
            answer => answer,
        }
    }

    async fn search_rows(&self, query: &str, params: &str) -> Result<Vec<Track>> {
        Ok(rows(&self.search(json!({ "query": query, "params": params })).await?))
    }

    /// Other uploads of a song whose video won't play, at most 5 video ids, the official song first. Never one of
    /// `exclude`. Empty: nothing else plays it (a failed search too). An error: Google refused the search.
    pub async fn other_uploads(&self, song: &Track, exclude: &[String]) -> Result<Vec<String>> {
        let songs = match self.search_songs(&format!("{} {}", song.artist, song.title)).await {
            Err(e) if crate::refused(&e.to_string()) => return Err(e),
            found => found.unwrap_or_default(),
        };
        let videos = self.search_videos(&song.title).await.unwrap_or_default();
        let mut uploads: Vec<String> = Vec::new();
        for found in songs.iter().chain(&videos) {
            let Some(video) = found.ids.get(&Source::Youtube) else { continue };
            if !exclude.contains(video) && !uploads.contains(video) && same_song_upload(song, found) {
                uploads.push(video.clone());
            }
        }
        uploads.truncate(5);
        Ok(uploads)
    }

    /// Playlist page + continuations: the playlist shelf of the first page (no suggestions), then each continuation.
    /// False: cut short (a continuation came without songs, pages left unread, or a first page without a song we know).
    /// A playlist emptied on YouTube reads as that last one on purpose: the safe side, its songs stay here.
    async fn browse_pages(&self, browse_id: &str) -> Result<(Vec<Value>, bool)> {
        self.pages_after(&self.call("browse", json!({ "browseId": browse_id })).await?).await
    }

    /// The same, its first page already read.
    async fn pages_after(&self, page: &Value) -> Result<(Vec<Value>, bool)> {
        let shelf = playlist_shelf(page).clone();
        let known_shape = !rows(&shelf).is_empty();
        let mut token = continuation(&shelf);
        let mut out = vec![shelf];
        for _ in 0..MAX_PAGES {
            let Some(t) = token else { break };
            let next = self.call("browse", json!({ "continuation": t })).await?;
            if rows(&next).is_empty() {
                return Ok((out, false));
            }
            token = continuation(&next);
            out.push(next);
            // The same page again and again: its songs once, the rest unread.
            if token.as_ref() == Some(&t) {
                break;
            }
        }
        Ok((out, known_shape && token.is_none()))
    }

    /// Playlist page + continuations, playlist rows only.
    async fn browse_rows(&self, browse_id: &str) -> Result<Vec<Track>> {
        Ok(self.browse_pages(browse_id).await?.0.iter().flat_map(rows).collect())
    }

    /// Every occurrence of these videos out of a playlist the account owns. Removing needs each row's own item id
    /// ("setVideoId"), read fresh here (the library doesn't keep them). Returns how many rows went; an error when they
    /// are there without that id (another account's playlist).
    pub async fn remove_videos(&self, playlist_id: &str, video_ids: &[String]) -> Result<usize> {
        let pages = self.browse_pages(&format!("VL{playlist_id}")).await?.0;
        let items: Vec<(String, String)> = pages.iter().flat_map(item_ids).filter(|(v, _)| video_ids.contains(v)).collect();
        if items.is_empty() {
            if pages.iter().flat_map(rows).any(|track| track.ids.get(&Source::Youtube).is_some_and(|video| video_ids.contains(video))) {
                bail!("YouTube Music gave no way to remove the song");
            }
            return Ok(0);
        }
        let actions: Vec<Value> = items.iter().map(|(v, s)| json!({ "action": "ACTION_REMOVE_VIDEO", "removedVideoId": v, "setVideoId": s })).collect();
        let v = self.call("browse/edit_playlist", json!({ "playlistId": playlist_id, "actions": actions })).await?;
        accepted(&v, "YouTube Music refused to remove the song").map(|()| items.len())
    }

    /// A pasted playlist link's list: its name and songs. A public or unlisted one needs no account; your private ones,
    /// this session.
    pub async fn playlist(&self, id: &str) -> Result<LinkList> {
        const GONE: &str = "This playlist is private or doesn't exist";
        ensure!(!is_made_up_mix(id), "This link is a YouTube mix, made up anew each time: only a playlist can be imported");
        let page = self.call("browse", json!({ "browseId": format!("VL{id}") })).await.map_err(|e| {
            let said = e.to_string();
            let gone = if said.starts_with(SIGNED_OUT) { self.sapisid.is_none() } else { said.contains("→ 4") && !crate::refused(&said) };
            if gone { anyhow!(GONE) } else { e }
        })?;
        let header = ["musicResponsiveHeaderRenderer", "musicDetailHeaderRenderer"].iter().find_map(|kind| all(&page, kind).into_iter().next());
        let tracks: Vec<Track> = self.pages_after(&page).await?.0.iter().flat_map(rows).collect();
        if tracks.is_empty() {
            bail!(if header.is_some() { "This playlist has no songs" } else { GONE });
        }
        let name = header.and_then(|h| h.get("title")).and_then(text).unwrap_or_else(|| "YouTube".into());
        // "1,204 songs": more than the rows when some can't be played any more.
        let total = header.map(|h| all(h, "text")).unwrap_or_default().into_iter().filter_map(Value::as_str).find_map(song_count).unwrap_or(0).max(tracks.len());
        Ok(LinkList { kind: "playlist", name, cover: None, tracks, total })
    }

    /// Video ids of a playlist (export resume).
    pub async fn playlist_videos(&self, playlist_id: &str) -> Result<Vec<String>> {
        Ok(self.browse_rows(&format!("VL{playlist_id}")).await?.into_iter().filter_map(|t| t.ids.get(&Source::Youtube).cloned()).collect())
    }

    /// Private playlist with these videos. Returns its id. `MAYBE_MADE`: the answer was lost, or says neither yes nor no.
    pub async fn create_playlist(&self, title: &str, video_ids: &[String]) -> Result<String> {
        const REFUSED: &str = "YouTube Music refused to make the playlist";
        let asked = self.call("playlist/create", json!({ "title": title, "privacyStatus": "PRIVATE", "videoIds": video_ids })).await;
        let v = asked.map_err(|e| if lost_answer(&e) { e.context(MAYBE_MADE) } else { e })?;
        accepted(&v, REFUSED)?;
        let id = v.get("playlistId").and_then(Value::as_str).filter(|id| valid_id(id)).map(String::from);
        id.with_context(|| refusal(&v).unwrap_or_else(|| MAYBE_MADE.into()))
    }

    /// Append videos. No dedupeOption: "DEDUPE_OPTION_SKIP" would skip YouTube's duplicate check (= allow duplicates).
    /// One duplicate or bad video refuses the whole batch: batch retried one by one, so the rest still goes in.
    pub async fn add_videos(&self, playlist_id: &str, video_ids: &[String]) -> Result<Added> {
        let mut out = Added::default();
        let mut reason = None;
        for chunk in video_ids.chunks(100) {
            match self.edit_add(playlist_id, chunk).await? {
                Edit::Done => out.added.extend_from_slice(chunk),
                Edit::Duplicate if chunk.len() == 1 => out.already.extend_from_slice(chunk),
                Edit::Refused(r) if chunk.len() == 1 => reason = Some(r),
                _ => {
                    for v in chunk {
                        match self.edit_add(playlist_id, std::slice::from_ref(v)).await? {
                            Edit::Done => out.added.push(v.clone()),
                            Edit::Duplicate => out.already.push(v.clone()),
                            Edit::Refused(r) => reason = Some(r),
                        }
                    }
                }
            }
        }
        // Nothing taken: owner refused (not their playlist, closed, …).
        match reason {
            Some(r) if out.added.is_empty() && out.already.is_empty() => bail!(r),
            r => Ok(Added { refused: r, ..out }),
        }
    }

    async fn edit_add(&self, playlist_id: &str, video_ids: &[String]) -> Result<Edit> {
        let actions: Vec<Value> = video_ids.iter().map(|v| json!({ "action": "ACTION_ADD_VIDEO", "addedVideoId": v })).collect();
        let v = self.call("browse/edit_playlist", json!({ "playlistId": playlist_id, "actions": actions })).await?;
        // HTTP 200 can still carry a refusal.
        Ok(match v.get("status").and_then(Value::as_str) {
            None | Some("STATUS_SUCCEEDED") => Edit::Done,
            Some(_) if is_duplicate(&v) => Edit::Duplicate,
            Some(status) => Edit::Refused(refusal(&v).unwrap_or_else(|| format!("YouTube Music refused to add the tracks ({status})"))),
        })
    }

    /// Lyrics YouTube Music has for this video (its Lyrics tab): timed lines when the Android app's client gets them
    /// (as ytmusicapi does), else the web page's plain text. Each with its source line ("Source: …").
    pub async fn lyrics(&self, video_id: &str) -> Result<Option<YtLyrics>> {
        let next = self.call("next", json!({ "videoId": video_id, "isAudioOnly": true })).await?;
        let Some(id) = all(&next, "browseId").into_iter().filter_map(Value::as_str).find(|b| b.starts_with("MPLYt")) else { return Ok(None) };
        // Timed: best effort, the plain page still answers if the Android client is refused.
        if let Ok(page) = self.call_as("browse", json!({ "browseId": id }), Some(MOBILE)).await
            && let Some((lines, source)) = timed_lyrics_of(&page)
        {
            return Ok(Some(YtLyrics::Timed(lines, source)));
        }
        Ok(lyrics_of(&self.call("browse", json!({ "browseId": id })).await?).map(|(text, source)| YtLyrics::Plain(text, source)))
    }

    /// Like videos: what "add to Liked Music" means on YouTube Music. An error: signed out (the caller may sign in again
    /// and send them all once more, a like given twice is one like).
    pub async fn like(&self, video_ids: &[String]) -> Result<Liked> {
        let mut liked = Liked::default();
        let mut waiting: VecDeque<&String> = video_ids.iter().collect();
        // Refused since the last like taken: the videos' fault, or the account's? A like taken after them tells.
        let mut unsure: Vec<(String, String)> = Vec::new();
        let account_in_doubt = |unsure: &[(String, String)]| unsure.len() >= LIKES_REFUSED_IN_A_ROW || unsure.iter().any(|(_, said)| said.contains("→ 403"));
        loop {
            let in_doubt = account_in_doubt(&unsure);
            // In doubt: one more, from anywhere, so that dead videos side by side don't hold back the rest at every sync.
            let next = if in_doubt && !waiting.is_empty() { waiting.remove(rand::random_range(0..waiting.len())) } else { waiting.pop_front() };
            let Some(video) = next else { break };
            // Hundreds at once from an import.
            if waiting.len() + 1 < video_ids.len() {
                tokio::time::sleep(PERSON_PACE).await;
            }
            let Err(e) = self.call("like/like", json!({ "target": { "videoId": video } })).await else {
                liked.taken.push(video.clone());
                liked.refused.append(&mut unsure);
                continue;
            };
            let said = e.to_string();
            if said.starts_with(SIGNED_OUT) {
                return Err(e);
            }
            let service_said_no = said.contains("→ 4") && !crate::refused(&said);
            if !service_said_no {
                liked.stopped = Some(e);
                break;
            }
            if in_doubt {
                liked.stopped = Some(e.context(NO_LIKES));
                return Ok(liked);
            }
            unsure.push((video.clone(), said));
        }
        // shortcut: likes all refused, none taken, are sent again at every sync; count their tries by day if that shows.
        if !account_in_doubt(&unsure) || (liked.stopped.is_none() && !liked.taken.is_empty()) {
            liked.refused.append(&mut unsure);
        } else if liked.stopped.is_none() {
            liked.stopped = unsure.pop().map(|(_, said)| anyhow!(said).context(NO_LIKES));
        }
        Ok(liked)
    }

    /// Takes the like back: what "remove from Liked Music" means on YouTube Music.
    pub async fn unlike(&self, video_ids: &[String]) -> Result<()> {
        for v in video_ids {
            self.call("like/removelike", json!({ "target": { "videoId": v } })).await?;
        }
        Ok(())
    }

    /// Every page id a page of the account's library links to, made-up mixes included.
    fn card_ids(page: &Value) -> impl Iterator<Item = String> {
        all(page, "musicTwoRowItemRenderer").into_iter().filter_map(|item| item.pointer("/navigationEndpoint/browseEndpoint/browseId")?.as_str().map(String::from))
    }

    /// The playlists on a page of the account's library.
    fn playlist_refs(&self, page: &Value) -> Vec<PlaylistRef> {
        let mut out = Vec::new();
        for item in all(page, "musicTwoRowItemRenderer") {
            let Some(id) = item.pointer("/navigationEndpoint/browseEndpoint/browseId").and_then(Value::as_str).and_then(|b| b.strip_prefix("VL")) else { continue };
            // SE = Episodes for Later (podcasts, not music). RD = a mix YouTube makes up again at each request (a radio,
            // "My Supermix", a mood mix saved to the library): synced, it brought ~1,000 songs never chosen into Songs at
            // every sync (2026-11-19). Opened from Home instead. RDCLAK = YouTube's own playlists: fixed, kept.
            if is_made_up_mix(id) {
                continue;
            }
            let mut name = item.get("title").and_then(text).unwrap_or_else(|| id.to_string());
            // Every account's Liked Music is "LM": keep them apart in the library.
            let id = match (&self.account, id) {
                (Some(a), "LM") => {
                    name = format!("{name} · {}", a.name);
                    format!("LM~{}", a.key())
                }
                _ => id.to_string(),
            };
            if !out.iter().any(|p: &PlaylistRef| p.id == id) {
                // "Someone • 12 tracks". Thousands cut to "1.2K": not a count. Only the last words: someone may be named "3 songs".
                let said = item.pointer("/subtitle/runs").and_then(Value::as_array).and_then(|runs| runs.last()?.get("text")?.as_str());
                let songs = said.and_then(song_count).and_then(|count| count.try_into().ok());
                out.push(PlaylistRef { id, name, songs });
            }
        }
        out
    }

    /// Account this client acts as ("0" = signed-in default), as in Liked Music ids (`LM~key`).
    pub fn account_key(&self) -> String {
        self.account.as_ref().map_or_else(|| "0".into(), Account::key)
    }
}

/// The videos out of a playlist whose id names no account: each account in turn until one removes them. Returns how many
/// rows went: none found and no failure, they are gone already. Else the last failure.
pub async fn remove_from_owner(accounts: &[YouTubeMusic], playlist_id: &str, video_ids: &[String]) -> Result<usize> {
    let mut failure = None;
    for account in accounts {
        match account.remove_videos(playlist_id, video_ids).await {
            // Nothing seen: maybe not this account's playlist.
            Ok(0) => {}
            Ok(removed) => return Ok(removed),
            Err(e) => failure = Some(e),
        }
    }
    failure.map_or(Ok(0), Err)
}

#[async_trait]
impl Connector for YouTubeMusic {
    fn source(&self) -> Source {
        Source::Youtube
    }

    /// Built from a live session only.
    fn is_connected(&self) -> bool {
        true
    }

    /// Library playlists + Liked music, page after page.
    async fn list_playlists(&self) -> Result<PlaylistsRead> {
        let mut page = self.call("browse", json!({ "browseId": "FEmusic_liked_playlists" })).await?;
        let mut read = PlaylistsRead { lists: self.playlist_refs(&page), cut: None };
        let mut seen: HashSet<String> = Self::card_ids(&page).collect();
        for _ in 0..MAX_PAGES {
            let grid = all(&page, "gridRenderer").into_iter().chain(all(&page, "gridContinuation")).next();
            let Some(token) = continuation(grid.unwrap_or(&page)) else { return Ok(read) };
            tokio::time::sleep(PERSON_PACE).await;
            page = match self.call("browse", json!({ "continuation": token })).await {
                Ok(next) => next,
                Err(e) => {
                    read.cut = Some(e);
                    return Ok(read);
                }
            };
            // Empty, or a page already seen: nothing more to come, whatever its token says.
            let known = seen.len();
            seen.extend(Self::card_ids(&page));
            if seen.len() == known {
                return Ok(read);
            }
            for list in self.playlist_refs(&page) {
                if read.lists.iter().all(|known| known.id != list.id) {
                    read.lists.push(list);
                }
            }
        }
        read.cut = Some(anyhow!("YouTube Music didn't show all your playlists"));
        Ok(read)
    }

    async fn playlist_tracks(&self, playlist_id: &str) -> Result<Vec<Track>> {
        Ok(self.read_playlist(playlist_id).await?.tracks)
    }

    async fn read_playlist(&self, playlist_id: &str) -> Result<PlaylistRead> {
        let (pages, complete) = self.browse_pages(&format!("VL{}", playlist_id.split('~').next().unwrap_or(playlist_id))).await?;
        Ok(PlaylistRead { tracks: pages.iter().flat_map(rows).collect(), complete })
    }
}

#[cfg(test)]
mod testing;

#[cfg(test)]
mod tests {
    use super::*;
    use mockito::{Matcher, Server};

    const COOKIE: &str = "YSC=x; SAPISID=abc/def; __Secure-3PAPISID=abc/def";

    fn run(t: &str, artist: Option<(&str, &str)>) -> Value {
        match artist {
            Some((page, id)) => json!({ "text": t, "navigationEndpoint": { "browseEndpoint": { "browseId": id, "browseEndpointContextSupportedConfigs": { "browseEndpointContextMusicConfig": { "pageType": page } } } } }),
            None => json!({ "text": t }),
        }
    }

    fn row(video: &str, title: &str, second: Vec<Value>, fixed: Option<&str>) -> Value {
        let mut r = json!({ "musicResponsiveListItemRenderer": {
            "playlistItemData": { "videoId": video },
            "flexColumns": [
                { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": [{ "text": title }] } } },
                { "musicResponsiveListItemFlexColumnRenderer": { "text": { "runs": second } } }
            ]
        } });
        if let Some(d) = fixed {
            r["musicResponsiveListItemRenderer"]["fixedColumns"] = json!([{ "musicResponsiveListItemFixedColumnRenderer": { "text": { "runs": [{ "text": d }] } } }]);
        }
        r
    }

    fn with_thumb(mut r: Value) -> Value {
        r["musicResponsiveListItemRenderer"]["thumbnail"] = json!({ "musicThumbnailRenderer": { "thumbnail": { "thumbnails": [{ "url": "https://lh3.googleusercontent.com/abc=w60-h60-l90-rj" }, { "url": "https://lh3.googleusercontent.com/abc=w120-h120-l90-rj" }] } } });
        r
    }

    #[test]
    fn hashes_session_like_the_site() {
        // sha1("1700000000 abc/def https://music.youtube.com")
        let h = sapisid_hash("abc/def", 1_700_000_000);
        assert!(h.starts_with("SAPISIDHASH 1700000000_") && h.len() == "SAPISIDHASH 1700000000_".len() + 40, "{h}");
        assert_eq!(cookie_value(COOKIE, "SAPISID"), Some("abc/def"));
        assert!(YouTubeMusic::new("YSC=x").is_err());
        assert!(client_version().starts_with("1.20") && client_version().len() == 16, "{}", client_version());
    }

    #[test]
    fn a_play_count_is_never_the_artist() {
        let plays = |more: Vec<Value>| [vec![run("Video", None), run(" • ", None), run("56K plays", None), run(" • ", None), run("2:31", None)], more].concat();
        let page = json!([row("v1", "Freestyle", plays(vec![run(" • ", None), run("A Channel", None)]), None), row("v2", "Freestyle", plays(vec![]), None)]);
        let tracks = rows(&page);
        // The count-only row stays, nameless: a dropped row would leave the playlist's mirror.
        assert_eq!(tracks.iter().map(|t| t.artist.as_str()).collect::<Vec<_>>(), ["A Channel", ""]);
        assert_eq!(row_track_with(&page[1]["musicResponsiveListItemRenderer"], Some("The Artist")).unwrap().artist, "The Artist");
    }

    #[test]
    fn parses_rows_from_any_layout() {
        // The E badge as YouTube Music draws it beside the title.
        let mut marked = with_thumb(row("v1", "Get Lucky", vec![run("Song", None), run(" • ", None), run("Daft Punk", Some(("MUSIC_PAGE_TYPE_ARTIST", "UC1"))), run(", ", None), run("Pharrell Williams", Some(("MUSIC_PAGE_TYPE_ARTIST", "UC2"))), run(" • ", None), run("Random Access Memories", Some(("MUSIC_PAGE_TYPE_ALBUM", "MPRE1"))), run(" • ", None), run("6:09", None)], None));
        marked["musicResponsiveListItemRenderer"]["badges"] = json!([{ "musicInlineBadgeRenderer": { "icon": { "iconType": "MUSIC_EXPLICIT_BADGE" } } }]);
        let page = json!({ "contents": { "deep": [
            marked,
            row("v2", "Some upload", vec![run("Video", None), run(" • ", None), run("A Channel", None)], Some("1:02:03")),
            { "musicResponsiveListItemRenderer": { "flexColumns": [] } }
        ] } });
        let t = rows(&page);
        assert_eq!(t.len(), 2);
        assert_eq!(t[0].art.as_deref(), Some("https://lh3.googleusercontent.com/abc=w544-h544-l90-rj"));
        assert_eq!(t[1].art, None);
        assert_eq!((t[0].title.as_str(), t[0].artist.as_str(), t[0].album.as_deref(), t[0].duration_ms), ("Get Lucky", "Daft Punk, Pharrell Williams", Some("Random Access Memories"), Some(369_000)));
        assert_eq!((t[1].artist.as_str(), t[1].duration_ms, t[1].ids[&Source::Youtube].as_str()), ("A Channel", Some(3_723_000), "v2"));
        assert!(t[0].explicit && !t[1].explicit);
    }

    /// The smoke test's mock (e2e/mock.mjs) answers with this file: it has to read the way the client expects.
    #[tokio::test]
    async fn smoke_test_fixture_reads() {
        let mut s = Server::new_async().await;
        s.mock("POST", "/search").match_query(Matcher::Any).with_body(include_str!("../../../e2e/fixtures/ytmusic-search.json")).create_async().await;
        let found = YouTubeMusic::anonymous_with_api(&s.url()).search_songs("paper lanterns").await.unwrap();
        assert_eq!(found.iter().map(|t| (t.title.as_str(), t.artist.as_str(), t.album.as_deref(), t.duration_ms)).collect::<Vec<_>>(), [("Paper Lanterns", "Glass Harbour", Some("Lanterns"), Some(201_000)), ("Tidewater", "Glass Harbour", Some("Lanterns"), Some(245_000))]);
        assert!(found.iter().all(|t| t.musicness == Some(music_core::musicness::Musicness::Music)), "{found:?}");
    }

    #[tokio::test]
    async fn the_library_lists_leave_out_mixes_made_up_at_each_request() {
        let mut s = Server::new_async().await;
        let card = |id: &str, title: &str| json!({ "musicTwoRowItemRenderer": { "title": { "runs": [{ "text": title }] }, "navigationEndpoint": { "browseEndpoint": { "browseId": format!("VL{id}") } } } });
        let page = json!({ "contents": [card("PLmine1", "Mine"), card("RDATmix1", "Workout Mix"), card("RDTMAK5uy_x", "My Supermix"), card("RDCLAK5uy_y", "Chill hits"), card("SE", "Episodes")] });
        s.mock("POST", "/browse").match_query(Matcher::Any).with_body(page.to_string()).create_async().await;
        let yt = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap();
        let ids: Vec<String> = yt.list_playlists().await.unwrap().lists.into_iter().map(|p| p.id).collect();
        assert_eq!(ids, ["PLmine1", "RDCLAK5uy_y"]);
    }

    #[test]
    fn a_playlists_card_says_how_many_songs_it_holds() {
        let card = |id: &str, title: &str, subtitle: &[&str]| json!({ "musicTwoRowItemRenderer": { "title": { "runs": [{ "text": title }] }, "subtitle": { "runs": subtitle.iter().map(|text| json!({ "text": text })).collect::<Vec<_>>() }, "navigationEndpoint": { "browseEndpoint": { "browseId": format!("VL{id}") } } } });
        let page = json!([card("PL1", "50 songs", &["3 songs", " • ", "1,204 tracks"]), card("PL2", "50 songs", &["Auto playlist"]), card("PL3", "Big", &["3 songs", " • ", "1.2K songs"]), card("PL4", "One", &["Me", " • ", "1 song"])]);
        let counts: Vec<_> = YouTubeMusic::anonymous().playlist_refs(&page).into_iter().map(|list| list.songs).collect();
        assert_eq!(counts, [Some(1204), None, None, Some(1)]);
    }

    #[tokio::test]
    async fn the_library_lists_are_read_page_after_page_and_a_failed_page_is_said() {
        let card = |id: &str| json!({ "musicTwoRowItemRenderer": { "title": { "runs": [{ "text": id }] }, "navigationEndpoint": { "browseEndpoint": { "browseId": format!("VL{id}") } } } });
        let next = |token: &str| json!([{ "nextContinuationData": { "continuation": token } }]);
        let first = json!({ "contents": { "gridRenderer": { "items": [card("PL1")], "continuations": next("T2") } } });
        let second = json!({ "continuationContents": { "gridContinuation": { "items": [card("PL2"), card("RDATmix1")], "continuations": next("T3") } } });
        let last = json!({ "continuationContents": { "gridContinuation": { "items": [card("PL3")] } } });
        for (status, ids) in [(200, vec!["PL1", "PL2", "PL3"]), (404, vec!["PL1", "PL2"])] {
            let mut s = Server::new_async().await;
            s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "browseId": "FEmusic_liked_playlists" }))).with_body(first.to_string()).create_async().await;
            s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "continuation": "T2" }))).with_body(second.to_string()).create_async().await;
            s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "continuation": "T3" }))).with_status(status).with_body(last.to_string()).create_async().await;
            let read = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap().list_playlists().await.unwrap();
            assert_eq!(read.lists.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ids);
            assert_eq!(read.cut.is_some(), status != 200);
        }
    }

    #[tokio::test]
    async fn a_page_token_that_comes_back_ends_the_read() {
        let mut s = Server::new_async().await;
        let next = json!([{ "nextContinuationData": { "continuation": "T2" } }]);
        // Google's own page 2 names itself as the next one, for the lists and for a list's songs.
        let card = |id: &str| json!({ "musicTwoRowItemRenderer": { "title": { "runs": [{ "text": id }] }, "navigationEndpoint": { "browseEndpoint": { "browseId": format!("VL{id}") } } } });
        s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "browseId": "FEmusic_liked_playlists" }))).with_body(json!({ "gridRenderer": { "items": [card("PL1")], "continuations": next } }).to_string()).create_async().await;
        let again = s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "continuation": "T2" }))).with_body(json!({ "gridContinuation": { "items": [card("PL2")], "continuations": next } }).to_string()).expect(2).create_async().await;
        let yt = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap();
        assert_eq!(yt.list_playlists().await.unwrap().lists.iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), ["PL1", "PL2"]);
        again.assert_async().await;

        let mut s = Server::new_async().await;
        s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "browseId": "VLPL1" }))).with_body(json!({ "musicPlaylistShelfRenderer": { "contents": [row("v1", "A", vec![run("X", None)], None)], "continuations": next } }).to_string()).create_async().await;
        let again = s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "continuation": "T2" }))).with_body(json!({ "items": [row("v2", "B", vec![run("Y", None)], None)], "continuations": next }).to_string()).expect(1).create_async().await;
        let read = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap().read_playlist("PL1").await.unwrap();
        assert_eq!((read.tracks.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), read.complete), (vec!["A", "B"], false), "the rest is unknown: nothing is removed");
        again.assert_async().await;
    }

    #[tokio::test]
    async fn a_pasted_playlist_comes_with_its_name_and_every_page() {
        let mut s = Server::new_async().await;
        let song = |video: &str| row(video, video, vec![run("Glass Harbour", None)], Some("3:21"));
        let header = |title: &str| json!({ "musicResponsiveHeaderRenderer": { "title": { "runs": [{ "text": title }] }, "secondSubtitle": { "runs": [{ "text": "1.2M views" }, { "text": " • " }, { "text": "1,003 songs" }] } } });
        let first = json!({ "header": header("Road trip"), "contents": { "musicPlaylistShelfRenderer": { "contents": [song("v1"), { "continuationItemRenderer": { "continuationEndpoint": { "continuationCommand": { "token": "P2" } } } }] } } });
        for (list, status, page) in [("VLPL1", 200, first), ("VLPLempty", 200, json!({ "header": header("Empty"), "contents": { "musicPlaylistShelfRenderer": { "contents": [] } } })), ("VLPLprivate", 200, json!({ "contents": {} })), ("VLPLgone", 404, json!({}))] {
            s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "browseId": list }))).with_status(status).with_body(page.to_string()).create_async().await;
        }
        s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "continuation": "P2" }))).with_body(json!({ "items": [song("v2")] }).to_string()).create_async().await;
        let yt = YouTubeMusic::anonymous_with_api(&s.url());
        let list = yt.playlist("PL1").await.unwrap();
        assert_eq!((list.name.as_str(), list.total), ("Road trip", 1003));
        assert_eq!(list.tracks.iter().map(|t| t.ids[&Source::Youtube].as_str()).collect::<Vec<_>>(), ["v1", "v2"]);
        for (id, said) in [("PLempty", "This playlist has no songs"), ("PLprivate", "This playlist is private"), ("PLgone", "This playlist is private"), ("RDAMVMv1", "This link is a YouTube mix")] {
            let e = yt.playlist(id).await.unwrap_err().to_string();
            assert!(e.starts_with(said), "{id}: {e}");
        }
    }

    #[tokio::test]
    async fn add_reports_refusals() {
        let mut s = Server::new_async().await;
        let ok = s.mock("POST", "/browse/edit_playlist").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "actions": [{ "addedVideoId": "a" }] }))).with_body(r#"{"status":"STATUS_SUCCEEDED"}"#).create_async().await;
        s.mock("POST", "/browse/edit_playlist").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "actions": [{ "addedVideoId": "b" }] }))).with_body(r#"{"status":"STATUS_FAILED"}"#).create_async().await;
        let yt = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap();
        assert_eq!(yt.add_videos("PL", &["a".into()]).await.unwrap().added, ["a"]);
        assert!(yt.add_videos("PL", &["b".into()]).await.unwrap_err().to_string().contains("STATUS_FAILED"));
        ok.assert_async().await;
    }

    #[tokio::test]
    async fn add_splits_out_duplicates() {
        let mut s = Server::new_async().await;
        let dup = r#"{"status":"STATUS_FAILED","actions":[{"confirmDialogEndpoint":{"content":{"confirmDialogRenderer":{"dialogMessages":[{"runs":[{"text":"This song is already in the playlist"}]}],"confirmButton":{"buttonRenderer":{"serviceEndpoint":{"playlistEditEndpoint":{"actions":[{"addedVideoId":"d","dedupeOption":"DEDUPE_OPTION_SKIP"}]}}}}}}}}]}"#;
        // Any batch holding "d" refused whole: batch, then n alone, then d alone.
        let m = s
            .mock("POST", "/browse/edit_playlist")
            .match_query(Matcher::Any)
            .with_body_from_request(move |req| {
                let body = req.utf8_lossy_body().unwrap_or_default();
                if body.contains(r#""addedVideoId":"d""#) { dup.into() } else { br#"{"status":"STATUS_SUCCEEDED"}"#.to_vec() }
            })
            .expect(3)
            .create_async()
            .await;
        let yt = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap();
        let r = yt.add_videos("PL", &["n".into(), "d".into()]).await.unwrap();
        assert_eq!((r.added, r.already, r.refused), (vec!["n".to_string()], vec!["d".to_string()], None));
        m.assert_async().await;
    }

    #[test]
    fn refusal_reads_youtubes_message() {
        let v = json!({ "status": "STATUS_FAILED", "actions": [{ "addToToastAction": { "item": { "notificationActionRenderer": { "responseText": { "runs": [{ "text": "Playlist is full" }] } } } } }] });
        assert_eq!(refusal(&v).as_deref(), Some("YouTube Music: Playlist is full"));
        assert!(!is_duplicate(&v));
        assert_eq!(refusal(&json!({ "status": "STATUS_FAILED" })), None);
    }

    #[tokio::test]
    async fn like_sends_each_video() {
        let mut s = Server::new_async().await;
        let m = s.mock("POST", "/like/like").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "target": { "videoId": "a" } }))).with_body("{}").create_async().await;
        let yt = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap();
        assert_eq!(yt.like(&["a".into()]).await.unwrap().taken, ["a"]);
        m.assert_async().await;
        assert_eq!(yt.account_key(), "0");
    }

    /// A mock where liking each video answers this status, and what `like` said of them, in order.
    async fn likes(answers: &[(&str, usize)]) -> Result<Liked> {
        let mut s = Server::new_async().await;
        for (video, status) in answers {
            s.mock("POST", "/like/like").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "target": { "videoId": video } }))).with_status(*status).with_body("{}").create_async().await;
        }
        YouTubeMusic::with_api(&s.url(), COOKIE).unwrap().like(&answers.iter().map(|(video, _)| video.to_string()).collect::<Vec<_>>()).await
    }

    #[tokio::test]
    async fn a_video_that_cannot_be_liked_does_not_hold_back_the_others() {
        let liked = likes(&[("a", 200), ("gone", 400), ("c", 200)]).await.unwrap();
        assert_eq!(liked.taken, ["a", "c"]);
        assert_eq!(liked.refused.iter().map(|(video, _)| video.as_str()).collect::<Vec<_>>(), ["gone"]);
        assert!(liked.stopped.is_none());
    }

    #[tokio::test]
    async fn likes_stop_at_googles_refusal_and_when_none_is_taken() {
        let liked = likes(&[("a", 200), ("b", 429), ("c", 200)]).await.unwrap();
        assert_eq!((liked.taken, liked.refused.len()), (vec!["a".to_string()], 0), "nothing is said of b, c isn't sent");
        assert!(crate::refused(&liked.stopped.unwrap().to_string()));
        // Signed out: an error, for the session to be refreshed.
        assert!(likes(&[("a", 200), ("b", 401)]).await.unwrap_err().to_string().starts_with(SIGNED_OUT));
        // The account's fault, not the videos': none is named, so none loses a try.
        for status in [400, 403] {
            let all = likes(&["a", "b", "c", "d", "e", "f", "g"].map(|video| (video, status))).await.unwrap();
            assert_eq!((all.taken.len(), all.refused.len()), (0, 0));
            assert!(all.stopped.unwrap().to_string().starts_with(NO_LIKES));
        }
        let midway = likes(&[("a", 200), ("b", 403), ("c", 403)]).await.unwrap();
        assert_eq!((midway.taken, midway.refused.len()), (vec!["a".to_string()], 0));
        assert!(midway.stopped.unwrap().to_string().starts_with(NO_LIKES));
        let alone = likes(&[("a", 403)]).await.unwrap();
        assert_eq!(alone.refused.len(), 0);
        assert!(alone.stopped.unwrap().to_string().starts_with(NO_LIKES));
    }

    #[tokio::test]
    async fn dead_videos_at_the_head_do_not_hold_back_the_others_for_good() {
        // One more is sent before the account is blamed: taken, so the five are the videos' fault and the rest goes on.
        let liked = likes(&[("1", 400), ("2", 404), ("3", 400), ("4", 400), ("5", 400), ("a", 200), ("b", 200)]).await.unwrap();
        assert_eq!((liked.taken.iter().map(String::as_str).collect::<HashSet<_>>(), liked.refused.len()), (HashSet::from(["a", "b"]), 5));
        assert!(liked.stopped.is_none());
        // The same for a video that says 403 (its owner takes no ratings).
        let liked = likes(&[("no-ratings", 403), ("a", 200), ("b", 200)]).await.unwrap();
        assert_eq!((liked.taken.len(), liked.refused.len()), (2, 1));
        assert!(liked.stopped.is_none());
    }

    #[test]
    fn playlist_rows_skip_suggestions() {
        let page = json!({ "contents": [
            { "musicPlaylistShelfRenderer": { "contents": [row("v1", "Mine", vec![run("X", None)], None), { "continuationItemRenderer": { "continuationEndpoint": { "continuationCommand": { "token": "P2" } } } }] } },
            { "musicShelfRenderer": { "title": { "runs": [{ "text": "Suggestions" }] }, "contents": [row("v9", "Suggested", vec![run("Y", None)], None)], "continuations": [{ "reloadContinuationData": { "continuation": "S" } }] } }
        ] });
        let (t, token) = playlist_rows(&page);
        assert_eq!((t.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), token.as_deref()), (vec!["Mine"], Some("P2")));
    }

    #[test]
    fn parses_account_switcher() {
        let item = |name: &str, authuser: u32, page: Option<&str>| {
            let mut tokens = vec![json!({ "accountSigninToken": { "signinUrl": format!("/signin?action_handle_signin=true&authuser={authuser}") } })];
            if let Some(p) = page {
                tokens.push(json!({ "pageIdToken": { "pageId": p } }));
            }
            json!({ "accountItem": { "accountName": { "simpleText": name }, "accountPhoto": { "thumbnails": [{ "url": format!("https://yt3.ggpht.com/{name}=s88") }] }, "channelHandle": { "simpleText": format!("@{name}") }, "serviceEndpoint": { "selectActiveIdentityEndpoint": { "supportedTokens": tokens } } } })
        };
        let v = json!({ "actions": [{ "sections": [
            { "accountSectionListRenderer": { "header": { "accountItemSectionHeaderRenderer": { "title": { "runs": [{ "text": "me@example.com" }] } } }, "contents": [{ "accountItemSectionRenderer": { "contents": [item("Me", 0, None), item("Brand", 0, Some("123"))] } }] } },
            { "accountSectionListRenderer": { "header": { "accountItemSectionHeaderRenderer": { "title": { "runs": [{ "text": "work@example.com" }] } } }, "contents": [{ "accountItemSectionRenderer": { "contents": [item("Work", 1, None)] } }] } }
        ] }] });
        let a = parse_accounts(&v);
        assert_eq!(a.iter().map(|a| (a.name.as_str(), a.authuser, a.key(), a.email.as_deref())).collect::<Vec<_>>(), [("Me", 0, "0".to_string(), Some("me@example.com")), ("Brand", 0, "0:123".to_string(), Some("me@example.com")), ("Work", 1, "1".to_string(), Some("work@example.com"))]);
        assert_eq!(a[2].photo.as_deref(), Some("https://yt3.ggpht.com/Work=s88"));
    }

    #[tokio::test]
    async fn sends_session_headers_and_follows_continuations() {
        let mut s = Server::new_async().await;
        let first = s
            .mock("POST", "/browse")
            .match_query(Matcher::Any)
            .match_header("x-goog-authuser", "1")
            .match_header("x-goog-pageid", "123")
            .match_header("authorization", Matcher::Regex("^SAPISIDHASH \\d+_[0-9a-f]{40}$".into()))
            .match_body(Matcher::PartialJson(json!({ "browseId": "VLPL1", "context": { "client": { "clientName": "WEB_REMIX" } } })))
            .with_body(json!({ "contents": [row("v1", "A", vec![run("X", None)], None)], "continuations": [{ "nextContinuationData": { "continuation": "T2" } }] }).to_string())
            .create_async()
            .await;
        s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "continuation": "T2" }))).with_body(json!({ "items": [row("v2", "B", vec![run("Y", None)], None)] }).to_string()).create_async().await;
        let acct = Account { name: "Brand".into(), handle: None, email: None, authuser: 1, page_id: Some("123".into()), photo: None };
        let yt = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap().as_account(&acct);
        assert_eq!(yt.playlist_videos("PL1").await.unwrap(), ["v1", "v2"]);
        first.assert_async().await;
    }

    #[tokio::test]
    async fn a_first_page_without_a_song_makes_the_read_incomplete() {
        for page in [json!({}), json!({ "musicPlaylistShelfRenderer": { "contents": [] } }), json!({ "musicPlaylistShelfRenderer": { "contents": [{ "aNewRowRenderer": {} }] } })] {
            let mut s = Server::new_async().await;
            s.mock("POST", "/browse").match_query(Matcher::Any).with_body(page.to_string()).create_async().await;
            let read = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap().read_playlist("PL1").await.unwrap();
            assert_eq!((read.tracks.len(), read.complete), (0, false), "{page}: the songs here stay");
        }
    }

    #[tokio::test]
    async fn a_continuation_without_songs_makes_the_read_incomplete() {
        for (last, complete) in [(json!({ "items": [row("v2", "B", vec![run("Y", None)], None)] }), true), (json!({}), false)] {
            let mut s = Server::new_async().await;
            s.mock("POST", "/browse")
                .match_query(Matcher::Any)
                .match_body(Matcher::PartialJson(json!({ "browseId": "VLPL1" })))
                .with_body(json!({ "contents": [{ "musicPlaylistShelfRenderer": { "contents": [row("v1", "A", vec![run("X", None)], None)], "continuations": [{ "nextContinuationData": { "continuation": "T2" } }] } }] }).to_string())
                .create_async()
                .await;
            s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "continuation": "T2" }))).with_body(last.to_string()).create_async().await;
            let read = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap().read_playlist("PL1").await.unwrap();
            assert_eq!(read.complete, complete);
        }
    }

    #[tokio::test]
    async fn removes_every_occurrence_by_item_id() {
        let mut s = Server::new_async().await;
        let item = |v: &str, set: &str| {
            let mut r = row(v, v, vec![run("X", None)], None);
            r["musicResponsiveListItemRenderer"]["playlistItemData"]["playlistSetVideoId"] = json!(set);
            r
        };
        s.mock("POST", "/browse")
            .match_query(Matcher::Any)
            .match_body(Matcher::PartialJson(json!({ "browseId": "VLPL1" })))
            .with_body(json!({ "contents": [{ "musicPlaylistShelfRenderer": { "contents": [item("v1", "s1"), item("v2", "s2"), item("v1", "s3")] } }] }).to_string())
            .create_async()
            .await;
        let edit = s
            .mock("POST", "/browse/edit_playlist")
            .match_query(Matcher::Any)
            .match_body(Matcher::PartialJson(json!({ "playlistId": "PL1", "actions": [{ "action": "ACTION_REMOVE_VIDEO", "removedVideoId": "v1", "setVideoId": "s1" }, { "action": "ACTION_REMOVE_VIDEO", "removedVideoId": "v1", "setVideoId": "s3" }] })))
            .with_body(json!({ "status": "STATUS_SUCCEEDED" }).to_string())
            .create_async()
            .await;
        let yt = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap();
        assert_eq!(yt.remove_videos("PL1", &["v1".into()]).await.unwrap(), 2);
        edit.assert_async().await;
        // Not there: nothing sent.
        assert_eq!(yt.remove_videos("PL1", &["v9".into()]).await.unwrap(), 0);
    }

    #[tokio::test]
    async fn remove_reports_refusals() {
        let mut s = Server::new_async().await;
        let mut r = row("v1", "A", vec![run("X", None)], None);
        r["musicResponsiveListItemRenderer"]["playlistItemData"]["playlistSetVideoId"] = json!("s1");
        s.mock("POST", "/browse").match_query(Matcher::Any).with_body(json!({ "contents": [r] }).to_string()).create_async().await;
        s.mock("POST", "/browse/edit_playlist").match_query(Matcher::Any).with_body(json!({ "status": "STATUS_FAILED" }).to_string()).create_async().await;
        let e = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap().remove_videos("PL1", &["v1".into()]).await.unwrap_err().to_string();
        assert!(e.contains("refused to remove"), "{e}");
    }

    #[tokio::test]
    async fn a_song_without_its_row_id_is_not_counted_as_removed() {
        let mut s = Server::new_async().await;
        let page = json!({ "contents": [row("v1", "A", vec![run("X", None)], None)] });
        s.mock("POST", "/browse").match_query(Matcher::Any).with_body(page.to_string()).create_async().await;
        let edit = s.mock("POST", "/browse/edit_playlist").match_query(Matcher::Any).expect(0).create_async().await;
        let yt = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap();
        let e = yt.remove_videos("PL1", &["v1".into()]).await.unwrap_err().to_string();
        assert!(e.contains("no way to remove"), "{e}");
        edit.assert_async().await;
    }

    #[tokio::test]
    async fn an_account_that_finds_nothing_does_not_end_the_search_for_the_owner() {
        let mine = |s: &Server| YouTubeMusic::with_api(&s.url(), COOKIE).unwrap();
        let videos = ["v1".to_string()];
        let mut other = Server::new_async().await;
        other.mock("POST", "/browse").match_query(Matcher::Any).with_body(json!({ "contents": [] }).to_string()).create_async().await;
        let mut owner = Server::new_async().await;
        let mut r = row("v1", "A", vec![run("X", None)], None);
        r["musicResponsiveListItemRenderer"]["playlistItemData"]["playlistSetVideoId"] = json!("s1");
        owner.mock("POST", "/browse").match_query(Matcher::Any).with_body(json!({ "contents": [r] }).to_string()).create_async().await;
        let edit = owner.mock("POST", "/browse/edit_playlist").match_query(Matcher::Any).with_body(json!({ "status": "STATUS_SUCCEEDED" }).to_string()).create_async().await;
        assert_eq!(remove_from_owner(&[mine(&other), mine(&owner)], "PL1", &videos).await.unwrap(), 1);
        edit.assert_async().await;
        // In no account's list: gone already.
        assert_eq!(remove_from_owner(&[mine(&other)], "PL1", &videos).await.unwrap(), 0);
        // The owner fails: said, whatever the others saw.
        edit.remove_async().await;
        owner.mock("POST", "/browse/edit_playlist").match_query(Matcher::Any).with_body(json!({ "status": "STATUS_FAILED" }).to_string()).create_async().await;
        let e = remove_from_owner(&[mine(&owner), mine(&other)], "PL1", &videos).await.unwrap_err().to_string();
        assert!(e.contains("refused to remove"), "{e}");
    }

    #[test]
    fn needs_a_signed_in_session() {
        let Err(e) = YouTubeMusic::with_api("http://127.0.0.1:9", "YSC=x; PREF=f6=8") else { panic!("session without SAPISID") };
        assert!(e.to_string().contains("Not signed in"), "{e}");
        assert!(YouTubeMusic::with_api("http://127.0.0.1:9", "__Secure-3PAPISID=abc").is_ok());
    }

    #[tokio::test]
    async fn retries_one_server_blip_then_gives_up() {
        let mut s = Server::new_async().await;
        // Mockito serves first unsatisfied match: 503 once, then the answer.
        let blip = s.mock("POST", "/search").match_query(Matcher::Any).with_status(503).expect(1).create_async().await;
        s.mock("POST", "/search").match_query(Matcher::Any).with_body(json!({ "contents": [row("v1", "A", vec![run("X", None)], None)] }).to_string()).create_async().await;
        assert_eq!(YouTubeMusic::with_api(&s.url(), COOKIE).unwrap().search_videos("a").await.unwrap().len(), 1);
        blip.assert_async().await;

        let mut s = Server::new_async().await;
        let down = s.mock("POST", "/search").match_query(Matcher::Any).with_status(500).with_body("backend down").expect(2).create_async().await;
        let e = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap().search_videos("a").await.unwrap_err().to_string();
        assert!(e.contains("search") && e.contains("500") && e.contains("backend down"), "{e}");
        down.assert_async().await;
    }

    #[tokio::test]
    async fn expired_session_and_html_pages_are_errors() {
        let mut s = Server::new_async().await;
        s.mock("POST", "/browse").match_query(Matcher::Any).with_status(401).with_body(r#"{"error":{"status":"UNAUTHENTICATED"}}"#).create_async().await;
        // Consent / sign-in page served as 200.
        s.mock("POST", "/search").match_query(Matcher::Any).with_header("content-type", "text/html").with_body("<html>Before you continue to YouTube</html>").create_async().await;
        let yt = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap();
        let e = yt.playlist_videos("PL1").await.unwrap_err().to_string();
        assert!(e.starts_with(SIGNED_OUT) && e.contains("401"), "{e}");
        assert!(yt.search_songs("a").await.is_err());
    }

    /// A session gone stale (401) must not take the public catalog away; a refusal that is not "signed out" is not asked again.
    #[tokio::test]
    async fn a_dead_session_still_searches_as_a_visitor() {
        let mut s = Server::new_async().await;
        let stale = s.mock("POST", "/search").match_query(Matcher::Any).match_header("authorization", Matcher::Any).with_status(401).with_body("{}").expect(1).create_async().await;
        let visitor = s.mock("POST", "/search").match_query(Matcher::Any).match_header("authorization", Matcher::Missing).match_header("cookie", Matcher::Missing).with_body(include_str!("../../../e2e/fixtures/ytmusic-search.json")).expect(1).create_async().await;
        let found = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap().search_songs("paper lanterns").await.unwrap();
        assert_eq!(found[0].title, "Paper Lanterns");
        stale.assert_async().await;
        visitor.assert_async().await;

        // Google's refusal (429) is final: one request, the error told.
        let mut s = Server::new_async().await;
        let refused = s.mock("POST", "/search").match_query(Matcher::Any).with_status(429).with_body("Sorry").expect(1).create_async().await;
        let e = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap().search_songs("a").await.unwrap_err().to_string();
        assert!(e.contains("429"), "{e}");
        refused.assert_async().await;
    }

    #[tokio::test]
    async fn other_uploads_of_a_song_are_the_ones_with_its_title_and_length() {
        let mut s = Server::new_async().await;
        let upload = |video: &str, title: &str, length: &str| row(video, title, vec![run("Video", None), run(" • ", None), run("A Channel", None)], Some(length));
        let songs = json!([upload("official", "Paper Lanterns", "3:21"), upload("blocked", "Paper Lanterns", "3:20")]);
        let videos = json!([upload("official", "Paper Lanterns", "3:21"), upload("hour", "Paper Lanterns", "1:00:00"), upload("another", "Tidewater", "3:21"), upload("reupload", "Paper Lanterns", "3:24")]);
        for (params, page) in [(SONGS, songs), (VIDEOS, videos)] {
            s.mock("POST", "/search").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "params": params }))).with_body(page.to_string()).create_async().await;
        }
        let song = Track { title: "Paper Lanterns".into(), artist: "Glass Harbour".into(), duration_ms: Some(201_000), ..Default::default() };
        let uploads = YouTubeMusic::anonymous_with_api(&s.url()).other_uploads(&song, &["blocked".into()]).await.unwrap();
        assert_eq!(uploads, ["official", "reupload"]);
    }

    #[tokio::test]
    async fn after_a_refusal_nothing_more_is_asked() {
        let mut s = Server::new_async().await;
        let search = s.mock("POST", "/search").match_query(Matcher::Any).with_status(429).with_body("Sorry").expect(1).create_async().await;
        let edits = s.mock("POST", "/browse/edit_playlist").match_query(Matcher::Any).expect(0).create_async().await;
        let yt = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap();
        let song = Track { title: "Paper Lanterns".into(), artist: "Glass Harbour".into(), ..Default::default() };
        assert!(yt.other_uploads(&song, &[]).await.is_err());
        // The next line of a pasted list, then a change to a playlist: no request, the same refusal said.
        assert!(crate::refused(&yt.search_songs("Tidewater").await.unwrap_err().to_string()));
        assert!(crate::refused(&yt.add_videos("PL", &["a".into()]).await.unwrap_err().to_string()));
        search.assert_async().await;
        edits.assert_async().await;
    }

    #[tokio::test]
    async fn lyrics_come_from_the_lyrics_tab() {
        let mut s = Server::new_async().await;
        let tabs = |id: &str| json!({ "contents": { "tabs": [{ "tabRenderer": { "endpoint": { "browseEndpoint": { "browseId": "MPADx" } } } }, { "tabRenderer": { "endpoint": { "browseEndpoint": { "browseId": id } } } }] } });
        for (video, id) in [("v1", "MPLYt_abc"), ("v3", "MPLYt_timed")] {
            s.mock("POST", "/next").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "videoId": video }))).with_body(tabs(id).to_string()).create_async().await;
        }
        // v1: the Android client gets nothing timed, the web page has the text.
        s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "browseId": "MPLYt_abc", "context": { "client": { "clientName": "ANDROID_MUSIC" } } }))).with_body(json!({ "contents": {} }).to_string()).create_async().await;
        let page = json!({ "contents": { "sectionListRenderer": { "contents": [{ "musicDescriptionShelfRenderer": { "description": { "runs": [{ "text": "line one
line two" }] }, "footer": { "runs": [{ "text": "Source: LyricFind" }] } } }] } } });
        s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "browseId": "MPLYt_abc", "context": { "client": { "clientName": "WEB_REMIX" } } }))).with_body(page.to_string()).create_async().await;
        // v3: timed lines, ♪ as a break, starts and ends as strings.
        let timed = json!({ "contents": { "elementRenderer": { "newElement": { "type": { "componentType": { "model": { "timedLyricsModel": { "lyricsData": {
            "timedLyricsData": [
                { "lyricLine": "Second", "cueRange": { "startTimeMilliseconds": "5200", "endTimeMilliseconds": "7900" } },
                { "lyricLine": "First", "cueRange": { "startTimeMilliseconds": "1000", "endTimeMilliseconds": "4100" } },
                { "lyricLine": "♪", "cueRange": { "startTimeMilliseconds": "8000", "endTimeMilliseconds": "20000" } }
            ],
            "sourceMessage": "Source: LyricFind"
        } } } } } } } } });
        s.mock("POST", "/browse").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "browseId": "MPLYt_timed", "context": { "client": { "clientName": "ANDROID_MUSIC" } } }))).with_body(timed.to_string()).create_async().await;
        s.mock("POST", "/next").match_query(Matcher::Any).match_body(Matcher::PartialJson(json!({ "videoId": "v2" }))).with_body(json!({ "contents": {} }).to_string()).create_async().await;
        let yt = YouTubeMusic::with_api(&s.url(), COOKIE).unwrap();
        assert_eq!(yt.lyrics("v1").await.unwrap(), Some(YtLyrics::Plain("line one
line two".into(), "Source: LyricFind".into())));
        let line = |ms, text: &str, end| Line { ms, text: text.into(), end_ms: Some(end) };
        assert_eq!(yt.lyrics("v3").await.unwrap(), Some(YtLyrics::Timed(vec![line(1000, "First", 4100), line(5200, "Second", 7900), line(8000, "", 20000)], "Source: LyricFind".into())));
        assert_eq!(yt.lyrics("v2").await.unwrap(), None);
    }

    /// Unofficial API: a reshuffled answer gives nothing, never a panic.
    #[test]
    fn parsers_survive_unknown_shapes() {
        let odd = [
            json!(null),
            json!({}),
            json!([]),
            json!(42),
            json!({ "contents": { "musicResponsiveListItemRenderer": 5 } }),
            json!({ "musicResponsiveListItemRenderer": { "flexColumns": "nope", "playlistItemData": { "videoId": 7 } } }),
            json!({ "musicPlaylistShelfRenderer": [], "continuations": [{ "nextContinuationData": { "continuation": 9 } }] }),
            json!({ "accountSectionListRenderer": { "contents": [{ "accountItem": { "accountName": 3 } }] } }),
        ];
        for v in &odd {
            assert!(rows(v).is_empty(), "{v}");
            assert_eq!(playlist_rows(v), (vec![], None), "{v}");
            assert!(parse_accounts(v).is_empty(), "{v}");
            assert_eq!(timed_lyrics_of(v), None, "{v}");
        }
    }
}
