// The code goes by `lite`, the dependencies by the default feature `full`: both at once would be a Lite that carries them.
#[cfg(all(feature = "lite", feature = "full"))]
compile_error!("Legato Lite: --no-default-features --features lite");

mod spotify_cmd;
mod webview_watch;
mod listening;
mod versions;
mod catalog_search;
mod library_cmd;
mod sources;
mod bookmarks;
mod pictures;
mod storage;
mod ytm_accounts;
mod ytm_browse;
mod ytm_explore;
mod ytm_follow;
mod ytm_history;
mod ytm_library;
mod ytm_page;
mod ytm_playlist;
mod ytm_related;
mod ytm_search;
mod library_edits;
mod sharing;
mod lyrics_cmd;
mod alarm;
mod apple_web;
mod art;
mod autostart;
mod background;
mod quiet;
mod backup;
mod deferred;
mod desktop;
#[cfg(any(target_os = "linux", test))]
mod desktop_file;
#[cfg(not(feature = "lite"))]
mod detector;
// The Detector's first layer only.
#[cfg(not(feature = "lite"))]
mod session;
mod devices;
mod filesend;
mod diag;
mod lastfm;
mod listenbrainz;
// Its updates come from the Discord Presence plugin, which Lite builds without.
#[cfg_attr(feature = "lite", allow(dead_code))]
mod discord;
mod cast;
mod tempo;
#[cfg_attr(any(not(desktop), feature = "lite"), allow(dead_code))]
mod discord_login;
mod discover;
#[cfg_attr(feature = "lite", allow(dead_code))]
mod editor;
mod embed_relay;
mod folders;
mod health;
mod picked;
#[cfg(desktop)]
mod pip;
#[cfg(target_os = "android")]
#[path = "mobile/picked.rs"]
mod picked_jni;
#[cfg_attr(feature = "lite", allow(dead_code))]
mod remote;
// Lite registers none of its commands; the search pace stays (links.rs).
#[cfg_attr(feature = "lite", allow(dead_code))]
mod rooms;
mod hosts;
#[cfg(target_os = "android")]
#[path = "mobile/java.rs"]
mod java;
#[cfg(target_os = "android")]
#[path = "mobile/keystore.rs"]
mod keystore;
#[cfg(target_os = "android")]
#[path = "mobile/network.rs"]
mod network;
#[cfg_attr(mobile, path = "mobile/hotkeys.rs")]
mod hotkeys;
mod identity;
mod jumplist;
mod lang;
mod libfile;
mod discord_drop;
#[cfg(windows)]
mod file_drop;
#[cfg(not(feature = "lite"))]
mod lmix;
mod links;
mod media;
mod mixer;
#[cfg(target_os = "linux")]
pub use mixer::label_audio;
#[cfg(all(desktop, not(feature = "lite")))]
mod plugins;
#[cfg(all(desktop, not(feature = "lite")))]
mod theme_code;
mod plex;
mod prepare;
mod profile;
mod protocol;
mod outputs;
mod offline;
#[cfg(not(feature = "lite"))]
mod podcast;
mod radio;
mod secrets;
mod servers;
#[cfg(windows)]
mod shield;
#[cfg(target_os = "linux")]
#[path = "shield_linux.rs"]
mod shield;
mod sponsor;
#[cfg(not(feature = "lite"))]
mod viz;
mod speech;
mod syncmode;
mod push;
// Lite never had the old name: nothing to move.
#[cfg(not(feature = "lite"))]
mod rename;
mod songlist;
mod tags;
mod spotify_export;
mod spotify_paste;
mod spotify_web;
mod web_reader;
mod thumbbar;
mod themes;
#[cfg_attr(mobile, path = "mobile/tray.rs")]
mod tray;
mod unplug;
#[cfg_attr(mobile, path = "mobile/update.rs")]
mod update;
mod update_saved;
mod window_bg;
#[cfg_attr(mobile, path = "mobile/window_place.rs")]
mod window_place;
mod ytm;
mod ytwatch;

use anyhow::Context;
use music_connectors::lrclib::Lrclib;
use music_connectors::oauth::Opener;
use music_connectors::ytmusic::{self, Account, Artist, Home, ListRef, YouTubeMusic, YtLyrics, valid_mood};
use music_connectors::ytweb::YouTubeWeb;
use music_core::cache::{Memo, Stats, Ttl};
use music_core::history::{Play, Pref};
use music_core::lyrics::{self, Lyrics};
use music_core::library::{Changes, Library, LibraryPlaylist, LibraryTrack, PlaylistEdit};
use music_core::matching::merge_tracks;
use music_core::musicness::Musicness;
use music_core::search::{self, Hit};
use music_core::model::{Connector, SecretStore, Source, Track};
use music_core::share::{self, Item, Shared};
use catalog_search::{store, video_search, youtube_link, yt_search};
use library_cmd::{folders, loose_files, rescan};
use library_edits::AddReport;
use listening::unix_now;
use sources::SourceStatus;
use versions::{library_rows, playable_hit, youtube_version};
use sharing::NearbyState;
use ytm_accounts::{NOT_SENT, ytm_key};
use spotify_web::{SpotifyLibraryImport, SpotifyProgress, SpotifySong};
use music_core::sync::{self as service_sync, DIRECTIONS, Direction, SyncReport, sync};
use music_player::{Command, Player, Status};
use music_shield::Shield;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::path::PathBuf;
use std::sync::atomic::{AtomicU32, Ordering};
use std::sync::{Arc, Mutex};
use std::time::Duration;
use tauri::ipc::Response;
use tauri::{Emitter, Manager, State};
use tauri_plugin_opener::OpenerExt;

/// Errors cross IPC as plain strings (full anyhow chain).
type CmdResult<T> = Result<T, String>;

fn err(e: impl Into<anyhow::Error>) -> String {
    format!("{:#}", e.into())
}

/// Google refused the session as signed out: its cookies went stale (ytm::refresh).
fn signed_out(e: &anyhow::Error) -> bool {
    e.to_string().starts_with(music_connectors::ytmusic::SIGNED_OUT)
}

/// Library settings row, this device's own: when Google's last wait ends (unix ms, `music_connectors::go_on_waiting`).
const GOOGLE_WAIT: &str = "google_wait";

/// A YouTube Music call with the picked accounts. Refused as signed out: session refreshed, then once more.
async fn with_ytm<T, F, Fut>(state: &AppState, f: F) -> anyhow::Result<T>
where
    F: Fn(Vec<YouTubeMusic>) -> Fut,
    Fut: std::future::Future<Output = anyhow::Result<T>>,
{
    match f(state.ytm_all()).await {
        Err(e) if signed_out(&e) && ytm::refresh(&state.app).await => f(state.ytm_all()).await,
        r => r,
    }
}

struct AppState {
    app: tauri::AppHandle,
    lib: Mutex<Library>,
    store: Arc<dyn SecretStore>,
    open: Opener,
    player: Player,
    shield: Arc<Shield>,
    /// Cover art / avatar cache behind the `art` URI scheme.
    art: music_connectors::art::ArtCache,
    /// Answers kept until the data under them changes.
    cache: Caches,
    /// Current nearby offer, polled by the UI.
    nearby: Arc<Mutex<NearbyState>>,
    nearby_task: Mutex<Option<tauri::async_runtime::JoinHandle<()>>>,
    /// Windows media panel and keys. None if the OS refused it.
    media: Option<media::Media>,
    /// Track last shown there (title, artist, id).
    media_last: Mutex<Option<String>>,
    /// Notification area icon. None if it couldn't be created.
    tray: Option<tray::Tray>,
    /// The artist of the song playing, and whether YouTube plays it (`media_update`): Discord's small picture.
    playing_artist: Mutex<Option<(String, bool)>>,
    /// Discord Rich Presence, for the plugins allowed to set it (idle until one does).
    discord: discord::Discord,
}

impl AppState {
    /// The library. A command that panicked while holding it (poisoned lock) must not lock every later one out: its
    /// transaction rolled back when dropped, the connection is still sound.
    fn lib(&self) -> std::sync::MutexGuard<'_, Library> {
        self.lib.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Accounts picked in Settings › Accounts (empty = main account only).
    fn ytm_picked(&self) -> Vec<Account> {
        self.lib().ytm_accounts()
    }

    /// YouTube Music, one connector per picked account. Empty = signed out. Async callers only (WebView2 cookies).
    fn ytm_all(&self) -> Vec<YouTubeMusic> {
        let Some(cookie) = ytm::session(&self.app) else { return Vec::new() };
        let picked = self.ytm_picked();
        if picked.is_empty() {
            return YouTubeMusic::new(&cookie).into_iter().collect();
        }
        picked.iter().filter_map(|a| YouTubeMusic::new(&cookie).ok().map(|y| y.as_account(a))).collect()
    }

    /// Connect Spotify is a pull: the account's direction has to allow it.
    fn spotify_takes(&self) -> CmdResult<()> {
        if self.direction("spotify").pulls() { Ok(()) } else { Err("Spotify: sync direction is Off".into()) }
    }

    /// Account's sync direction (Settings › Accounts). Keys: "spotify", "youtube:<account key>".
    fn direction(&self, key: &str) -> Direction {
        service_sync::direction(self.lib().setting(DIRECTIONS).ok().flatten().as_ref(), key)
    }

    /// Picked YouTube Music accounts that take changes made here, or why none does.
    fn ytm_senders(&self) -> CmdResult<Vec<YouTubeMusic>> {
        let all = self.ytm_all();
        if all.is_empty() {
            return Err("Sign in to YouTube Music first (Settings › Accounts)".into());
        }
        let send: Vec<_> = all.into_iter().filter(|y| self.direction(&ytm_key(y)).pushes()).collect();
        if send.is_empty() {
            return Err(NOT_SENT.into());
        }
        Ok(send)
    }

    /// First picked account: search, export.
    fn ytm(&self) -> Option<YouTubeMusic> {
        self.ytm_all().into_iter().next()
    }

    /// Searches and public pages: the first picked account, else YouTube Music's public catalog (signed out).
    fn ytm_or_public(&self) -> YouTubeMusic {
        self.ytm().unwrap_or_else(public_ytm)
    }

}

/// YouTube Music signed out: public catalog, artist pages. The host comes from `hosts` (the smoke test's mock).
fn public_ytm() -> YouTubeMusic {
    YouTubeMusic::anonymous_with_api(hosts::get().ytmusic)
}

/// Answers kept until the data under them changes (music_core::cache): library reads stamped with the library
/// version, history reads with the history version, network answers for a while.
struct Caches {
    library: Memo<(), u64>,
    playlist: Memo<i64, u64>,
    stats: Memo<(), u64>,
    /// Key: UTC offset. Stamp: library and history versions, day (seed), local hour (time-of-day mix).
    mixes: Memo<i64, (u64, u64, u64, i64, u64)>,
    youtube: Ttl<Vec<Track>>,
    /// Normal YouTube searches, as YouTube gave them (`catalog_search::as_songs`).
    videos: Ttl<Vec<music_connectors::ytweb::WebVideo>>,
    apple: Ttl<Vec<Track>>,
    /// Sign-in state: keychain and WebView2 cookies, read on every refresh otherwise.
    status: Ttl<Vec<(Source, SourceStatus)>>,
    /// YouTube Music home shelves, and the songs of the playlists / radios opened from them.
    home: Ttl<Home>,
    lists: Ttl<Vec<Track>>,
    /// Mixes' discoveries: radios of their leading songs, asked a few times a day.
    radios: Ttl<Vec<Track>>,
    artists: Ttl<Option<Artist>>,
    /// The Rich Presence's artist pages, found by name with no song to check them against (the first of that name, unchecked): NEVER
    /// read by `artist_picture` / `ytm_artist`, or a wrong same-named artist would be served as theirs (lot 51).
    presence_artists: Ttl<Option<Artist>>,
    /// Album pages from the Apple catalog (None = not in the store): change rarely.
    albums: Ttl<Option<music_connectors::itunes::Album>>,
    /// Video → may it play in an embed (oEmbed).
    embeds: Ttl<bool>,
    /// YouTube Music's pages opened in the app: a list, a search (scope, page and words), Explore and what it leads to.
    ytm_pages: Ttl<ytmusic::ListPage>,
    ytm_searches: Ttl<ytmusic::YtmSearch>,
    ytm_explore: Ttl<ytmusic::Explore>,
    ytm_moods: Ttl<Vec<ytmusic::MoodGroup>>,
    ytm_charts: Ttl<ytmusic::Charts>,
    ytm_more: Ttl<ytmusic::MorePage>,
    /// Video → its Related tab.
    ytm_related: Ttl<Vec<ytmusic::Shelf>>,
    /// The account's own: what it saved (part and page), who it follows, its listening history.
    ytm_library: Ttl<ytmusic::LibraryPage>,
    ytm_followed: Ttl<Vec<ytmusic::ArtistLink>>,
    ytm_history: Ttl<Vec<ytmusic::HistoryDay>>,
}

impl Caches {
    /// Another account, or none: what was read with the last one goes.
    fn forget_account(&self) {
        ytm_browse::ACCOUNT_CHANGES.fetch_add(1, std::sync::atomic::Ordering::Relaxed);
        self.radios.clear();
        self.youtube.clear();
        self.home.clear();
        self.lists.clear();
        self.ytm_pages.clear();
        self.ytm_searches.clear();
        self.ytm_explore.clear();
        self.ytm_moods.clear();
        self.ytm_charts.clear();
        self.ytm_more.clear();
        self.ytm_related.clear();
        self.ytm_library.clear();
        self.ytm_followed.clear();
        self.ytm_history.clear();
    }
}

impl Default for Caches {
    fn default() -> Self {
        Self {
            library: Memo::new(1),
            playlist: Memo::new(32),
            stats: Memo::new(1),
            mixes: Memo::new(4),
            youtube: Ttl::new(Duration::from_secs(30 * 60), 300),
            videos: Ttl::new(Duration::from_secs(30 * 60), 100),
            apple: Ttl::new(Duration::from_secs(30 * 60), 100),
            status: Ttl::new(Duration::from_secs(30), 1),
            home: Ttl::new(Duration::from_secs(15 * 60), 12),
            lists: Ttl::new(Duration::from_secs(15 * 60), 30),
            radios: Ttl::new(Duration::from_secs(12 * 3600), 16),
            artists: Ttl::new(Duration::from_secs(30 * 60), 32),
            presence_artists: Ttl::new(Duration::from_secs(30 * 60), 32),
            albums: Ttl::new(Duration::from_secs(24 * 3600), 64),
            embeds: Ttl::new(Duration::from_secs(24 * 3600), 2000),
            ytm_pages: Ttl::new(Duration::from_secs(15 * 60), 30),
            ytm_searches: Ttl::new(Duration::from_secs(15 * 60), 60),
            ytm_explore: Ttl::new(Duration::from_secs(6 * 3600), 1),
            ytm_moods: Ttl::new(Duration::from_secs(6 * 3600), 1),
            ytm_charts: Ttl::new(Duration::from_secs(6 * 3600), 8),
            ytm_more: Ttl::new(Duration::from_secs(6 * 3600), 60),
            ytm_related: Ttl::new(Duration::from_secs(6 * 3600), 100),
            ytm_library: Ttl::new(Duration::from_secs(15 * 60), 60),
            ytm_followed: Ttl::new(Duration::from_secs(30 * 60), 1),
            ytm_history: Ttl::new(Duration::from_secs(5 * 60), 1),
        }
    }
}

/// Cached JSON straight to the UI: no second serialization.
fn json(answer: Arc<str>) -> Response {
    Response::new(answer.to_string())
}

#[tauri::command]
async fn edit_playlist(state: State<'_, AppState>, edit: PlaylistEdit) -> CmdResult<Option<i64>> {
    state.lib().edit_playlist(edit).map_err(err)
}

#[tauri::command]
async fn load_settings(state: State<'_, AppState>) -> CmdResult<Option<serde_json::Value>> {
    state.lib().setting("ui").map_err(err)
}

#[tauri::command]
async fn save_settings(app: tauri::AppHandle, state: State<'_, AppState>, settings: serde_json::Value) -> CmdResult<()> {
    // Trust boundary: object only, bounded size (custom themes included).
    if !settings.is_object() || settings.to_string().len() > 256 * 1024 {
        return Err("Invalid settings".into());
    }
    #[cfg(desktop)]
    let channel = update::Channel::from_ui(state.lib().setting("ui").map_err(err)?.as_ref());
    // Stamped key by key: Sync Mode merges settings by their newest change.
    state.lib().save_ui_settings(&settings, music_core::library::now_ms()).map_err(err)?;
    profile::give_shared(&app, &state.lib());
    // Update channel picked: the updater looks at the new one now (saved first, it reads the setting).
    #[cfg(desktop)]
    if update::Channel::from_ui(Some(&settings)) != channel
        && let Some(updater) = app.try_state::<update::Updater>()
    {
        updater.switched(&app);
    }
    Ok(())
}

/// Plays of the last days (since = unix s, two weeks at most): Home's Your week.
#[tauri::command]
async fn recent_plays(state: State<'_, AppState>, since: i64) -> CmdResult<Vec<Play>> {
    state.lib().plays_since(since.max(unix_now() - 15 * 86_400)).map_err(err)
}

/// The History page, newest first: about `limit` plays started before `before` (unix s; none: the newest).
#[tauri::command]
async fn history_page(state: State<'_, AppState>, before: Option<i64>, limit: u32) -> CmdResult<Vec<Play>> {
    state.lib().plays_before(before, limit.min(1000)).map_err(err)
}

/// Every play since `since` (unix s, 0 = all of it), oldest first: the Stats page.
#[tauri::command]
async fn play_history(state: State<'_, AppState>, since: i64) -> CmdResult<Vec<Play>> {
    state.lib().plays_since(since.max(0)).map_err(err)
}

/// Track id → [listens, last start (unix s), rating in half stars]: Most played / Recently played / rating sorts.
#[tauri::command]
async fn play_stats(state: State<'_, AppState>) -> CmdResult<Response> {
    let lib = state.lib();
    let answer = state.cache.stats.get_or((), lib.versions.history(), || serde_json::to_string(&lib.play_stats().map_err(err)?).map_err(err))?;
    Ok(json(answer))
}

/// Settings › About: version, last update, what the updater is doing.
#[tauri::command]
fn update_status(updater: State<update::Updater>) -> update::Status {
    updater.status()
}

/// Check now (Settings › About). Runs in the background; progress comes as `update` events. The phone checks first and
/// downloads on the next ask (mobile data).
#[tauri::command]
fn update_check(app: tauri::AppHandle) {
    tauri::async_runtime::spawn(async move { app.state::<update::Updater>().check(&app, true).await });
}

/// Install the downloaded update: the app closes and starts again (UI asks when nothing plays, or the user does).
#[cfg(desktop)]
#[tauri::command]
fn update_install(app: tauri::AppHandle, updater: State<update::Updater>) -> CmdResult<()> {
    updater.install(&app)
}

/// The phone: the downloaded APK to Android's installer, which asks the user (writes the library first: async).
#[cfg(mobile)]
#[tauri::command]
async fn update_install(app: tauri::AppHandle) -> CmdResult<()> {
    app.state::<update::Updater>().install(&app)
}

#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
struct CacheStats {
    library: Stats,
    playlists: Stats,
    mixes: Stats,
    stats: Stats,
    images: Stats,
}

/// Settings › About: third-party notices shipped with the app (bundle.resources, docs/licenses.md), in the default
/// browser. Fixed path: nothing from the UI.
#[tauri::command]
fn open_licenses(app: tauri::AppHandle) -> CmdResult<()> {
    let path = app.path().resolve("third-party-licenses.html", tauri::path::BaseDirectory::Resource).map_err(err)?;
    if !path.is_file() {
        return Err(format!("{} missing", path.display()));
    }
    app.opener().open_path(path.to_string_lossy(), None::<&str>).map_err(err)
}

/// Voice search: one phrase through Windows' speech recognition (speech.rs); words so far come as "speech" events.
#[tauri::command]
async fn voice_listen(app: tauri::AppHandle) -> CmdResult<speech::Heard> {
    tauri::async_runtime::spawn_blocking(move || speech::listen(&app)).await.map_err(err)
}

#[tauri::command]
fn voice_stop() {
    speech::stop()
}

/// Interface language (Settings › Language): the tray menu and taskbar buttons follow it.
#[tauri::command]
fn set_ui_language(state: State<AppState>, lang: String) -> CmdResult<()> {
    if lang::set(&lang) {
        if let Some(tray) = &state.tray {
            tray.relabel().map_err(err)?;
        }
        thumbbar::refresh();
    }
    Ok(())
}

/// Windows settings pages the app points to when one of them blocks a feature. Fixed list.
#[tauri::command]
fn open_windows_settings(app: tauri::AppHandle, page: String) -> CmdResult<()> {
    let uri = match page.as_str() {
        "speech" => "ms-settings:privacy-speech",
        "microphone" => "ms-settings:privacy-microphone",
        _ => return Err(format!("unknown settings page {page}")),
    };
    app.opener().open_url(uri, None::<&str>).map_err(err)
}

/// Last playback (queue as track ids, position): picked up at launch if Settings › Advanced says so.
#[tauri::command]
async fn load_session(state: State<'_, AppState>) -> CmdResult<Option<serde_json::Value>> {
    state.lib().setting("session").map_err(err)
}

#[tauri::command]
async fn save_session(state: State<'_, AppState>, session: serde_json::Value) -> CmdResult<()> {
    // Trust boundary: object only, bounded (10,000 ids fit).
    if !session.is_object() || session.to_string().len() > 512 * 1024 {
        return Err("Invalid session".into());
    }
    state.lib().set_setting("session", &session).map_err(err)
}

#[derive(Serialize, ts_rs::TS)]
#[ts(export)]
struct ShieldStatus {
    enabled: bool,
    blocked: u64,
}

/// Hosts talked to today (Settings › Privacy). `utc_offset`: local time's from UTC, seconds.
#[tauri::command]
async fn net_today(utc_offset: i64) -> Vec<music_core::netlog::Contact> {
    music_core::netlog::today(utc_offset)
}

#[tauri::command]
fn shield_status(state: State<AppState>) -> ShieldStatus {
    ShieldStatus { enabled: state.shield.enabled.load(Ordering::Relaxed), blocked: state.shield.blocked() }
}

/// Network part switches live; player script part on next launch.
#[tauri::command]
fn set_shield(state: State<AppState>, enabled: bool) {
    state.shield.enabled.store(enabled, Ordering::Relaxed);
    #[cfg(target_os = "linux")]
    shield::refresh(&state.app, &state.shield);
}

#[derive(Serialize, ts_rs::TS)]
#[ts(export)]
struct SystemAccent {
    /// For light themes (Windows AccentDark1, as WinUI uses it).
    light: String,
    /// For dark themes (AccentLight2).
    dark: String,
}

/// Windows accent color. None off Windows or on error (theme accent used).
#[tauri::command]
fn system_accent() -> Option<SystemAccent> {
    #[cfg(windows)]
    {
        use windows::UI::ViewManagement::{UIColorType, UISettings};
        let ui = UISettings::new().ok()?;
        let hex = |t| ui.GetColorValue(t).ok().map(|c| format!("#{:02X}{:02X}{:02X}", c.R, c.G, c.B));
        Some(SystemAccent { light: hex(UIColorType::AccentDark1)?, dark: hex(UIColorType::AccentLight2)? })
    }
    #[cfg(not(windows))]
    None
}

#[tauri::command]
fn restart_app(app: tauri::AppHandle) {
    crate::diag::closing();
    window_place::save(&app);
    app.restart()
}

/// Opens at sign-in. None off Windows (setting hidden).
#[tauri::command]
fn autostart() -> Option<bool> {
    autostart::get()
}

#[tauri::command]
fn set_autostart(on: bool) -> CmdResult<()> {
    autostart::set(on).map_err(err)
}

/// Songs of an artist the interface knows, to check a page against: at most 20, each trimmed and bounded (free text from the front end).
pub(crate) fn song_titles(titles: Option<Vec<String>>) -> Vec<String> {
    titles.unwrap_or_default().into_iter().map(|t| t.trim().chars().take(200).collect::<String>()).filter(|t| !t.is_empty()).take(20).collect()
}

/// An artist's picture for the big title (the owner's choice 2026-11-11): the artist page's own kept picture, else
/// YouTube Music asked once for a song it plays (`ask`), one artist at a time, never during an import, nothing for
/// 15 minutes after a refusal, a miss not asked again for 6 hours. Square art URL; None: not known, or not now.
#[tauri::command]
async fn artist_picture(state: State<'_, AppState>, name: String, ask: bool, titles: Option<Vec<String>>, video: Option<String>) -> CmdResult<Option<String>> {
    static ONE_AT_A_TIME: tokio::sync::Mutex<()> = tokio::sync::Mutex::const_new(());
    static LOOKED: std::sync::LazyLock<Mutex<music_core::searchpace::Looked>> = std::sync::LazyLock::new(Default::default);
    let name = name.trim().to_string();
    if name.is_empty() || name.chars().count() > 200 {
        return Err("Invalid artist".into());
    }
    let key = name.to_lowercase();
    let art = |page: &Option<music_connectors::ytmusic::Artist>| page.as_ref().and_then(|a| a.art.as_deref()).map(music_connectors::discord::square);
    if let Some(hit) = state.cache.artists.get(&key) {
        return Ok(art(&hit));
    }
    if !ask || links::importing() {
        return Ok(None);
    }
    let _turn = ONE_AT_A_TIME.lock().await;
    // Another call may have found it while this one waited.
    if let Some(hit) = state.cache.artists.get(&key) {
        return Ok(art(&hit));
    }
    if !LOOKED.lock().unwrap().may_ask(&key, std::time::Instant::now()) {
        return Ok(None);
    }
    match ytm_browse::artist_page_for(&state, &name, &song_titles(titles), video).await {
        Ok(page) => Ok(art(&state.cache.artists.put(&key, page))),
        Err(e) => {
            let now = std::time::Instant::now();
            if music_connectors::refused(&err(e)) { LOOKED.lock().unwrap().refused(now) } else { LOOKED.lock().unwrap().missed(&key, now) }
            Ok(None)
        }
    }
}

/// A new player is about to start (songs overlapping): window hidden, page held `visible` until the music moves.
#[tauri::command]
fn hold_page(app: tauri::AppHandle) {
    background::hold(&app);
}

/// Tray and Windows media panel. Same track as last call: play state and timeline only (cover not fetched again).
/// Cover: local file's own (track_id), else `art` URL through the cache. `wanted`: the user expects music, sound or not
/// at this instant (`background.rs`). `turn`: async commands may swap, one that a newer overtook says nothing any more.
#[tauri::command]
async fn media_update(app: tauri::AppHandle, state: State<'_, AppState>, now: Option<media::NowPlaying>, track_id: Option<i64>, art: Option<String>, wanted: bool, turn: u32) -> CmdResult<()> {
    static LAST_TURN: AtomicU32 = AtomicU32::new(0);
    if LAST_TURN.try_update(Ordering::Relaxed, Ordering::Relaxed, |last| media::newer(last, turn).then_some(turn)).is_err() {
        return Ok(());
    }
    remote::set_now(now.as_ref(), track_id, art.as_deref());
    let playing_artist = now.as_ref().map(|n| (n.artist.clone(), n.youtube));
    // Another artist: a Discord presence that got here first may be waiting for their picture.
    if std::mem::replace(&mut *state.playing_artist.lock().unwrap(), playing_artist.clone()) != playing_artist {
        discord::fill_picture(&app);
    }
    let playing = now.as_ref().is_some_and(|n| n.playing);
    // `wanted`, not `playing`: a sample (a blind test's song) plays with nothing shown.
    #[cfg(windows)]
    mixer::set_playing(wanted);
    background::set_wanted(wanted);
    background::played(&app, playing, now.as_ref().map_or(0, |n| n.position_ms));
    thumbbar::set_playing(now.as_ref().is_some_and(|n| n.asked));
    if let Some(tray) = &state.tray {
        tray.update(now.as_ref()).map_err(err)?;
    }
    let Some(media) = &state.media else { return Ok(()) };
    let key = now.as_ref().map(|n| format!("{track_id:?}\n{}\n{}", n.title, n.artist));
    let same = { std::mem::replace(&mut *state.media_last.lock().unwrap(), key.clone()) == key };
    match &now {
        Some(n) if same => media.set_state(n).map_err(err),
        _ => {
            let mut cover = None;
            if now.is_some() {
                if let Some(id) = track_id {
                    cover = art::local(&state.app, id).await;
                }
                if cover.is_none()
                    && let Some(url) = &art
                {
                    cover = art::remote(&state.app, url, None).await;
                }
            }
            // Track changed while cover loaded: newer call wins.
            if *state.media_last.lock().unwrap() != key {
                return Ok(());
            }
            media.update(now.as_ref(), cover.as_ref().map(|(b, _)| b.as_slice())).map_err(err)
        }
    }
}

/// Global shortcuts from Settings › Shortcuts. Returns the actions the OS refused.
#[tauri::command]
fn set_global_shortcuts(app: tauri::AppHandle, list: Vec<hotkeys::Entry>) -> Vec<String> {
    hotkeys::set(&app, &list)
}

/// Blocked embed (101 / 150): the video from YouTube's watch page, over the video slot.
#[tauri::command]
async fn ytwatch_open(state: State<'_, AppState>, video: String, start: f64, rect: Option<ytwatch::Rect>) -> CmdResult<()> {
    ytwatch::open(&state.app, &video, start, rect, state.shield.clone()).map_err(err)
}

/// None = hidden (cover mode), still playing.
#[tauri::command]
async fn ytwatch_place(state: State<'_, AppState>, rect: Option<ytwatch::Rect>) -> CmdResult<()> {
    ytwatch::place(&state.app, rect).map_err(err)
}

#[tauri::command]
async fn ytwatch_cmd(state: State<'_, AppState>, cmd: ytwatch::Cmd) -> CmdResult<()> {
    ytwatch::command(&state.app, cmd).map_err(err)
}

#[tauri::command]
async fn ytwatch_close(state: State<'_, AppState>) -> CmdResult<()> {
    ytwatch::close(&state.app).map_err(err)
}

/// Live processing of what the native engine plays (local files, previews): Volume normalisation, and later the Live Editor.
#[tauri::command]
fn player_live(state: State<AppState>, settings: music_player::LiveSettings) {
    state.player.set_live(settings);
}

/// What the native engine plays, as heard (meters, cover animation).
#[tauri::command]
fn player_levels(state: State<AppState>) -> music_player::Levels {
    state.player.levels()
}

#[tauri::command]
fn player(state: State<AppState>, cmd: Command) {
    state.player.send(cmd)
}

#[tauri::command]
fn player_status(state: State<AppState>) -> Status {
    state.player.status()
}

/// Error box before any window exists (startup), then the app quits. `{detail}` in the words = `detail`. Kept in the
/// diagnostics log too, in English (when it runs yet).
fn stop_with(words: &'static str, detail: &str) -> ! {
    diag::error("startup", "stopped before the window opened", &words.replace("{detail}", detail));
    diag::flush();
    #[cfg(windows)]
    {
        use windows::Win32::UI::WindowsAndMessaging::{MB_ICONERROR, MB_OK, MessageBoxW};
        use windows::core::HSTRING;
        // SAFETY: plain modal box, no owner window, strings live through the call.
        unsafe {
            MessageBoxW(None, &HSTRING::from(lang::tr(words).replace("{detail}", detail)), &HSTRING::from(identity::PRODUCT), MB_OK | MB_ICONERROR);
        }
    }
    std::process::exit(1);
}

/// The commands, refused while the open profile waits for its code (`profile`).
fn unless_locked(commands: impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static) -> impl Fn(tauri::ipc::Invoke) -> bool + Send + Sync + 'static {
    move |invoke| {
        // Asked as the interface comes up (App.tsx). Under a code only the lock screen shows: any of its commands.
        #[cfg(desktop)]
        if webview_watch::coming_up() && invoke.message.webview_ref().label() == "main" && (invoke.message.command() == "update_status" || profile::refuses(invoke.message.webview_ref().app_handle(), "update_status")) {
            webview_watch::came_up();
        }
        if profile::refuses(invoke.message.webview_ref().app_handle(), invoke.message.command()) {
            invoke.resolver.reject("This profile is locked");
            return true;
        }
        commands(invoke)
    }
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let context = tauri::generate_context!();
    // First: who runs decides what may touch the PC outside the app's own folders (identity.rs).
    identity::init(&context.config().identifier);
    #[cfg(desktop)]
    lang::start(None);
    // Started from a Jump List entry: kept until the interface asks.
    #[cfg(desktop)]
    jumplist::note(&std::env::args().collect::<Vec<_>>());
    // Before anything opens the app's folders (window place, WebView2, library): Music App's move to Legato's name.
    #[cfg(not(feature = "lite"))]
    if let Err(e) = rename::migrate(&context.config().identifier) {
        stop_with("Legato can't move your library and settings to its new folder ({detail}). Close Music App if it still runs, then start Legato again.", &e.to_string());
    }
    let builder = tauri::Builder::default();
    // First: a second launch shows this one (from the tray too) instead of starting again. Desktop only, like updates,
    // the window's saved place and global keys.
    #[cfg(desktop)]
    let builder = builder
        .plugin(tauri_plugin_single_instance::init(|app, argv, _| {
            // Another profile asked for: the app starts again on it.
            if let Some(id) = music_core::profiles::asked_by(&argv) {
                profile::asked_while_running(app, id);
            }
            background::show(app);
            // From the Jump List: the interface takes it (jumplist.rs).
            if jumplist::note(&argv) {
                let _ = app.emit_to("main", "jump", ());
            }
            // From the `legato://` link type (the share page's Open in Legato): the interface takes it.
            if protocol::note(&argv) {
                let _ = app.emit_to("main", "link", ());
            }
        }))
        .plugin(tauri_plugin_updater::Builder::new().build())
        .plugin(window_place::plugin())
        .plugin(hotkeys::plugin());
    // A reload of the interface forgets its channels: the visualizer's worker stops with it (viz.rs).
    #[cfg(not(feature = "lite"))]
    let builder = builder.on_page_load(|webview, payload| {
        if webview.label() == "main" && payload.event() == tauri::webview::PageLoadEvent::Started {
            viz::stop();
        }
    });
    builder
        .plugin(tauri_plugin_opener::init())
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol("art", |ctx, req, responder| {
            // Third-party pages the app opens (YouTube, Exportify, Google's sign-in) never read local covers or the user's pictures.
            if !art::ours(ctx.webview_label()) {
                return responder.respond(art::refused());
            }
            let app = ctx.app_handle().clone();
            tauri::async_runtime::spawn(async move { responder.respond(art::respond(app, req).await) });
        })
        .setup(|app| {
            autostart::follow();
            protocol::register();
            protocol::note(&std::env::args().collect::<Vec<_>>());
            let root = profile::root(app.handle())?;
            std::fs::create_dir_all(&root)?;
            // Before anything that can fail: later steps log, and a panic from here on lands in the diagnostics log.
            diag::init(&root, &app.package_info().version.to_string());
            #[cfg(all(desktop, not(feature = "lite")))]
            theme_code::note_start();
            // Before the library, the keychain and any web view: whose they are.
            let opened = profile::choose(app.handle(), &std::env::args().collect::<Vec<_>>())?;
            let handle = app.handle().clone();
            let open: Opener = Arc::new(move |url: &str| handle.opener().open_url(url, None::<&str>).map_err(Into::into));
            let lib = match Library::open(&opened.library) {
                Ok(lib) => lib,
                // Newer app's library: say so and stop, never write into it.
                Err(e) => match e.downcast_ref::<music_core::library::NewerLibrary>() {
                    Some(newer) => stop_with("This library was made by a newer version of Legato (schema {detail}). Update the app.", &newer.0.to_string()),
                    // Damaged file (the copy before a migration fails too): say where it is rather than vanish.
                    None => stop_with("Legato can't open its library. Copies made before updates and each day sit next to it (library-before-v*.db, library-daily.db).\n\n{detail}", &format!("{}\n{e:#}", opened.library.display())),
                },
            };
            // The look and sound the profiles share, before anything reads this one's settings.
            profile::take_shared(app.handle(), &lib);
            // Daily copy of the library, off the startup path (best effort: a full disk mustn't stop the app).
            let db_path = opened.library.clone();
            std::thread::spawn(move || {
                let _ = music_core::library::keep_daily_copy(&db_path);
            });
            let ui = lib.setting("ui").ok().flatten();
            #[cfg(desktop)]
            lang::start(ui.as_ref());
            let shield_on = ui.as_ref().and_then(|s| s.get("shield")?.as_bool()).unwrap_or(true);
            // Starts with built-in rules; cached / fresh lists swapped in below without blocking startup.
            let shield = Arc::new(Shield::new("", shield_on));

            // The title by hand: an overlay can't patch one entry of the `windows` array.
            let mut window = profile::main_window(app.handle())?.title(identity::PRODUCT);
            if let Some((r, g, b)) = window_bg::parse(&window_bg::resolve(ui.as_ref(), window_bg::system_dark())) {
                window = window.background_color(tauri::window::Color(r, g, b, 255));
            }
            if shield_on {
                window = window.initialization_script_for_all_frames(music_shield::YOUTUBE_SCRIPT);
            }
            window = window.initialization_script_for_all_frames(music_shield::BARE_SCRIPT);
            window = window.initialization_script_for_all_frames(music_shield::REFUSED_SCRIPT);
            window = window.initialization_script_for_all_frames(music_shield::LIVE_SCRIPT);
            // The page takes the window's drops itself (file_drop.rs); a dropped file never replaces it.
            #[cfg(windows)]
            {
                window = window.disable_drag_drop_handler().on_navigation(|url| url.scheme() != "file");
            }
            let window = window.build()?;
            // Close = back to the tray (setting closeToTray, on by default); Quit in the tray menu really quits.
            let handle = app.handle().clone();
            window.on_window_event(move |e| {
                if let tauri::WindowEvent::CloseRequested { api, .. } = e {
                    if background::quitting() {
                        return;
                    }
                    api.prevent_close();
                    let setting = handle.try_state::<AppState>().and_then(|s| s.lib().setting("ui").ok().flatten()).and_then(|u| u.get("closeToTray")?.as_bool());
                    if desktop::closes_to_tray(setting, tray::host_seen()) { background::hide(&handle) } else { background::quit(&handle) }
                }
            });
            background::spawn_sleeper(app.handle().clone());
            // The alarm rings from the tray too.
            alarm::spawn(app.handle().clone());
            // Volume mixer: YouTube's WebView2 sound listed as Legato.
            #[cfg(windows)]
            mixer::spawn();
            // Headphones unplugged, Bluetooth off: the interface pauses.
            #[cfg(windows)]
            unplug::spawn(app.handle().clone());
            #[cfg(any(windows, target_os = "linux"))]
            shield::install(window.as_ref(), shield.clone())?;
            // A web process that dies: logged, the page loaded again; WebView2's dead browser = app restarted.
            #[cfg(any(windows, target_os = "linux"))]
            let _ = webview_watch::install(app.handle(), window.as_ref());
            #[cfg(windows)]
            shield::browser_keys_off(window.as_ref())?;
            #[cfg(windows)]
            file_drop::install(window.as_ref())?;
            let media = media::Media::install(&window).ok();
            // Previous / Play / Next under the taskbar thumbnail.
            let _ = thumbbar::install(&window);
            let tray = tray::Tray::install(app.handle()).ok();
            // Created hidden: shown once back where it was closed. Updated from the tray: stays there.
            #[cfg(mobile)]
            window.show()?;
            #[cfg(desktop)]
            if update::back_to_tray(&lib, &app.package_info().version.to_string()) {
                background::hide_until_playing(app.handle());
            } else {
                window_place::restore(&window).or_else(|_| window.show())?;
            }

            let lists = root.join("shield");
            let fresh = shield.clone();
            #[cfg(target_os = "linux")]
            let shielded_app = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let cached = music_shield::cached_lists(&lists);
                if !cached.is_empty() {
                    fresh.reload(&cached);
                }
                // WebKitGTK's views take the rules up front, the built-in ones at least.
                #[cfg(target_os = "linux")]
                shield::rules_changed(&shielded_app, &fresh, &lists, &cached);
                if music_shield::lists_stale(&lists) && let Ok(text) = music_shield::download_lists(&music_connectors::http(), &lists).await {
                    fresh.reload(&text);
                    #[cfg(target_os = "linux")]
                    shield::rules_changed(&shielded_app, &fresh, &lists, &text);
                }
            });

            // Google session kept fresh like a browser that visits YouTube now and then: soon after launch, then twice a day.
            let google = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                tokio::time::sleep(Duration::from_secs(90)).await;
                loop {
                    ytm::refresh(&google).await;
                    tokio::time::sleep(Duration::from_secs(12 * 3600)).await;
                }
            });

            app.manage(AppState { app: app.handle().clone(), lib: Mutex::new(lib), store: profile::secrets(app.handle(), &root), open, player: Player::spawn(), shield, art: music_connectors::art::ArtCache::new(root.join("art"), storage::DEFAULT_ART_CAP_MB << 20), cache: Caches::default(), nearby: Arc::new(Mutex::new(NearbyState::Idle)), nearby_task: Mutex::default(), media, media_last: Mutex::default(), tray, playing_artist: Mutex::default(), discord: discord::Discord::spawn() });
            // Google refused shortly before the last close: its wait goes on.
            let handle = app.handle().clone();
            let until = app.state::<AppState>().lib().setting_as(GOOGLE_WAIT).unwrap_or(0);
            music_connectors::go_on_waiting(until, move |until| {
                if let Err(e) = handle.state::<AppState>().lib().set_setting_as(GOOGLE_WAIT, &until) {
                    diag::warn("youtube", "Google's wait couldn't be written down", &format!("{e:#}"));
                }
            });
            // The output device picked in the player menu.
            outputs::apply(&app.state::<AppState>());
            // Reads the library's settings: after AppState.
            app.manage(update::Updater::new(app.handle()));
            app.manage(syncmode::SyncMode::default());
            app.manage(devices::Devices::default());
            app.manage(filesend::FileSend::default());
            app.manage(rooms::Rooms::default());
            app.manage(lastfm::Pending::default());
            app.manage(listenbrainz::Pending::default());
            // Keychain read off the main thread; the engine learns the way to server songs.
            let handle = app.handle().clone();
            tauri::async_runtime::spawn_blocking(move || {
                servers::start(&handle);
                radio::start(&handle);
            });
            #[cfg(all(desktop, not(feature = "lite")))]
            app.manage(plugins::Plugins::default());
            let dirs = folders(&app.state::<AppState>().lib());
            folders::watch(app.handle(), &dirs);
            // Plugins, update and Sync Mode rounds: when the UI says ready, or after a few seconds.
            deferred::arm(app.handle());
            #[cfg(desktop)]
            webview_watch::watch_for_blank(app.handle());
            Ok(())
        })
        .invoke_handler(unless_locked(tauri::generate_handler![
            deferred::app_ready,
            sources::sources_status,
            sources::remove_spotify_imports,
            sources::spotify_key_retire,
            sources::sync_all,
            sources::ytm_import,
            library_cmd::library,
            library_cmd::library_changes,
            library_cmd::playlist_tracks,
            library_cmd::add_link,
            library_cmd::local_folders,
            library_cmd::cover_layouts,
            library_cmd::set_cover_layout,
            library_cmd::set_local_folders,
            library_cmd::count_songs,
            library_cmd::picked_folder,
            library_cmd::rescan_local,
            player,
            player_status,
            edit_playlist,
            recent_plays,
            play_history,
            history_page,
            load_settings,
            save_settings,
            shield_status,
            set_shield,
            net_today,
            system_accent,
            restart_app,
            autostart,
            set_autostart,
            hold_page,
            media_update,
            load_session,
            save_session,
            play_stats,
            open_licenses,
            update_status,
            update_check,
            update_install,
            artist_picture,
            set_global_shortcuts,
            player_live,
            player_levels,
            voice_listen,
            voice_stop,
            open_windows_settings,
            set_ui_language,
            ytwatch_open,
            ytwatch_place,
            ytwatch_cmd,
            ytwatch_close,
            catalog_search::search_catalogs,
            catalog_search::search_suggestions,
            versions::add_track,
            versions::pick_version,
            versions::backfill_art,
            versions::find_versions,
            versions::play_preview,
            versions::alternative_videos,
            versions::embed_refused,
            versions::resolve_track,
            sharing::share_playlist,
            sharing::song_code,
            sharing::share_preview,
            sharing::share_song,
            sharing::share_read_image,
            sharing::share_import,
            sharing::nearby_send,
            sharing::nearby_status,
            sharing::nearby_stop,
            sharing::nearby_receive,
            listening::record_play,
            listening::mixes,
            listening::taste_signals,
            listening::block_find,
            listening::artist_path,
            library_edits::set_track_pref,
            library_edits::set_rating,
            library_edits::set_music,
            library_edits::set_explicit,
            library_edits::clear_history,
            library_edits::export_youtube,
            library_edits::add_to_youtube,
            library_edits::remove_from_playlist,
            library_edits::remove_from_library,
            library_edits::merge_duplicates,
            spotify_cmd::ytm_sign_in,
            spotify_cmd::spotify_web_open,
            spotify_cmd::spotify_web_status,
            spotify_cmd::spotify_web_sign_out,
            spotify_cmd::import_spotify_link,
            ytm_accounts::ytm_sign_out,
            ytm_accounts::ytm_accounts,
            ytm_accounts::set_ytm_accounts,
            ytm_accounts::sync_directions,
            ytm_accounts::set_sync_direction,
            links::import_link,
            links::import_link_stop,
            links::spotify_song,
            links::not_found,
            links::not_found_search,
            links::find_now,
            spotify_web::spotify_lists,
            spotify_web::spotify_import,
            spotify_web::spotify_web_close,
            spotify_export::spotify_export_open,
            spotify_export::spotify_export_close,
            spotify_export::spotify_export_file,
            spotify_export::spotify_export_import,
            spotify_paste::import_spotify_tracks,
            apple_web::apple_web_open,
            apple_web::apple_web_status,
            apple_web::apple_lists,
            apple_web::apple_import,
            apple_web::apple_web_close,
            folders::add_dropped,
            health::library_health,
            desktop::desktop_support,
            #[cfg(desktop)] profile::profile_switch,
            #[cfg(desktop)] profile::profile_list,
            #[cfg(desktop)] profile::profile_add,
            #[cfg(desktop)] profile::profile_edit,
            #[cfg(desktop)] profile::profile_code,
            #[cfg(desktop)] profile::profile_unlock,
            #[cfg(desktop)] profile::profile_remove,
            #[cfg(not(feature = "lite"))] remote::remote_start,
            #[cfg(not(feature = "lite"))] remote::remote_stop,
            #[cfg(not(feature = "lite"))] remote::remote_queue,
            #[cfg(not(feature = "lite"))] remote::overlay_start,
            #[cfg(not(feature = "lite"))] remote::overlay_stop,
            #[cfg(not(feature = "lite"))] remote::overlay_bars,
            pictures::save_cover,
            pictures::export_cover,
            pictures::save_picture,
            storage::cache_stats,
            storage::art_cache_size,
            storage::set_art_cache_cap,
            storage::clear_art_cache,
            storage::storage,
            storage::clear_storage,
            ytm_browse::ytm_home,
            ytm_browse::ytm_list,
            ytm_browse::ytm_artist,
            ytm_browse::ytm_channel,
            ytm_explore::ytm_explore,
            ytm_explore::ytm_moods,
            ytm_explore::ytm_charts,
            ytm_explore::ytm_more,
            ytm_follow::ytm_follow,
            ytm_follow::ytm_followed,
            ytm_history::ytm_history,
            ytm_library::ytm_library,
            ytm_page::ytm_page,
            ytm_page::ytm_save,
            ytm_playlist::ytm_playlist_details,
            ytm_playlist::ytm_playlist_save,
            ytm_playlist::ytm_playlist_create,
            ytm_related::ytm_related,
            ytm_search::ytm_search,
            ytm_browse::album_info,
            #[cfg(all(desktop, not(feature = "lite")))] discord_login::discord_login_status,
            #[cfg(all(desktop, not(feature = "lite")))] discord_login::discord_login_connect,
            #[cfg(all(desktop, not(feature = "lite")))] discord_login::discord_login_disconnect,
            discover::new_releases,
            discover::artist_links,
            discover::song_credits,
            discover::artist_bio,
            editor::player_effects,
            #[cfg(not(feature = "lite"))] editor::export_edit,
            #[cfg(not(feature = "lite"))] editor::export_stop,
            #[cfg(not(feature = "lite"))] editor::edits,
            #[cfg(not(feature = "lite"))] editor::save_edit,
            #[cfg(not(feature = "lite"))] editor::delete_edit,
            #[cfg(not(feature = "lite"))] editor::activate_edit,
            #[cfg(not(feature = "lite"))] editor::edit_draft,
            #[cfg(not(feature = "lite"))] editor::save_edit_draft,
            #[cfg(not(feature = "lite"))] viz::viz_start,
            #[cfg(not(feature = "lite"))] viz::viz_page,
            #[cfg(not(feature = "lite"))] viz::viz_stop,
            #[cfg(not(feature = "lite"))] viz::viz_stats,
            prepare::local_prepare,
            prepare::song_ends,
            prepare::local_waveform,
            prepare::keep_loudness,
            prepare::loudness_scan,
            sponsor::sponsor_segments,
            #[cfg(not(feature = "lite"))] detector::detector_status,
            #[cfg(not(feature = "lite"))] detector::set_detector_token,
            #[cfg(not(feature = "lite"))] detector::detect_song,
            #[cfg(not(feature = "lite"))] detector::detect_stop,
            lastfm::lastfm_status,
            lastfm::lastfm_connect,
            lastfm::lastfm_disconnect,
            lastfm::lastfm_now_playing,
            lastfm::lastfm_scrobble,
            lastfm::lastfm_discoveries,
            listenbrainz::listenbrainz_status,
            listenbrainz::listenbrainz_connect,
            listenbrainz::listenbrainz_disconnect,
            listenbrainz::listenbrainz_now_playing,
            listenbrainz::listenbrainz_submit,
            servers::server_status,
            servers::server_exposure,
            servers::server_sign_in,
            servers::server_sign_out,
            servers::server_sync,
            servers::server_star,
            servers::server_scrobble,
            servers::server_playlist_add,
            servers::server_playlist_create,
            servers::server_playlist_remove,
            servers::server_playlist_rename,
            offline::offline_estimate,
            offline::offline_sync,
            offline::offline_status,
            plex::plex_sign_in,
            plex::plex_wait,
            plex::plex_cancel,
            plex::plex_pick,
            lyrics_cmd::lyrics,
            lyrics_cmd::file_lyrics,
            lyrics_cmd::translate_lyrics,
            lyrics_cmd::lyrics_choices,
            lyrics_cmd::lyrics_pick,
            lyrics_cmd::search_lyrics,
            lyrics_cmd::lyrics_backfill,
            alarm::set_alarm,
            bookmarks::add_bookmark,
            bookmarks::bookmarks,
            bookmarks::delete_bookmark,
            jumplist::jump_pending,
            jumplist::set_jump_list,
            protocol::link_pending,
            discord_drop::discord_take,
            #[cfg(not(feature = "lite"))] lmix::lmix_read,
            #[cfg(not(feature = "lite"))] lmix::lmix_write,
            #[cfg(not(feature = "lite"))] lmix::lmix_link,
            #[cfg(not(feature = "lite"))] lmix::lmix_from_link,
            radio::radio_search,
            radio::radio_suggest,
            radio::radio_kept,
            radio::radio_keep,
            #[cfg(not(feature = "lite"))] podcast::podcast_feed,
            #[cfg(not(feature = "lite"))] podcast::podcast_kept,
            #[cfg(not(feature = "lite"))] podcast::podcast_keep,
            #[cfg(not(feature = "lite"))] podcast::podcast_import,
            #[cfg(not(feature = "lite"))] podcast::podcast_export,
            tempo::tempo_scan,
            cast::cast_scan,
            cast::cast_play,
            cast::cast_control,
            cast::cast_status,
            cast::cast_volume,
            outputs::output_devices,
            outputs::set_output_device,
            embed_relay::embed_host,
            syncmode::sync_status,
            syncmode::sync_probe,
            syncmode::sync_setup,
            syncmode::sync_stop,
            syncmode::sync_now,
            syncmode::sync_dismiss,
            syncmode::sync_pickup,
            devices::devices_status,
            devices::devices_network,
            devices::devices_auto,
            devices::device_offer,
            devices::device_offer_stop,
            devices::device_pair,
            devices::device_sync,
            devices::device_forget,
            devices::devices_wake,
            filesend::files_send,
            filesend::files_answer,
            filesend::files_cancel,
            filesend::files_folder,
            #[cfg(not(feature = "lite"))] rooms::room_status,
            #[cfg(not(feature = "lite"))] rooms::room_start,
            #[cfg(not(feature = "lite"))] rooms::room_end,
            #[cfg(all(desktop, not(feature = "lite")))] rooms::room_open_internet,
            #[cfg(not(feature = "lite"))] rooms::room_host_now,
            #[cfg(not(feature = "lite"))] rooms::room_host_next,
            #[cfg(not(feature = "lite"))] rooms::room_react,
            #[cfg(not(feature = "lite"))] rooms::rooms_nearby,
            #[cfg(not(feature = "lite"))] rooms::room_join,
            #[cfg(not(feature = "lite"))] rooms::room_leave,
            #[cfg(not(feature = "lite"))] rooms::room_resolve,
            #[cfg(all(desktop, not(feature = "lite")))] plugins::plugins_list,
            #[cfg(all(desktop, not(feature = "lite")))] plugins::plugin_inspect,
            #[cfg(all(desktop, not(feature = "lite")))] plugins::plugin_install,
            #[cfg(all(desktop, not(feature = "lite")))] plugins::plugin_adopt_discord,
            #[cfg(all(desktop, not(feature = "lite")))] plugins::plugin_set,
            #[cfg(all(desktop, not(feature = "lite")))] plugins::plugin_uninstall,
            #[cfg(all(desktop, not(feature = "lite")))] plugins::plugin_reset,
            #[cfg(all(desktop, not(feature = "lite")))] plugins::plugin_reply,
            #[cfg(all(desktop, not(feature = "lite")))] plugins::plugin_event,
            #[cfg(all(desktop, not(feature = "lite")))] plugins::plugin_quiz,
            #[cfg(all(desktop, not(feature = "lite")))] plugins::plugin_input,
            #[cfg(all(desktop, not(feature = "lite")))] plugins::plugin_frame,
            #[cfg(all(desktop, not(feature = "lite")))] plugins::plugin_log,
            #[cfg(all(desktop, not(feature = "lite")))] theme_code::theme_code_review,
            #[cfg(all(desktop, not(feature = "lite")))] theme_code::theme_code_allow,
            #[cfg(all(desktop, not(feature = "lite")))] theme_code::theme_code_forget,
            #[cfg(all(desktop, not(feature = "lite")))] theme_code::theme_code_start,
            #[cfg(all(desktop, not(feature = "lite")))] theme_code::theme_code_stop,
            #[cfg(all(desktop, not(feature = "lite")))] theme_code::theme_code_running,
            #[cfg(all(desktop, not(feature = "lite")))] theme_code::theme_code_event,
            themes::save_background,
            themes::forget_background,
            themes::export_theme,
            themes::import_theme,
            themes::read_preset,
            themes::write_preset,
            tags::edit_tags,
            tags::picked_cover,
            tags::read_tags,
            tags::track_chapters,
            tags::youtube_chapters,
            tags::video_songs,
            tags::write_lyrics,
            tags::song_releases,
            songlist::import_song_list,
            songlist::export_playlist_file,
            backup::library_backup,
            backup::library_restore,
            backup::library_merge_backup,
            libfile::library_file_lists,
            libfile::library_file_import,
            picked::picked_in,
            picked::picked_temp,
            picked::picked_out,
            #[cfg(desktop)] pip::pip,
            diag::diag_log,
            diag::diag_report,
            diag::diag_save,
        ]))
        .build(context)
        .expect("error while running tauri application")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::Exit) {
                devices::leave(app);
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    /// Lot 51: the Rich Presence looks an artist up by name with no songs to check it, so its page must never be what `artist_picture`
    /// and `ytm_artist` read (a wrong same-named artist's picture and songs).
    #[test]
    fn an_unchecked_presence_page_is_invisible_to_the_checked_lookups() {
        let c = Caches::default();
        let page = Artist { name: "Strano".into(), art: Some("https://x/y".into()), ..Default::default() };
        for key in ["strano", "", "a|b", "STRANO".to_lowercase().as_str()] {
            c.presence_artists.put(key, Some(page.clone()));
            assert!(c.artists.get(key).is_none(), "{key:?}");
            assert!(c.presence_artists.get(key).is_some());
        }
        // The other way round is allowed: a checked page may serve the presence.
        c.artists.put("other", Some(page));
        assert!(c.presence_artists.get("other").is_none() && c.artists.get("other").is_some());
    }

    #[test]
    fn another_account_finds_nothing_of_the_last_one() {
        fn fill<'a, V>(cache: &'a Ttl<V>, value: V) -> Box<dyn Fn() -> bool + 'a> {
            cache.put("key", value);
            Box::new(|| cache.get("key").is_some())
        }
        let c = Caches::default();
        let private = [
            fill(&c.youtube, vec![]),
            fill(&c.home, Home { shelves: vec![], moods: vec![] }),
            fill(&c.lists, vec![]),
            fill(&c.radios, vec![]),
            fill(&c.ytm_pages, ytmusic::ListPage::default()),
            fill(&c.ytm_searches, ytmusic::YtmSearch { top: None, sections: vec![], corrected: None, next: None }),
            fill(&c.ytm_explore, ytmusic::Explore { shelves: vec![] }),
            fill(&c.ytm_moods, vec![]),
            fill(&c.ytm_charts, ytmusic::Charts { country: "ZZ".into(), countries: vec![], shelves: vec![] }),
            fill(&c.ytm_more, ytmusic::MorePage { shelves: vec![], next: None }),
            fill(&c.ytm_related, vec![]),
            fill(&c.ytm_library, ytmusic::LibraryPage { items: vec![], next: None }),
            fill(&c.ytm_followed, vec![]),
            fill(&c.ytm_history, vec![]),
        ];
        // Asked without the account.
        let public = [fill(&c.artists, None), fill(&c.albums, None)];
        assert!(private.iter().chain(&public).all(|kept| kept()));
        c.forget_account();
        assert_eq!(private.iter().position(|kept| kept()), None);
        assert!(public.iter().all(|kept| kept()));
        // An answer on its way meanwhile is the last account's: dropped, the next one is the new account's.
        let asked = |changes: bool| {
            let ask = async {
                if changes {
                    c.forget_account();
                }
                Ok(1)
            };
            tauri::async_runtime::block_on(ytm_browse::ask_quietly(ask))
        };
        assert!(asked(true).unwrap_err().contains("account changed"));
        assert_eq!(asked(false), Ok(1));
    }

    use crate::versions::checked_hit;

    /// CLAUDE.md: a sync command runs on the window's thread, so one that locks the library freezes the app (a sync
    /// holding it, a slow disk). Every command file scanned: a `.lib()` only in an `async fn` command.
    #[test]
    fn no_sync_command_locks_the_library() {
        let dir = std::path::Path::new(env!("CARGO_MANIFEST_DIR")).join("src");
        let mut sync = Vec::new();
        for entry in std::fs::read_dir(&dir).unwrap().flatten() {
            let path = entry.path();
            let Ok(text) = std::fs::read_to_string(&path) else { continue };
            for cmd in text.split("#[tauri::command]").skip(1) {
                let body = cmd.split("
}
").next().unwrap_or(cmd);
                let head = body.lines().find(|l| l.contains("fn ")).unwrap_or_default();
                if !head.contains("async fn") && body.contains(".lib()") {
                    sync.push(format!("{}: {}", path.file_name().unwrap().to_string_lossy(), head.trim()));
                }
            }
        }
        assert!(sync.is_empty(), "sync commands locking the library: {sync:?}");
    }

    /// Nov 2026: `app.state::<AppState>()` before `manage` panics at launch (the e2e walk never saw a first screen).
    #[test]
    fn setup_reads_app_state_only_after_managing_it() {
        let src = include_str!("lib.rs");
        let run = &src[src.find("pub fn run()").unwrap()..];
        let managed = run.find("app.manage(AppState {").unwrap();
        assert!(!run[..managed].contains(".state::<AppState>()"), "AppState read in setup before app.manage(AppState)");
    }

    #[test]
    fn hits_without_a_catalog_id_pass_to_the_youtube_lookup() {
        let named = Track { title: "Parallel World".into(), artist: "Smv".into(), ..Default::default() };
        assert!(checked_hit(named.clone()).is_ok(), "Music Detector hit, no Apple / Spotify link");
        assert!(checked_hit(Track { title: " ".into(), ..named.clone() }).is_err());
        let local = Track { ids: [(Source::Local, "C:/x.mp3".to_string())].into(), ..named };
        assert!(checked_hit(local).is_err(), "a file path never comes from a search hit");
    }
}
