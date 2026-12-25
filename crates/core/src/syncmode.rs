//! Sync Mode: two or more PCs share one library without a server of ours. Each PC writes a snapshot of what the user
//! made (playlists, songs added, removed songs, mix preferences, listening history, Live Editor versions, settings)
//! and merges the others': per item, the newest change wins; deletions are remembered (`sync_gone`) so they spread
//! instead of coming back. Carried by a OneDrive folder (one file per PC: OneDrive never has to merge a file) or
//! straight over the local network (connectors `nearby`). Files can be sealed with a password (Argon2id key,
//! ChaCha20-Poly1305). Secrets travel only sealed; otherwise other PCs get the account list and sign in again.
//! Local files stay per PC: their songs are matched by title, artist and length on the other side.

use crate::library::{Library, is_made_up_mix, now_ms, copy_to, open_backup};
use crate::model::{Source, Track};
use crate::profiles::MAIN_UID;
use crate::ytm_accounts;
use anyhow::{Context, Result, anyhow, bail, ensure};
use chacha20poly1305::aead::{Aead, KeyInit};
use chacha20poly1305::{ChaCha20Poly1305, Nonce};
use flate2::Compression;
use flate2::read::GzDecoder;
use flate2::write::GzEncoder;
use rusqlite::{OptionalExtension, params};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Write};
use std::path::{Path, PathBuf};
use std::time::SystemTime;

pub const FORMAT: u32 = 1;
const NEWER_FORMAT: &str = "Sync file from a newer version of the app: update this PC";
/// Settings that describe this PC, not the user: never synced (the update channel too: one PC can be the Beta one; the
/// phone remote: a server on this PC's network).
/// Also the window and tray, global keys, microphone and Discord: one device's own. And the animations: how much a PC can
/// draw is its own matter (Legato Lite starts with them off, a full app joining it keeps its own).
pub const LOCAL_SETTINGS: [&str; 36] = [
    "zoom", "miniSpot", "miniWidth", "defaultsVersion", "updateChannel", "coverCacheMb", "phoneRemote", "streamOverlay", "visualizerOverlay", "miniPlace",
    "sidebarWidth", "closeToTray", "autoUpdate", "shortcuts", "welcomed", "reopen", "detectorInput", "detectorPc", "discord", "alarm", "pipPlace", "pipClassicPlace",
    "keepScreenOn", "pipOnMinimize", "hiddenNav", "livingRoom", "discordSignIn", "webcamScan", "detectorSession", "bookFolders", "receivedFolder",
    "motion", "backdropMotion",
    // What is copied to this device (Keep offline).
    "keptPlaylists", "keptAlbums", "keepOverMobileData",
];
/// Library settings row holding when each interface setting last changed (unix ms).
pub(crate) const TIMES: &str = "sync_times";
/// Other library settings rows that travel (key → its stamp in TIMES).
const SHARED_ROWS: [&str; 3] = [ytm_accounts::ROW, crate::sync::DIRECTIONS, crate::cover_layouts::ROW];
/// Unpacked snapshot limit: a hostile file can't fill memory.
const MAX_SNAPSHOT: u64 = 64 << 20;
const MAGIC: &[u8; 6] = b"MASYNC";

/// A song as other PCs can find it: service ids (never local paths), ISRC, then title + artist + length.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct TrackRef {
    pub title: String,
    pub artist: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub album: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub duration_ms: Option<u32>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub isrc: Option<String>,
    #[serde(default, deserialize_with = "ids_from_elsewhere")]
    pub ids: BTreeMap<Source, String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub art: Option<String>,
}

/// A song's ids as another PC sends them: a file path is only ever this PC's own, found by its own scan.
fn ids_from_elsewhere<'de, D: serde::Deserializer<'de>>(deserializer: D) -> std::result::Result<BTreeMap<Source, String>, D::Error> {
    let mut ids = BTreeMap::<Source, String>::deserialize(deserializer)?;
    ids.remove(&Source::Local);
    Ok(ids)
}

impl TrackRef {
    /// As a song (no musicness: the receiving PC's own rules decide).
    pub fn track(&self) -> Track {
        Track { title: self.title.clone(), artist: self.artist.clone(), album: self.album.clone(), duration_ms: self.duration_ms, isrc: self.isrc.clone(), ids: self.ids.clone(), art: self.art.clone(), musicness: None, explicit: false }
    }
}

/// What a PC played last (its saved session): the others offer to go on from there (pick up on another PC).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct NowSnap {
    pub track: TrackRef,
    pub position_ms: u64,
    /// When that PC saved it (unix ms).
    pub at: i64,
    /// Saved paused: its position is final (a playing one's moves on).
    #[serde(default)]
    pub paused: bool,
}

impl NowSnap {
    /// Without what moves by itself while the song plays (saved every few seconds): no news for the other PCs.
    pub fn settled(self) -> Self {
        if self.paused { self } else { Self { position_ms: 0, at: 0, ..self } }
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct PlaylistSnap {
    /// `source:source_id` (made here: `local:custom-<random>`).
    pub key: String,
    pub name: String,
    pub custom: bool,
    #[serde(default)]
    pub newest_first: Option<bool>,
    #[serde(default)]
    pub order_manual: bool,
    /// Indexes into `Snapshot::tracks`.
    pub tracks: Vec<u32>,
    pub updated: i64,
    /// Imported: the songs added to it on a PC (`Library::add_here`), oldest first: [index into `Snapshot::tracks`, when (ms)].
    /// Merged one by one, not replaced with the playlist (a PC that never saw an add must not drop it); absent from older files.
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub added: Vec<(u32, i64)>,
}

impl PlaylistSnap {
    fn made_up_mix(&self) -> bool {
        !self.custom && self.key.strip_prefix("youtube:").is_some_and(is_made_up_mix)
    }
}

/// Said to a device that syncs another profile than the open one: nothing of it is merged.
pub const OTHER_PROFILE: &str = "This device syncs another profile: nothing was merged";

/// A profile's folder inside the sync folder: the first profile's is the folder itself, as before profiles, so an older
/// app sees that one's files alone.
pub fn profile_folder(sync: &Path, uid: &str) -> PathBuf {
    if uid == MAIN_UID { sync.to_path_buf() } else { sync.join(uid) }
}

impl Snapshot {
    /// Whose it is.
    pub fn profile_uid(&self) -> &str {
        self.profile.as_deref().unwrap_or(MAIN_UID)
    }

    /// Refused unless it is the profile `uid`'s.
    pub fn is_of(&self, uid: &str) -> Result<()> {
        ensure!(self.profile_uid() == uid, OTHER_PROFILE);
        Ok(())
    }

    /// Its settings win over no other PC's: the one that sends it joins that PC (`Library::join`).
    pub fn settings_give_way(&mut self) {
        self.settings.values_mut().for_each(|setting| setting.at = 0);
    }

    /// Tracks (indexes) its made-up mixes hold, only YouTube can play and nothing of the user's names: no other list,
    /// add, preference, rating, play or edit (`library::cleanup`'s rule, as far as a snapshot tells).
    fn only_in_made_up_mixes(&self) -> HashSet<u32> {
        let (mixes, others): (Vec<&PlaylistSnap>, Vec<&PlaylistSnap>) = self.playlists.iter().partition(|p| p.made_up_mix());
        let mut only: HashSet<u32> = mixes.iter().flat_map(|p| p.tracks.iter().copied()).collect();
        let named = others
            .iter()
            .flat_map(|p| p.tracks.iter().copied())
            .chain(self.playlists.iter().flat_map(|p| p.added.iter().map(|(i, _)| *i)))
            .chain(self.prefs.iter().map(|(i, ..)| *i))
            .chain(self.ratings.iter().map(|(i, ..)| *i))
            .chain(self.plays.iter().map(|(i, ..)| *i))
            .chain(self.edits.iter().filter_map(|e| e.song.as_deref()?.strip_prefix("t#")?.parse().ok()));
        for i in named {
            only.remove(&i);
        }
        let edited: HashSet<&str> = self.edits.iter().filter_map(|e| e.song.as_deref()?.strip_prefix("yt:")).collect();
        only.retain(|i| self.tracks.get(*i as usize).is_none_or(|t| t.ids.iter().all(|(source, id)| *source == Source::Youtube && !edited.contains(id.as_str()))));
        only
    }
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Gone {
    /// playlist / removed / edit / history / import-left and import-back (`library::cleanup`). Unknown kinds are kept
    /// and sent on.
    pub kind: String,
    pub key: String,
    pub at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Removed {
    pub source: Source,
    pub id: String,
    pub at: i64,
}

#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct EditSnap {
    pub uid: String,
    /// `t#<track index>`, `yt:<video>`, `f:<path>`; None = preset.
    pub song: Option<String>,
    pub name: String,
    pub effects: String,
    pub active: bool,
    /// Unix seconds (edits table).
    pub updated: i64,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Stamped {
    pub value: Value,
    pub at: i64,
}

/// Services connected on a PC (the list other PCs show, to sign in there too).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Accounts {
    pub spotify: bool,
    pub youtube: bool,
}

/// Sealed snapshots only (password file or network code).
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Secrets {
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub spotify_client_id: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub audd_token: Option<String>,
    /// Your music servers, password included (`server.rs`).
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub servers: Vec<crate::server::Account>,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    pub format: u32,
    pub device: String,
    pub device_name: String,
    pub at: i64,
    pub tracks: Vec<TrackRef>,
    /// Songs in the library, beyond those in playlists (added by hand). Indexes.
    pub library: Vec<u32>,
    pub playlists: Vec<PlaylistSnap>,
    pub gone: Vec<Gone>,
    pub removed: Vec<Removed>,
    /// [track index, pref, at].
    pub prefs: Vec<(u32, String, i64)>,
    /// [track index, half stars (0 = taken off), at]. Absent from older apps' files.
    #[serde(default)]
    pub ratings: Vec<(u32, u8, i64)>,
    /// [track index, started (unix s), listened ms, completed].
    pub plays: Vec<(u32, i64, u32, bool)>,
    /// [track index, started (unix s), kind, name]: where a play's queue was started, a playlist's name being its `key`.
    /// Beside `plays`, which older apps read as before; absent from their files.
    #[serde(default)]
    pub play_from: Vec<(u32, i64, String, Option<String>)>,
    pub edits: Vec<EditSnap>,
    pub settings: BTreeMap<String, Stamped>,
    pub accounts: Accounts,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub secrets: Option<Secrets>,
    /// Absent from older apps' files, and from a session saved without its time.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub now: Option<NowSnap>,
    /// Which of `playlists` holds that PC's waiting likes, by the id in its key. A sealed file's word or a paired device's only
    /// (`decode`); absent from older apps' files, and with no such list.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub own_likes: Option<String>,
    /// The profile it is of, when not the first (`profiles::MAIN_UID`): older apps' files name none and are the first's.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub profile: Option<String>,
}

/// What a merge changed here.
#[derive(Debug, Clone, Default, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Merged {
    pub playlists: usize,
    pub deleted: usize,
    pub songs: usize,
    pub removed: usize,
    pub plays: usize,
    pub edits: usize,
    pub settings: usize,
}

impl Merged {
    pub fn any(&self) -> bool {
        *self != Merged::default()
    }

    /// The counts that aren't zero, for the diagnostics log: "3 playlists, 12 songs".
    pub fn summary(&self) -> String {
        let counts = [(self.playlists, "playlists"), (self.deleted, "deletions"), (self.songs, "songs"), (self.removed, "removals"), (self.plays, "plays"), (self.edits, "edits"), (self.settings, "settings")];
        counts.iter().filter(|(count, _)| *count > 0).map(|(count, what)| format!("{count} {what}")).collect::<Vec<_>>().join(", ")
    }
}

impl std::ops::AddAssign for Merged {
    fn add_assign(&mut self, more: Self) {
        self.playlists += more.playlists;
        self.deleted += more.deleted;
        self.songs += more.songs;
        self.removed += more.removed;
        self.plays += more.plays;
        self.edits += more.edits;
        self.settings += more.settings;
    }
}

/// Track rows → snapshot indexes, built as rows are met.
#[derive(Default)]
struct Refs {
    tracks: Vec<TrackRef>,
    index: HashMap<i64, u32>,
    /// Songs read ahead (`read_all`), not met yet.
    ahead: HashMap<i64, TrackRef>,
}

impl Refs {
    /// The whole library read ahead: two passes, not two statements per song.
    fn read_all(lib: &Library) -> Result<Self> {
        let mut ahead = HashMap::new();
        let mut songs = lib.db.prepare_cached("SELECT id, title, artist, album, duration_ms, isrc, art FROM tracks")?;
        for row in songs.query_map([], |r| Ok((r.get(0)?, TrackRef { title: r.get(1)?, artist: r.get(2)?, album: r.get(3)?, duration_ms: r.get(4)?, isrc: r.get(5)?, ids: BTreeMap::new(), art: r.get(6)? })))? {
            let (id, song) = row?;
            ahead.insert(id, song);
        }
        // By row, as `of` meets one song's: of two ids from one source, the last one travels.
        let mut ids = lib.db.prepare_cached("SELECT track_id, source, source_id FROM track_ids WHERE source != 'local' ORDER BY rowid")?;
        for row in ids.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)))? {
            let (id, source, source_id) = row?;
            if let (Some(song), Ok(source)) = (ahead.get_mut(&id), serde_json::from_value::<Source>(Value::String(source))) {
                song.ids.insert(source, source_id);
            }
        }
        Ok(Self { ahead, ..Self::default() })
    }

    fn of(&mut self, lib: &Library, id: i64) -> Result<u32> {
        if let Some(i) = self.index.get(&id) {
            return Ok(*i);
        }
        let song = match self.ahead.remove(&id) {
            Some(song) => song,
            None => Self::read_one(lib, id)?,
        };
        let i = self.tracks.len() as u32;
        self.tracks.push(song);
        self.index.insert(id, i);
        Ok(i)
    }

    fn read_one(lib: &Library, id: i64) -> Result<TrackRef> {
        let (title, artist, album, duration_ms, isrc, art) = lib.db.query_row("SELECT title, artist, album, duration_ms, isrc, art FROM tracks WHERE id = ?1", [id], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?))
        })?;
        let mut ids = BTreeMap::new();
        let mut stmt = lib.db.prepare_cached("SELECT source, source_id FROM track_ids WHERE track_id = ?1 AND source != 'local'")?;
        for row in stmt.query_map([id], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            let (s, sid) = row?;
            if let Ok(s) = serde_json::from_value::<Source>(Value::String(s)) {
                ids.insert(s, sid);
            }
        }
        Ok(TrackRef { title, artist, album, duration_ms, isrc, ids, art })
    }
}

/// The names a song added to an imported playlist goes by on every PC: each of its service ids, and its normalised title and
/// first artist. A removal is remembered under all of them, so a PC that knows the song by any one honours it.
fn added_keys(playlist: &str, ids: &BTreeMap<Source, String>, title: &str, artist: &str) -> Vec<String> {
    let mut keys: Vec<String> = ids.iter().filter(|(s, _)| **s != Source::Local).map(|(s, id)| format!("{playlist}|{}:{id}", s.as_str())).collect();
    keys.push(format!("{playlist}|{}\u{1f}{}", crate::matching::normalize(title), crate::matching::normalize(crate::matching::first_artist(artist))));
    keys
}

/// Settings values that name playlists by row id (`custom:<id>`, this PC only) ↔ by their portable key.
fn swap_playlist_keys(value: &Value, map: &HashMap<String, String>) -> Value {
    let swap = |k: &str| map.get(k).cloned().unwrap_or_else(|| k.to_string());
    match value {
        Value::Array(a) => Value::Array(a.iter().map(|v| v.as_str().map_or_else(|| v.clone(), |k| Value::String(swap(k)))).collect()),
        Value::Object(o) => Value::Object(o.iter().map(|(k, v)| (swap(k), v.clone())).collect()),
        v => v.clone(),
    }
}
/// The interface settings, and the rows, that name playlists.
const PLAYLIST_KEYED: [&str; 3] = ["hiddenPlaylists", "playlistCovers", crate::cover_layouts::ROW];

/// What a PC's settings become as it starts syncing.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum OwnSettings {
    /// Nobody else yet: they are the reference (`stamp_all_settings`).
    Reference,
    /// Joining others: theirs win (`take_others_settings`).
    TakeOthers,
    /// Resuming this PC's own sync: left as they are, with their times.
    Keep,
}

/// Through a folder. `first`: no other PC's file in it. `configured`: it already syncs through this folder. `wrote_here`:
/// its own file is in it (a sync stopped, then started again). `paired`: it syncs with devices.
pub fn settings_through_folder(first: bool, configured: bool, wrote_here: bool, paired: bool) -> OwnSettings {
    if first {
        OwnSettings::Reference
    } else if configured || wrote_here || paired {
        OwnSettings::Keep
    } else {
        OwnSettings::TakeOthers
    }
}

/// By a code (this PC joins the device showing it). `folder`: it syncs through one. `paired`: with devices. `left`: it
/// was in a sync before (a folder stopped, a device forgotten).
pub fn settings_by_code(folder: bool, paired: bool, left: bool) -> OwnSettings {
    if folder || paired || left { OwnSettings::Keep } else { OwnSettings::TakeOthers }
}

impl Library {
    /// When each shared setting last changed (`ui.<key>`, a shared row's key): what a merge compares.
    pub(crate) fn times(&self) -> Result<Map<String, Value>> {
        Ok(self.setting(TIMES)?.and_then(|v| v.as_object().cloned()).unwrap_or_default())
    }

    /// Interface settings saved: each top-level key that changed gets `now` (newest change wins on merge). A key the saved
    /// settings didn't hold yet gets none: an update's new default never beats another PC's choice. Nor does what an update
    /// moves in the saved ones (`defaultsVersion` goes up, `sanitize` in theme.ts): it keeps the time it had.
    pub fn save_ui_settings(&self, new: &Value, now: i64) -> Result<()> {
        let old = self.setting("ui")?.unwrap_or(Value::Null);
        let mut times = self.times()?;
        let version = |ui: &Value| ui.get("defaultsVersion").and_then(Value::as_i64);
        let updated = version(&old).is_some_and(|before| version(new) > Some(before));
        if let Some(new) = new.as_object() {
            for (k, v) in new {
                // The very first save stamps everything: nothing says which values the user picked.
                if old.get(k) != Some(v) && (old.is_null() || (old.get(k).is_some() && !updated)) {
                    times.insert(format!("ui.{k}"), now.into());
                }
            }
        }
        self.set_setting("ui", new)?;
        self.set_setting(TIMES, &Value::Object(times))
    }

    /// A shared library settings row saved (`ytm_accounts`): stamped like interface settings.
    pub fn save_shared_setting(&self, key: &str, value: &Value, now: i64) -> Result<()> {
        let mut times = self.times()?;
        times.insert(key.to_string(), now.into());
        self.set_setting(key, value)?;
        self.set_setting(TIMES, &Value::Object(times))
    }

    /// When a shared settings row was last changed, here or on another PC (unix ms, 0 = never).
    pub(crate) fn shared_setting_time(&self, key: &str) -> Result<i64> {
        Ok(self.times()?.get(key).and_then(Value::as_i64).unwrap_or(0))
    }

    /// This PC joins others' sync: its settings count as never changed (no time, so 0 when they travel) and theirs win. The
    /// values stay until theirs arrive; what changes here afterwards travels as usual.
    pub fn take_others_settings(&self) -> Result<()> {
        let mut times = self.times()?;
        times.retain(|key, _| !key.starts_with("ui.") && !SHARED_ROWS.contains(&key.as_str()));
        self.set_setting(TIMES, &Value::Object(times))
    }

    /// First PC of a sync: its settings are the reference (all stamped now). Joining PCs call `take_others_settings`.
    pub fn stamp_all_settings(&self, now: i64) -> Result<()> {
        let mut times = self.times()?;
        if let Some(ui) = self.setting("ui")?.as_ref().and_then(Value::as_object) {
            for k in ui.keys() {
                times.entry(format!("ui.{k}")).or_insert(now.into());
            }
        }
        for k in SHARED_ROWS {
            if self.setting(k)?.is_some() {
                times.entry(k.to_string()).or_insert(now.into());
            }
        }
        self.set_setting(TIMES, &Value::Object(times))
    }

    /// Some setting was never stamped here (never changed since Sync Mode exists, never synced). One stamped key must not
    /// hide the rest: an unstamped key travels as 0 and no other device would take it.
    pub fn settings_unstamped(&self) -> Result<bool> {
        let times = self.times()?;
        let ui = self.setting("ui")?;
        let ui_open = ui.as_ref().and_then(Value::as_object).is_some_and(|o| o.keys().any(|k| !LOCAL_SETTINGS.contains(&k.as_str()) && !times.contains_key(&format!("ui.{k}"))));
        let rows_open = SHARED_ROWS.iter().any(|k| !times.contains_key(*k) && self.setting(k).ok().flatten().is_some());
        Ok(ui_open || rows_open)
    }

    fn playlist_keys(&self) -> Result<Vec<(i64, String)>> {
        let mut stmt = self.db.prepare("SELECT id, source || ':' || source_id FROM playlists WHERE custom = 1")?;
        Ok(stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?)
    }

    /// The saved session's song (`features/player/session.ts`): a library song by its row, one from outside the library
    /// (search, radio) as the session keeps it. None for a session saved without its time (an older app).
    fn now_snap(&self, refs: &mut Refs) -> Result<Option<NowSnap>> {
        let Some(s) = self.setting("session")? else { return Ok(None) };
        let id = s["index"].as_u64().and_then(|i| s["ids"].get(i as usize)).and_then(Value::as_i64);
        let (Some(at), Some(id)) = (s["at"].as_i64(), id) else { return Ok(None) };
        let track = if id > 0 {
            let Ok(i) = refs.of(self, id) else { return Ok(None) };
            refs.tracks[i as usize].clone()
        } else {
            let saved = s["remote"].as_array().and_then(|r| r.iter().find(|t| t["id"].as_i64() == Some(id)));
            let Some(t) = saved.and_then(|t| serde_json::from_value::<Track>(t.clone()).ok()) else { return Ok(None) };
            TrackRef { title: t.title, artist: t.artist, album: t.album, duration_ms: t.duration_ms, isrc: t.isrc, ids: t.ids.into_iter().filter(|(s, _)| *s != Source::Local).collect(), art: t.art }
        };
        Ok(Some(NowSnap { track, position_ms: s["positionMs"].as_u64().unwrap_or(0), at, paused: s["paused"].as_bool().unwrap_or(false) }))
    }

    /// Another PC's last song here: its library row, None when it isn't in this library (it plays from outside it).
    pub fn pickup_row(&self, now: &NowSnap) -> Result<Option<i64>> {
        let t = now.track.track();
        if t.title.trim().is_empty() {
            return Ok(None);
        }
        self.find(&t)
    }

    /// Quick to read, and the same as long as `snapshot` would say the same (its time and `NowSnap::settled` aside). It
    /// counts every row written whatever its table, but the session's (read here instead) and this device's sync config: a
    /// table a snapshot comes to read can't be forgotten.
    pub fn snapshot_mark(&self) -> Result<(u64, Option<NowSnap>)> {
        Ok((self.db.total_changes() - self.versions.unsent(), self.now_snap(&mut Refs::default())?.map(NowSnap::settled)))
    }

    /// Everything this PC holds that other PCs should get.
    pub fn snapshot(&self, device: &str, device_name: &str, accounts: Accounts, secrets: Option<Secrets>) -> Result<Snapshot> {
        self.snapshot_from(Refs::read_all(self)?, device, device_name, accounts, secrets)
    }

    fn snapshot_from(&self, mut refs: Refs, device: &str, device_name: &str, accounts: Accounts, secrets: Option<Secrets>) -> Result<Snapshot> {
        let mut playlists = Vec::new();
        let mut list_keys = HashMap::new();
        {
            let mut stmt = self.db.prepare("SELECT id, source || ':' || source_id, name, custom, newest_first, order_manual, updated FROM playlists ORDER BY id")?;
            let rows: Vec<(i64, PlaylistSnap)> = stmt
                .query_map([], |r| Ok((r.get(0)?, PlaylistSnap { key: r.get(1)?, name: r.get(2)?, custom: r.get(3)?, newest_first: r.get(4)?, order_manual: r.get(5)?, tracks: Vec::new(), updated: r.get(6)?, added: Vec::new() })))?
                .collect::<rusqlite::Result<_>>()?;
            for (id, mut p) in rows {
                list_keys.insert(id, p.key.clone());
                let ids: Vec<i64> = self.db.prepare_cached("SELECT track_id FROM playlist_tracks WHERE playlist_id = ?1 ORDER BY position")?.query_map([id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
                p.tracks = ids.into_iter().map(|t| refs.of(self, t)).collect::<Result<_>>()?;
                p.added = self.added_rows(id)?.into_iter().map(|(t, at)| Ok((refs.of(self, t)?, at))).collect::<Result<_>>()?;
                playlists.push(p);
            }
        }
        // Songs other PCs can find (a service id): local-only files stay here.
        let library: Vec<i64> = self.db.prepare("SELECT DISTINCT track_id FROM track_ids WHERE source != 'local' ORDER BY track_id")?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        let library = library.into_iter().map(|t| refs.of(self, t)).collect::<Result<_>>()?;
        let gone = self.db.prepare("SELECT kind, key, at FROM sync_gone")?.query_map([], |r| Ok(Gone { kind: r.get(0)?, key: r.get(1)?, at: r.get(2)? }))?.collect::<rusqlite::Result<_>>()?;
        let removed = self
            .db
            .prepare("SELECT source, source_id, at FROM removed")?
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, i64>(2)?)))?
            .filter_map(Result::ok)
            .filter_map(|(s, id, at)| Some(Removed { source: serde_json::from_value(Value::String(s)).ok()?, id, at }))
            .collect();
        let prefs_rows: Vec<(i64, String, i64)> = self.db.prepare("SELECT track_id, pref, at FROM track_prefs")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
        let prefs = prefs_rows.into_iter().map(|(t, p, at)| Ok((refs.of(self, t)?, p, at))).collect::<Result<_>>()?;
        let rating_rows: Vec<(i64, u8, i64)> = self.db.prepare("SELECT track_id, stars, at FROM track_ratings")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
        let ratings = rating_rows.into_iter().map(|(t, s, at)| Ok((refs.of(self, t)?, s, at))).collect::<Result<_>>()?;
        let (mut plays, mut play_from) = (Vec::new(), Vec::new());
        for play in self.plays()? {
            let i = refs.of(self, play.track_id)?;
            plays.push((i, play.started_at, play.listened_ms, play.completed));
            let Some(kind) = play.from_kind else { continue };
            let name = if kind == "playlist" {
                // Gone since: nothing to name.
                let Some(key) = play.from_id.and_then(|id| list_keys.get(&id)) else { continue };
                Some(key.clone())
            } else {
                play.from_name
            };
            play_from.push((i, play.started_at, kind, name));
        }
        let edit_rows: Vec<(String, Option<String>, String, String, bool, i64)> = self
            .db
            .prepare("SELECT uid, song, name, effects, active, updated FROM edits WHERE uid IS NOT NULL")?
            .query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?)))?
            .collect::<rusqlite::Result<_>>()?;
        let mut edits = Vec::new();
        for (uid, song, name, effects, active, updated) in edit_rows {
            let song = match song.as_deref().and_then(|s| s.strip_prefix("t:")).map(str::parse::<i64>) {
                Some(Ok(id)) => match refs.of(self, id) {
                    Ok(i) => Some(format!("t#{i}")),
                    Err(_) => continue,
                },
                _ => song,
            };
            edits.push(EditSnap { uid, song, name, effects, active, updated });
        }
        // Settings, playlist keys made portable.
        let times = self.times()?;
        let portable: HashMap<String, String> = self.playlist_keys()?.into_iter().map(|(id, key)| (format!("custom:{id}"), key)).collect();
        let mut settings = BTreeMap::new();
        if let Some(ui) = self.setting("ui")?.as_ref().and_then(Value::as_object) {
            for (k, v) in ui.iter().filter(|(k, _)| !LOCAL_SETTINGS.contains(&k.as_str())) {
                let value = if PLAYLIST_KEYED.contains(&k.as_str()) { swap_playlist_keys(v, &portable) } else { v.clone() };
                let at = times.get(&format!("ui.{k}")).and_then(Value::as_i64).unwrap_or(0);
                settings.insert(format!("ui.{k}"), Stamped { value, at });
            }
        }
        for k in SHARED_ROWS {
            if let Some(value) = self.setting(k)? {
                let value = if PLAYLIST_KEYED.contains(&k) { swap_playlist_keys(&value, &portable) } else { value };
                settings.insert(k.to_string(), Stamped { value, at: times.get(k).and_then(Value::as_i64).unwrap_or(0) });
            }
        }
        let now = self.now_snap(&mut refs)?;
        Ok(Snapshot {
            format: FORMAT,
            device: device.into(),
            device_name: device_name.into(),
            at: now_ms(),
            now,
            tracks: refs.tracks,
            library,
            playlists,
            gone,
            removed,
            prefs,
            ratings,
            plays,
            play_from,
            edits,
            settings,
            accounts,
            secrets,
            own_likes: self.own_likes_key()?,
            // The first profile's, unless the caller names another.
            profile: None,
        })
    }

    fn gone_at(&self, kind: &str, key: &str) -> Result<i64> {
        Ok(self.db.query_row("SELECT at FROM sync_gone WHERE kind = ?1 AND key = ?2", params![kind, key], |r| r.get(0)).optional()?.unwrap_or(i64::MIN))
    }

    /// When a song added to a playlist was last taken out of it, under any of its names (`added_keys`).
    fn added_gone_at(&self, keys: &[String]) -> Result<i64> {
        keys.iter().try_fold(i64::MIN, |at, k| Ok(at.max(self.gone_at("added", k)?)))
    }

    /// `added_keys` of one of this PC's songs.
    pub(crate) fn added_keys_of(&self, playlist: &str, track: i64) -> Result<Vec<String>> {
        let (title, artist): (String, String) = self.db.query_row("SELECT title, artist FROM tracks WHERE id = ?1", [track], |r| Ok((r.get(0)?, r.get(1)?)))?;
        let mut ids = BTreeMap::new();
        let mut stmt = self.db.prepare_cached("SELECT source, source_id FROM track_ids WHERE track_id = ?1 AND source != 'local'")?;
        for row in stmt.query_map([track], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))? {
            let (s, sid) = row?;
            if let Ok(s) = serde_json::from_value::<Source>(Value::String(s)) {
                ids.insert(s, sid);
            }
        }
        Ok(added_keys(playlist, &ids, &title, &artist))
    }

    /// After a merge: an added song a removal outranks leaves the playlist, every other one is in it (at its newest end,
    /// as `save_playlist` keeps them). Not a change of this PC: `updated` stays, so the PCs don't take turns winning.
    fn settle_added(&self, id: i64, key: &str) -> Result<()> {
        let mut ids = self.playlist_track_ids(id)?;
        let before = ids.clone();
        for (t, at) in self.added_rows(id)? {
            if self.added_gone_at(&self.added_keys_of(key, t)?)? >= at {
                self.db.execute("DELETE FROM playlist_added WHERE playlist_id = ?1 AND track_id = ?2", params![id, t])?;
                ids.retain(|x| *x != t);
            }
        }
        let missing: Vec<i64> = self.added_here(id)?.into_iter().filter(|t| !ids.contains(t)).collect();
        if self.order_of(id)?.0 {
            ids.splice(0..0, missing.into_iter().rev());
        } else {
            ids.extend(missing);
        }
        if ids != before {
            self.db.execute("DELETE FROM playlist_tracks WHERE playlist_id = ?1", [id])?;
            let mut ins = self.db.prepare_cached("INSERT INTO playlist_tracks (playlist_id, position, track_id) VALUES (?1, ?2, ?3)")?;
            for (pos, t) in ids.iter().enumerate() {
                ins.execute(params![id, pos as i64, t])?;
            }
        }
        Ok(())
    }

    /// A backup (`read_backup`) added to this library (Settings › General › Add from a backup): what it holds that this
    /// one doesn't comes in as another PC's would (Sync Mode's merge), nothing here goes, and a list both hold stays as it
    /// is here, the songs added to it joining. What this PC removed stays removed, and made-up mixes stay out. `settings`:
    /// its interface settings replace these (this PC's own excepted), stamped `now` so they travel.
    pub fn merge_backup(&self, mut added: Snapshot, settings: bool, now: i64) -> Result<Merged> {
        // Its removals and the song it was playing stay in it.
        added.gone.clear();
        added.removed.clear();
        added.now = None;
        added.own_likes = None;
        for list in &mut added.playlists {
            let Some((kind, id)) = list.key.split_once(':') else { continue };
            let here: Option<i64> = self.db.query_row("SELECT updated FROM playlists WHERE source = ?1 AND source_id = ?2", params![kind, id], |r| r.get(0)).optional()?;
            if let Some(updated) = here {
                list.updated = updated;
            }
        }
        added.settings.retain(|key, _| settings && key.starts_with("ui."));
        for setting in added.settings.values_mut() {
            setting.at = now;
        }
        self.merge(&added)
    }

    /// Takes another PC's snapshot in: newest change wins per item, deletions spread.
    pub fn merge(&self, s: &Snapshot) -> Result<Merged> {
        ensure!(s.format == FORMAT, NEWER_FORMAT);
        self.tx(|| self.merge_in(s))
    }

    /// `merge` for a PC that joins the one `s` is from (`take_others_settings`): its settings give way with the merge or
    /// not at all. What it sent went through `Snapshot::settings_give_way`.
    pub fn join(&self, s: &Snapshot) -> Result<Merged> {
        ensure!(s.format == FORMAT, NEWER_FORMAT);
        self.tx(|| {
            self.take_others_settings()?;
            self.merge_in(s)
        })
    }

    fn merge_in(&self, s: &Snapshot) -> Result<Merged> {
        let mut m = Merged::default();
        let track_ref = |i: u32| s.tracks.get(i as usize).ok_or_else(|| anyhow!("Bad sync file (track {i})"));

        // 1. Deletions.
        for g in &s.gone {
            if g.at <= self.gone_at(&g.kind, &g.key)? {
                continue;
            }
            self.db.execute("INSERT OR REPLACE INTO sync_gone (kind, key, at) VALUES (?1, ?2, ?3)", params![g.kind, g.key, g.at])?;
            match g.kind.as_str() {
                "playlist" => {
                    let Some((source, source_id)) = g.key.split_once(':') else { continue };
                    m.deleted += self.db.execute("DELETE FROM playlists WHERE source = ?1 AND source_id = ?2 AND updated < ?3", params![source, source_id, g.at])?;
                }
                "removed" => {
                    let Some((source, id)) = g.key.split_once(':') else { continue };
                    if self.db.execute("DELETE FROM removed WHERE source = ?1 AND source_id = ?2 AND at < ?3", params![source, id, g.at])? > 0 {
                        crate::sync::read_again(self, None)?;
                    }
                }
                "edit" => {
                    m.edits += self.db.execute("DELETE FROM edits WHERE uid = ?1 AND updated * 1000 < ?2", params![g.key, g.at])?;
                }
                "history" => {
                    m.plays += self.db.execute("DELETE FROM plays WHERE started_at * 1000 < ?1", [g.at])?;
                    self.db.execute("DELETE FROM track_prefs WHERE at < ?1", [g.at])?;
                }
                _ => {}
            }
        }

        // 2. Songs removed from the library there.
        for r in &s.removed {
            let key = format!("{}:{}", r.source.as_str(), r.id);
            if r.at <= self.gone_at("removed", &key)? {
                continue;
            }
            let known: bool = self.db.query_row("SELECT 1 FROM removed WHERE source = ?1 AND source_id = ?2", params![r.source.as_str(), r.id], |_| Ok(true)).optional()?.is_some();
            if known {
                continue;
            }
            let track: Option<i64> = self.db.query_row("SELECT track_id FROM track_ids WHERE source = ?1 AND source_id = ?2", params![r.source.as_str(), r.id], |r| r.get(0)).optional()?;
            if let Some(t) = track {
                self.remove_track(t)?;
            }
            self.db.execute("INSERT OR REPLACE INTO removed (source, source_id, at) VALUES (?1, ?2, ?3)", params![r.source.as_str(), r.id, r.at])?;
            m.removed += 1;
        }

        // 3. Songs: found here or added (row ids of this PC). Removed ones stay out.
        let mut local: HashMap<u32, Option<i64>> = HashMap::new();
        // The library's artists, read once and only if a song needs them (`song_folded_from`).
        let mut artists: Option<HashSet<String>> = None;
        // The songs this PC didn't have, whichever step brings them.
        let mut inserted = Vec::new();
        let mut row = |i: u32, m: &mut Merged| -> Result<Option<i64>> {
            if let Some(id) = local.get(&i) {
                return Ok(*id);
            }
            let r = track_ref(i)?;
            let t = r.track();
            // Known with all these ids: nothing written (a merge that changes nothing writes nothing).
            let id = if t.title.trim().is_empty() || self.is_removed(&t)? {
                None
            } else if let Some(song) = self.song_folded_from(&t, &mut artists)? {
                // A file this PC folded into its song, still a row of its own on the PC that sent it.
                Some(song)
            } else {
                match self.find(&t)? {
                    Some(id) if self.has_ids(id, &t.ids)? => Some(id),
                    had => {
                        let id = self.upsert_track(&t)?;
                        if had.is_none() {
                            m.songs += 1;
                            inserted.push(id);
                        }
                        Some(id)
                    }
                }
            };
            local.insert(i, id);
            Ok(id)
        };
        // A PC not cleaned of the made-up mixes yet (`library::cleanup`): neither they nor the songs only they hold
        // come back.
        let only_in_mixes = s.only_in_made_up_mixes();
        for i in s.library.iter().filter(|i| !only_in_mixes.contains(i)) {
            // Nor what left with a Spotify disconnect (a playlist or a play still brings it).
            if self.left_with_spotify(&track_ref(*i)?.ids)? {
                continue;
            }
            row(*i, &mut m)?;
        }

        // 4. Playlists: the newer one wins whole (name, songs, order); the songs added to an imported one merge one by one.
        for p in &s.playlists {
            let Some((source, source_id)) = p.key.split_once(':') else { continue };
            if serde_json::from_value::<Source>(Value::String(source.into())).is_err() || p.made_up_mix() || p.updated <= self.gone_at("playlist", &p.key)? {
                continue;
            }
            let here: Option<(i64, i64)> = self.db.query_row("SELECT id, updated FROM playlists WHERE source = ?1 AND source_id = ?2", params![source, source_id], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
            let id = match here {
                // This PC's is newer: kept, but the added songs below still join.
                Some((id, updated)) if updated >= p.updated => id,
                _ => {
                    let name: String = p.name.chars().take(200).collect();
                    let id = match here {
                        Some((id, _)) => {
                            self.db.execute("UPDATE playlists SET name = ?2, newest_first = ?3, order_manual = ?4 WHERE id = ?1", params![id, name, p.newest_first, p.order_manual])?;
                            id
                        }
                        None => self.db.query_row(
                            "INSERT INTO playlists (source, source_id, name, custom, newest_first, order_manual) VALUES (?1, ?2, ?3, ?4, ?5, ?6) RETURNING id",
                            params![source, source_id, name, p.custom, p.newest_first, p.order_manual],
                            |r| r.get(0),
                        )?,
                    };
                    let mut ids = Vec::with_capacity(p.tracks.len());
                    for i in &p.tracks {
                        ids.extend(row(*i, &mut m)?);
                    }
                    self.db.execute("DELETE FROM playlist_tracks WHERE playlist_id = ?1", [id])?;
                    let mut ins = self.db.prepare_cached("INSERT INTO playlist_tracks (playlist_id, position, track_id) VALUES (?1, ?2, ?3)")?;
                    for (pos, t) in ids.iter().enumerate() {
                        ins.execute(params![id, pos as i64, t])?;
                    }
                    self.db.execute("UPDATE playlists SET updated = ?2 WHERE id = ?1", params![id, p.updated])?;
                    // That PC's copy may be older than what this one read from the service.
                    crate::sync::read_again(self, Some(&p.key))?;
                    m.playlists += 1;
                    id
                }
            };
            if p.custom {
                continue;
            }
            // Songs added to it on that PC join this one's (2026-11-18: a whole-playlist win lost an add made on a PC whose
            // copy was older), unless a removal came after the add.
            for (i, at) in &p.added {
                let Some(t) = row(*i, &mut m)? else { continue };
                let r = track_ref(*i)?;
                if self.added_gone_at(&added_keys(&p.key, &r.ids, &r.title, &r.artist))? >= *at {
                    continue;
                }
                self.db.execute("INSERT OR IGNORE INTO playlist_added (playlist_id, track_id, at) VALUES (?1, ?2, ?3)", params![id, t, at])?;
            }
            self.settle_added(id, &p.key)?;
        }

        // That PC's waiting likes go on waiting here, when this one has no such list of its own. Any other list is one more
        // list, whatever its name.
        if let Some(likes) = &s.own_likes
            && self.own_likes()?.is_none()
            // Written as it is: the interface reads the row again.
            && self.db.execute("UPDATE playlists SET custom = 1 WHERE custom = 1 AND source_id = ?1", [likes])? > 0
        {
            self.set_own_likes(Some(likes))?;
        }

        // 5. Mix preferences.
        for (i, pref, at) in &s.prefs {
            if !matches!(pref.as_str(), "less" | "never" | "normal") {
                continue;
            }
            let Some(t) = row(*i, &mut m)? else { continue };
            let here: Option<i64> = self.db.query_row("SELECT at FROM track_prefs WHERE track_id = ?1", [t], |r| r.get(0)).optional()?;
            if here.is_none_or(|h| h < *at) {
                self.db.execute("INSERT INTO track_prefs (track_id, pref, at) VALUES (?1, ?2, ?3) ON CONFLICT (track_id) DO UPDATE SET pref = excluded.pref, at = excluded.at", params![t, pref, at])?;
            }
        }

        // 5b. Ratings: the latest one wins, a rating taken off too.
        for (i, stars, at) in &s.ratings {
            if *stars > 10 {
                continue;
            }
            let Some(t) = row(*i, &mut m)? else { continue };
            let here: Option<i64> = self.db.query_row("SELECT at FROM track_ratings WHERE track_id = ?1", [t], |r| r.get(0)).optional()?;
            if here.is_none_or(|h| h < *at) {
                self.db.execute("INSERT INTO track_ratings (track_id, stars, at) VALUES (?1, ?2, ?3) ON CONFLICT (track_id) DO UPDATE SET stars = excluded.stars, at = excluded.at", params![t, stars, at])?;
            }
        }

        // 6. Listening history: every listen once.
        let cleared = self.gone_at("history", "")?;
        // Older than all this PC keeps: dropped here once, it must not come back at each merge to be dropped again.
        let oldest = self.oldest_play_kept()?.unwrap_or(i64::MIN);
        // Nor one dated beyond any clock: a damaged file.
        let left_out = |started: i64| started < oldest || started.checked_mul(1000).is_none_or(|at| at < cleared);
        for (i, started, listened, completed) in &s.plays {
            if left_out(*started) {
                continue;
            }
            let Some(t) = row(*i, &mut m)? else { continue };
            m.plays += self.db.execute(
                "INSERT INTO plays (track_id, started_at, listened_ms, completed) SELECT ?1, ?2, ?3, ?4 WHERE NOT EXISTS (SELECT 1 FROM plays WHERE track_id = ?1 AND started_at = ?2)",
                params![t, started, listened, completed],
            )?;
        }
        self.drop_oldest_plays()?;
        // Where each was started, filled in where this PC doesn't know: a known one is never replaced. The lists' ids by
        // their keys, read once: one file can name a list for thousands of plays.
        let lists: HashMap<String, i64> = self.db.prepare("SELECT source || ':' || source_id, id FROM playlists")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        let mut fill = self.db.prepare_cached("UPDATE plays SET from_kind = ?3, from_id = ?4, from_name = ?5 WHERE track_id = ?1 AND started_at = ?2 AND from_kind IS NULL")?;
        for (i, started, kind, name) in &s.play_from {
            if left_out(*started) || kind.len() > 20 || name.as_ref().is_some_and(|name| name.chars().count() > 300) {
                continue;
            }
            let Some(t) = row(*i, &mut m)? else { continue };
            // A playlist travels by its key: its id here, or nothing yet (a later merge may bring the list).
            let (list, name) = if kind == "playlist" {
                let Some(here) = name.as_ref().and_then(|key| lists.get(key)) else { continue };
                (Some(*here), None)
            } else {
                (None, name.as_deref())
            };
            fill.execute(params![t, started, kind, list, name])?;
        }
        drop(fill);

        // 7. Live Editor versions and presets.
        for e in &s.edits {
            let gone = self.gone_at("edit", &e.uid)?;
            if e.updated.checked_mul(1000).is_none_or(|at| at <= gone) {
                continue;
            }
            let song = match e.song.as_deref().and_then(|s| s.strip_prefix("t#")).map(str::parse::<u32>) {
                Some(Ok(i)) => match row(i, &mut m)? {
                    Some(t) => Some(format!("t:{t}")),
                    None => continue,
                },
                Some(Err(_)) => continue,
                None => e.song.clone(),
            };
            let here: Option<(i64, i64)> = self.db.query_row("SELECT id, updated FROM edits WHERE uid = ?1", [&e.uid], |r| Ok((r.get(0)?, r.get(1)?))).optional()?;
            if here.is_some_and(|(_, u)| u >= e.updated) {
                continue;
            }
            if e.active
                && let Some(song) = &song
            {
                self.db.execute("UPDATE edits SET active = 0 WHERE song = ?1", [song])?;
            }
            match here {
                Some((id, _)) => self.db.execute("UPDATE edits SET song = ?2, name = ?3, effects = ?4, active = ?5, updated = ?6 WHERE id = ?1", params![id, song, e.name, e.effects, e.active, e.updated])?,
                None => self.db.execute("INSERT INTO edits (uid, song, name, effects, active, updated) VALUES (?1, ?2, ?3, ?4, ?5, ?6)", params![e.uid, song, e.name, e.effects, e.active, e.updated])?,
            };
            m.edits += 1;
        }

        // 8. Settings, key by key.
        let mut times = self.times()?;
        let mut ui = self.setting("ui")?.and_then(|v| v.as_object().cloned()).unwrap_or_default();
        let here_keys: HashMap<String, String> = self.playlist_keys()?.into_iter().map(|(id, key)| (key, format!("custom:{id}"))).collect();
        let mut ui_changed = false;
        let mut times_changed = false;
        let mut received_accounts = None;
        for (k, st) in &s.settings {
            let mine = times.get(k).and_then(Value::as_i64).unwrap_or(0);
            if st.at <= mine {
                continue;
            }
            // The same value with a newer time: its time is taken, nothing to tell.
            let differs = if let Some(name) = k.strip_prefix("ui.") {
                if LOCAL_SETTINGS.contains(&name) {
                    continue;
                }
                let value = if PLAYLIST_KEYED.contains(&name) { swap_playlist_keys(&st.value, &here_keys) } else { st.value.clone() };
                let differs = ui.insert(name.to_string(), value.clone()) != Some(value);
                ui_changed |= differs;
                differs
            } else if k == ytm_accounts::ROW {
                // After the loop: it saves its own time, once its accounts are found here.
                received_accounts = Some(st);
                continue;
            } else if SHARED_ROWS.contains(&k.as_str()) {
                let value = if PLAYLIST_KEYED.contains(&k.as_str()) {
                    swap_playlist_keys(&st.value, &here_keys)
                } else if k == crate::sync::DIRECTIONS {
                    self.directions_from(s, &st.value)?
                } else {
                    st.value.clone()
                };
                let differs = self.setting(k)?.as_ref() != Some(&value);
                if differs {
                    self.set_setting(k, &value)?;
                }
                differs
            } else {
                continue;
            };
            times.insert(k.clone(), st.at.into());
            times_changed = true;
            m.settings += usize::from(differs);
        }
        if ui_changed {
            let ui = Value::Object(ui);
            ensure!(ui.to_string().len() <= 256 * 1024, "Bad sync file (settings too big)");
            self.set_setting("ui", &ui)?;
        }
        if times_changed {
            self.set_setting(TIMES, &Value::Object(times))?;
        }
        if let Some(row) = received_accounts {
            m.settings += usize::from(self.receive_accounts(s, row, self.shared_setting_time(crate::sync::DIRECTIONS)?)?);
        }
        // Last: what this file brought of the user's (plays, ratings, lists) holds its songs.
        m.deleted += self.drop_left_imports()?;
        // An older PC may send a song backwards. Only those new here, once everything is in: the file may bring the
        // proof of the artist too.
        self.turn_songs_backwards(Some(&inserted))?;
        Ok(m)
    }

    fn has_ids(&self, track: i64, ids: &BTreeMap<Source, String>) -> Result<bool> {
        let mut stmt = self.db.prepare_cached("SELECT 1 FROM track_ids WHERE track_id = ?1 AND source = ?2 AND source_id = ?3")?;
        for (s, id) in ids {
            if !stmt.exists(params![track, s.as_str(), id])? {
                return Ok(false);
            }
        }
        Ok(true)
    }
}

/// What the backup at `from` holds, for `Library::merge_backup`: apart, since a big one takes a while to copy and bring up
/// to date, and the open library (at `library`) needs no lock for it. The backup is only read, an older one brought up to
/// date in a copy: beside the library, the folder every system lets the app write in (Android refuses the temporary one).
pub fn read_backup(from: &Path, library: &Path, now: i64) -> Result<Snapshot> {
    let source = open_backup(from)?;
    let folder = library.with_file_name(format!("legato-add-backup-{}-{now}", std::process::id()));
    std::fs::create_dir_all(&folder)?;
    let taken = (|| {
        let copy = folder.join("library.db");
        copy_to(&source, &copy)?;
        Library::open(&copy)?.snapshot("backup", "backup", Accounts::default(), None)
    })();
    let _ = std::fs::remove_dir_all(&folder);
    taken
}

/// Snapshot → file bytes: gzip'd JSON, sealed when a key is given.
pub fn encode(s: &Snapshot, key: Option<&Key>) -> Result<Vec<u8>> {
    let mut gz = GzEncoder::new(Vec::new(), Compression::default());
    serde_json::to_writer(&mut gz, s)?;
    let packed = gz.finish()?;
    let mut out = MAGIC.to_vec();
    match key {
        Some(k) => {
            out.push(1);
            out.extend(seal(k, &packed)?);
        }
        None => {
            out.push(0);
            out.extend(packed);
        }
    }
    Ok(out)
}

/// File bytes → snapshot. A sealed file needs the key; a plain one is refused when a key is expected (no downgrade).
pub fn decode(bytes: &[u8], key: Option<&Key>) -> Result<Snapshot> {
    ensure!(bytes.len() > 7 && &bytes[..6] == MAGIC, "Not a Legato sync file");
    let sealed = bytes[6] == 1;
    let packed = match (bytes[6], key) {
        (1, Some(k)) => open(k, &bytes[7..])?,
        (1, None) => bail!("This sync file is protected by a password"),
        (0, None) => bytes[7..].to_vec(),
        (0, Some(_)) => bail!("Unprotected sync file where protected ones are expected: ignored"),
        _ => bail!("Unknown sync file"),
    };
    let mut json = Vec::new();
    GzDecoder::new(packed.as_slice()).take(MAX_SNAPSHOT + 1).read_to_end(&mut json).context("Damaged sync file")?;
    ensure!(json.len() as u64 <= MAX_SNAPSHOT, "Sync file too big");
    let mut s: Snapshot = serde_json::from_slice(&json).context("Damaged sync file")?;
    // Secrets travel sealed only (ours never writes them in a plain file): any in one are someone else's, ignored.
    // Nor does an open file say which list holds the user's likes.
    if !sealed {
        s.secrets = None;
        s.own_likes = None;
    }
    Ok(s)
}

/// Raw payload for the network exchange (already end-to-end sealed by the code): gzip'd JSON.
pub fn pack(s: &Snapshot) -> Result<Vec<u8>> {
    let mut gz = GzEncoder::new(Vec::new(), Compression::default());
    serde_json::to_writer(&mut gz, s)?;
    Ok(gz.finish()?)
}

pub fn unpack(bytes: &[u8]) -> Result<Snapshot> {
    let mut json = Vec::new();
    GzDecoder::new(bytes).take(MAX_SNAPSHOT + 1).read_to_end(&mut json).context("Damaged sync data")?;
    ensure!(json.len() as u64 <= MAX_SNAPSHOT, "Sync data too big");
    serde_json::from_slice(&json).context("Damaged sync data")
}

/// 32-byte file key, derived from the user's password.
pub type Key = [u8; 32];

/// What Argon2id spends on one key.
#[derive(Debug, Clone, Copy)]
pub struct KeyCost {
    pub memory_kib: u32,
    pub passes: u32,
}

/// 64 MiB, 3 passes (above OWASP's 19 MiB / 2 minimum: a copied OneDrive file, or a shared link, can be attacked
/// offline for as long as anyone likes). About 0.2 s once per unlock.
pub const KEY_COST: KeyCost = KeyCost { memory_kib: 64 * 1024, passes: 3 };

/// Argon2id over the password with a salt: the sync folder's, or a protected share's own.
pub fn derive_key(password: &str, salt: &[u8], cost: KeyCost) -> Result<Key> {
    let mut key = [0u8; 32];
    let params = argon2::Params::new(cost.memory_kib, cost.passes, 1, Some(32)).map_err(|e| anyhow!("Key derivation failed: {e}"))?;
    argon2::Argon2::new(argon2::Algorithm::Argon2id, argon2::Version::V0x13, params)
        .hash_password_into(password.as_bytes(), salt, &mut key)
        .map_err(|e| anyhow!("Key derivation failed: {e}"))?;
    Ok(key)
}

fn seal(key: &Key, plain: &[u8]) -> Result<Vec<u8>> {
    let cipher = ChaCha20Poly1305::new_from_slice(key).map_err(|_| anyhow!("Bad key"))?;
    // Random nonce per file write: 96 bits, no realistic repeat at this rate.
    let nonce: [u8; 12] = rand::random();
    let mut out = nonce.to_vec();
    out.extend(cipher.encrypt(&Nonce::from(nonce), plain).map_err(|_| anyhow!("Encrypt failed"))?);
    Ok(out)
}

fn open(key: &Key, sealed: &[u8]) -> Result<Vec<u8>> {
    ensure!(sealed.len() > 12, "Damaged sync file");
    let cipher = ChaCha20Poly1305::new_from_slice(key).map_err(|_| anyhow!("Bad key"))?;
    let nonce: [u8; 12] = sealed[..12].try_into()?;
    cipher.decrypt(&Nonce::from(nonce), &sealed[12..]).map_err(|_| anyhow!("Wrong password, or a damaged file"))
}

/// Written beside, on the disk, then put in place: a power cut leaves the last file, never an empty or half one.
pub fn replace_file(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    let mut part = path.as_os_str().to_owned();
    part.push(".tmp");
    let mut file = std::fs::File::create(&part)?;
    file.write_all(bytes)?;
    file.sync_all()?;
    drop(file);
    std::fs::rename(&part, path)
}

/// The sync folder's description (`sync.json`): protected or not; if so, the salt and a check to verify a password.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Manifest {
    pub format: u32,
    pub protected: bool,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub salt: Option<String>,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub check: Option<String>,
}

/// What a protected folder's `check` seals to prove the password. A label inside folders already written (it cannot be
/// resealed without the password), not shown anywhere: its old wording stays on purpose (2026-11-13).
const CHECK: &[u8] = b"music-app-sync";
const MANIFEST: &str = "sync.json";

impl Manifest {
    pub fn plain() -> Self {
        Self { format: FORMAT, protected: false, salt: None, check: None }
    }

    /// The one in `folder`; None: nobody syncs there yet. One that is there but can't be read (still arriving, damaged) is
    /// an error, never taken for none: a new one written over it would lock every other PC out.
    pub fn read(folder: &Path) -> Result<Option<Self>> {
        match std::fs::read(folder.join(MANIFEST)) {
            Ok(bytes) => serde_json::from_slice(&bytes).map(Some).context("The sync folder's sync.json can't be read"),
            Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
            Err(error) => Err(error).context("The sync folder can't be read"),
        }
    }

    pub fn write(&self, folder: &Path) -> Result<()> {
        Ok(replace_file(&folder.join(MANIFEST), &serde_json::to_vec_pretty(self)?)?)
    }

    /// The key a round uses, from the one this PC keeps (None: a folder without a password). Any other pair stops the round
    /// before a file is read or written: with another key every file would look damaged and nobody could read this PC's; and a
    /// folder that lost its password may be someone else's doing, this PC's library must not go there in clear by itself.
    pub fn round_key(&self, kept: Option<Key>) -> Result<Option<Key>> {
        match (self.protected, kept) {
            (true, Some(key)) if self.opens_with(&key) => Ok(Some(key)),
            (true, _) => bail!("Enter the sync password on this PC"),
            (false, Some(_)) => bail!("This sync folder had a password and has none now"),
            (false, None) => Ok(None),
        }
    }

    /// New protected folder: fresh salt, the key, and a check sealed with it.
    pub fn protected(password: &str) -> Result<(Self, Key)> {
        use base64::Engine;
        let salt: [u8; 16] = rand::random();
        let key = derive_key(password, &salt, KEY_COST)?;
        let b64 = base64::engine::general_purpose::STANDARD;
        Ok((Self { format: FORMAT, protected: true, salt: Some(b64.encode(salt)), check: Some(b64.encode(seal(&key, CHECK)?)) }, key))
    }

    /// The key for this folder if `password` is right.
    pub fn unlock(&self, password: &str) -> Result<Key> {
        use base64::Engine;
        let b64 = base64::engine::general_purpose::STANDARD;
        let (Some(salt), Some(_)) = (&self.salt, &self.check) else { bail!("This sync folder has no password") };
        let key = derive_key(password, &b64.decode(salt)?, KEY_COST)?;
        ensure!(self.opens_with(&key), "Wrong password");
        Ok(key)
    }

    /// `key` is this folder's.
    pub fn opens_with(&self, key: &Key) -> bool {
        use base64::Engine;
        let check = self.check.as_ref().and_then(|check| base64::engine::general_purpose::STANDARD.decode(check).ok());
        check.and_then(|check| open(key, &check).ok()).as_deref() == Some(CHECK)
    }
}

/// OneDrive folders on this PC, from the variables OneDrive sets (personal and work or school), existing or not.
pub fn onedrive_folders(var: impl Fn(&str) -> Option<String>) -> Vec<PathBuf> {
    let mut out: Vec<PathBuf> = Vec::new();
    for name in ["OneDriveConsumer", "OneDrive", "OneDriveCommercial"] {
        if let Some(p) = var(name).map(|v| v.trim().to_string()).filter(|v| !v.is_empty()).map(PathBuf::from)
            && !out.contains(&p)
        {
            out.push(p);
        }
    }
    out
}

/// Plays are recorded when a listen ends, stamped with its start: a push looks back this far for them.
const PLAYS_BACK_MS: i64 = 3_600_000;

/// A live push (`docs/sync-mode.md` › Live): only what changed after `since` (unix ms), merged by the same `merge`.
/// What it leaves out means "no news", never "deleted"; songs added by hand outside a playlist wait for the round.
pub fn changes_since(s: &Snapshot, since: i64) -> Snapshot {
    let mut used: Vec<u32> = Vec::new();
    let mut map = HashMap::new();
    let mut keep = |i: u32| *map.entry(i).or_insert_with(|| {
        used.push(i);
        used.len() as u32 - 1
    });
    let playlists = s
        .playlists
        .iter()
        .filter(|p| p.updated > since || p.added.iter().any(|(_, at)| *at > since))
        .map(|p| PlaylistSnap { tracks: p.tracks.iter().map(|i| keep(*i)).collect(), added: p.added.iter().map(|(i, at)| (keep(*i), *at)).collect(), ..p.clone() })
        .collect();
    let prefs = s.prefs.iter().filter(|p| p.2 > since).map(|(i, p, at)| (keep(*i), p.clone(), *at)).collect();
    let ratings = s.ratings.iter().filter(|r| r.2 > since).map(|(i, st, at)| (keep(*i), *st, *at)).collect();
    let plays = s.plays.iter().filter(|p| p.1 * 1000 > since - PLAYS_BACK_MS).map(|(i, st, ms, c)| (keep(*i), *st, *ms, *c)).collect();
    let play_from = s.play_from.iter().filter(|p| p.1 * 1000 > since - PLAYS_BACK_MS).map(|(i, st, kind, name)| (keep(*i), *st, kind.clone(), name.clone())).collect();
    let edits = s
        .edits
        .iter()
        .filter(|e| e.updated * 1000 > since)
        .map(|e| {
            let song = match e.song.as_deref().and_then(|x| x.strip_prefix("t#")).and_then(|x| x.parse::<u32>().ok()) {
                Some(i) => Some(format!("t#{}", keep(i))),
                None => e.song.clone(),
            };
            EditSnap { song, ..e.clone() }
        })
        .collect();
    let directions_moved = s.settings.get(crate::sync::DIRECTIONS).is_some_and(|st| st.at > since);
    Snapshot {
        format: s.format,
        device: s.device.clone(),
        device_name: s.device_name.clone(),
        at: s.at,
        library: Vec::new(),
        playlists,
        gone: s.gone.iter().filter(|g| g.at > since).cloned().collect(),
        removed: s.removed.iter().filter(|r| r.at > since).cloned().collect(),
        prefs,
        ratings,
        plays,
        play_from,
        edits,
        // The accounts go with the directions: those are by this PC's numbers.
        settings: s.settings.iter().filter(|(k, st)| st.at > since || (directions_moved && *k == ytm_accounts::ROW)).map(|(k, st)| (k.clone(), st.clone())).collect(),
        accounts: s.accounts.clone(),
        secrets: None,
        now: None,
        own_likes: s.own_likes.clone(),
        profile: s.profile.clone(),
        // Last: `keep` above has seen every index.
        // A bad index of our own: no songs, so the merge refuses it rather than shift them.
        tracks: used.iter().map(|i| s.tracks.get(*i as usize).cloned()).collect::<Option<_>>().unwrap_or_default(),
    }
}

/// Extension of a PC's file in the sync folder.
pub const FILE_EXT: &str = "legatosync";

/// A PC's file in the sync folder: its id, filesystem-safe.
pub fn device_file(device: &str) -> Option<String> {
    (device.len() == 32 && device.bytes().all(|b| b.is_ascii_hexdigit())).then(|| format!("{device}.{FILE_EXT}"))
}

/// The other PCs' files in the sync folder.
pub fn other_files(folder: &Path, me: &str) -> Vec<PathBuf> {
    let mine = device_file(me);
    let mut files: Vec<PathBuf> = std::fs::read_dir(folder)
        .map(|entries| {
            entries
                .filter_map(Result::ok)
                .map(|entry| entry.path())
                .filter(|path| path.extension().is_some_and(|x| x == FILE_EXT))
                .filter(|path| path.file_name().and_then(|n| n.to_str()).is_some_and(|n| Some(n) != mine.as_deref()))
                .collect()
        })
        .unwrap_or_default();
    files.sort();
    files
}

/// A file nobody could read counts as unreadable once it stayed the same this long (ms): before, the cloud may still be
/// writing it.
const STILL_WRITTEN: i64 = 150_000;

/// Another PC's file no round can read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Unreadable {
    /// Its name in the folder (`device_file`).
    pub file: String,
    pub error: String,
}

/// What the folder's rounds know of the other PCs' files. They are only ever read.
#[derive(Debug, Default)]
pub struct OtherFiles {
    /// Merged already: path → modified time.
    merged: HashMap<PathBuf, SystemTime>,
    /// Not readable: path → modified time and size, and since when (unix ms).
    failing: HashMap<PathBuf, (SystemTime, usize, i64)>,
}

impl OtherFiles {
    /// The files that changed are handed to `take`. One that can't be read or taken in keeps no other from it: it is
    /// tried again at each round, and told of once `STILL_WRITTEN` has passed.
    pub fn round(&mut self, folder: &Path, me: &str, key: Option<&Key>, now: i64, mut take: impl FnMut(&Snapshot) -> Result<Merged>) -> (Merged, Vec<Unreadable>) {
        let (mut total, mut unreadable) = (Merged::default(), Vec::new());
        let paths = other_files(folder, me);
        self.failing.retain(|path, _| paths.contains(path));
        for path in paths {
            let Ok(modified) = std::fs::metadata(&path).and_then(|m| m.modified()) else { continue };
            if self.merged.get(&path) == Some(&modified) {
                continue;
            }
            // OneDrive may still be writing it: next round.
            let Ok(bytes) = std::fs::read(&path) else { continue };
            match decode(&bytes, key).and_then(|s| take(&s)) {
                Ok(merged) => {
                    total += merged;
                    self.failing.remove(&path);
                    self.merged.insert(path, modified);
                }
                Err(error) => {
                    let since = match self.failing.get(&path) {
                        Some((at, size, since)) if (*at, *size) == (modified, bytes.len()) => *since,
                        _ => now,
                    };
                    if now - since >= STILL_WRITTEN {
                        let file = path.file_name().unwrap_or_default().to_string_lossy().into_owned();
                        unreadable.push(Unreadable { file, error: error.to_string() });
                    }
                    self.failing.insert(path, (modified, bytes.len(), since));
                }
            }
        }
        (total, unreadable)
    }
}

/// New PC id (32 hex chars).
pub fn new_device_id() -> String {
    crate::random::hex(16)
}

impl std::fmt::Display for Merged {
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        write!(f, "{} playlists, {} deleted, {} songs, {} removed, {} plays, {} edits, {} settings", self.playlists, self.deleted, self.songs, self.removed, self.plays, self.edits, self.settings)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::history::{Play, Pref};
    use crate::library::PlaylistEdit;

    /// Sync folders made by earlier versions stay openable: the same password and salt give the same key for ever.
    #[test]
    fn the_app_cost_derives_the_key_it_always_has() {
        let key = derive_key("river", b"0123456789abcdef", KEY_COST).unwrap();
        assert_eq!(key.iter().map(|byte| format!("{byte:02x}")).collect::<String>(), "dd4538d2454acc5af997dcbbb1e78b189e8e142bcefcc9d6e13291f4c1724444");
    }

    #[test]
    fn a_merge_sums_up_what_changed_only() {
        assert_eq!(Merged { playlists: 3, songs: 12, ..Default::default() }.summary(), "3 playlists, 12 songs");
        assert_eq!(Merged::default().summary(), "");
    }

    fn song(title: &str, yt: &str) -> Track {
        Track { title: title.into(), artist: "Artist".into(), album: None, duration_ms: Some(200_000), isrc: None, ids: BTreeMap::from([(Source::Youtube, yt.into())]), art: None, musicness: None, explicit: false }
    }

    /// The app-key path went (2026-12-01): an older version's snapshot still reads, ours carries no key.
    #[test]
    fn an_older_versions_spotify_key_is_read_and_never_written() {
        let old: Secrets = serde_json::from_str(r#"{"spotifyClientId":"abc","auddToken":"t"}"#).unwrap();
        assert_eq!(old.spotify_client_id.as_deref(), Some("abc"));
        let accounts: Accounts = serde_json::from_str(r#"{"spotify":true,"youtube":false}"#).unwrap();
        assert!(accounts.spotify);
        let ours = serde_json::to_string(&Secrets { audd_token: old.audd_token, ..Default::default() }).unwrap();
        assert_eq!(ours, r#"{"auddToken":"t"}"#);
        // The two fields older versions require stay.
        assert_eq!(serde_json::to_string(&Accounts::default()).unwrap(), r#"{"spotify":false,"youtube":false}"#);
    }

    #[test]
    fn a_snapshot_is_one_profiles_and_older_files_the_firsts() {
        let library = Library::in_memory().unwrap();
        library.set_setting("ui", &serde_json::json!({ "theme": "dark", "language": "fr" })).unwrap();
        library.stamp_all_settings(5).unwrap();
        let mut mine = snap(&library);
        // The first profile's names none, as before profiles: an older app reads it, and its files are the first's.
        let written = serde_json::to_value(&mine).unwrap();
        assert!(written.get("profile").is_none(), "{written}");
        let older: Snapshot = serde_json::from_value(written).unwrap();
        assert_eq!(older.profile_uid(), MAIN_UID);
        assert!(older.is_of(MAIN_UID).is_ok());
        let other = "0123456789abcdef0123456789abcdef";
        assert_eq!(older.is_of(other).unwrap_err().to_string(), OTHER_PROFILE);
        mine.profile = Some(other.into());
        assert!(mine.is_of(other).is_ok() && mine.is_of(MAIN_UID).is_err());
        assert_eq!(decode(&encode(&mine, None).unwrap(), None).unwrap().profile_uid(), other);
        assert_eq!(changes_since(&mine, 0).profile_uid(), other);
        // The shared settings stay out of another profile's snapshot, the rest travels.
        assert!(mine.settings.contains_key("ui.theme"));
        mine.without_shared_settings();
        assert!(!mine.settings.contains_key("ui.theme") && mine.settings.contains_key("ui.language"), "{:?}", mine.settings.keys());
        assert_eq!(profile_folder(Path::new("/sync"), MAIN_UID), Path::new("/sync"));
        assert_eq!(profile_folder(Path::new("/sync"), other), Path::new("/sync").join(other));
    }

    #[test]
    fn cover_layouts_travel_with_their_playlists() -> Result<()> {
        let row = crate::cover_layouts::ROW;
        let (here, there) = (Library::in_memory()?, Library::in_memory()?);
        // Another playlist first there: the same one has another row id on each computer.
        there.edit_playlist(crate::library::PlaylistEdit::Create { name: "Other".into() })?;
        let id = here.edit_playlist(crate::library::PlaylistEdit::Create { name: "Road".into() })?.unwrap();
        here.save_shared_setting(row, &serde_json::json!({ format!("custom:{id}"): "split", "youtube:a": "vinyl" }), 100)?;
        there.merge(&snap(&here))?;
        let theirs = there.playlist_keys()?.len();
        assert_eq!(theirs, 2);
        let road = there.playlists()?.into_iter().find(|p| p.name == "Road").unwrap().id;
        assert_eq!(there.setting(row)?.unwrap(), serde_json::json!({ format!("custom:{road}"): "split", "youtube:a": "vinyl" }));
        // An older version's snapshot has no such row: nothing changes.
        let mut older = snap(&here);
        older.settings.remove(row);
        there.merge(&older)?;
        assert!(there.setting(row)?.is_some());
        Ok(())
    }

    fn snap(lib: &Library) -> Snapshot {
        lib.snapshot(&"a".repeat(32), "PC", Accounts::default(), None).unwrap()
    }

    fn names(lib: &Library) -> Vec<String> {
        let mut v: Vec<String> = lib.playlists().unwrap().into_iter().map(|p| p.name).collect();
        v.sort();
        v
    }

    #[test]
    fn the_last_song_travels_for_pick_up() -> Result<()> {
        let a = Library::in_memory()?;
        let b = Library::in_memory()?;
        let x = a.upsert_track(&song("X", "x1"))?;
        // Saved by an older app (no time): nothing offered.
        a.set_setting("session", &serde_json::json!({ "ids": [x], "index": 0, "positionMs": 61_000 }))?;
        assert_eq!(snap(&a).now, None);
        a.set_setting("session", &serde_json::json!({ "ids": [5, x], "index": 1, "positionMs": 61_000, "at": 1_700 }))?;
        let now = snap(&a).now.unwrap();
        assert_eq!((now.track.title.as_str(), now.position_ms, now.at), ("X", 61_000, 1_700));
        // The other PC after a merge: its own row. A song from outside the library: as saved, no file path, no row.
        b.merge(&snap(&a))?;
        assert!(b.pickup_row(&now)?.is_some());
        assert_eq!(b.pickup_row(&now)?, b.find(&song("X", "x1"))?);
        let radio = serde_json::json!({ "id": -3, "title": "R", "artist": "Artist", "album": null, "durationMs": 1000, "isrc": null, "ids": { "youtube": "r1", "local": "C:/r.mp3" } });
        a.set_setting("session", &serde_json::json!({ "ids": [-3], "remote": [radio], "index": 0, "positionMs": 0, "at": 1_800 }))?;
        let now = snap(&a).now.unwrap();
        assert_eq!(now.track.ids, BTreeMap::from([(Source::Youtube, "r1".to_string())]));
        assert_eq!(b.pickup_row(&now)?, None);
        Ok(())
    }

    /// The most a merge can have to fill (made-up data, on disk). `cargo test -p music-core --release -- --ignored --nocapture filling_origins`.
    #[test]
    #[ignore]
    fn filling_origins_of_fifty_thousand_plays() -> Result<()> {
        let dir = tempfile::tempdir()?;
        let (a, b) = (Library::open(dir.path().join("a.db"))?, Library::open(dir.path().join("b.db"))?);
        // The same 500 songs and 50,000 plays on both; only the first knows where they were started.
        for library in [&a, &b] {
            library.tx(|| (0..500).try_for_each(|n| library.upsert_track(&song(&format!("Song {n}"), &format!("id{n}"))).map(drop)))?;
            library.db.execute_batch("INSERT INTO plays (track_id, started_at, listened_ms, completed) WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 49999) SELECT (SELECT min(id) FROM tracks) + i % 500, 1000 + i * 200, 180000, 1 FROM n")?;
        }
        let list = a.edit_playlist(PlaylistEdit::Create { name: "Gym".into() })?.expect("a new playlist has an id");
        a.db.execute("UPDATE plays SET from_kind = iif(id % 2, 'album', 'playlist'), from_name = iif(id % 2, 'Harbour', NULL), from_id = iif(id % 2, NULL, ?1)", [list])?;
        let file = snap(&a);
        assert_eq!((file.plays.len(), file.play_from.len()), (50_000, 50_000));
        for pass in ["filling them", "nothing left to fill"] {
            let start = std::time::Instant::now();
            b.merge(&file)?;
            eprintln!("merge of 50,000 plays with origins, {pass}: {:?}", start.elapsed());
        }
        assert_eq!(b.db.query_row("SELECT count(*) FROM plays WHERE from_kind IS NOT NULL", [], |r| r.get::<_, i64>(0))?, 50_000);
        Ok(())
    }

    /// A listen as every PC knows it: the song's id on YouTube, when.
    fn listens(lib: &Library) -> Result<Vec<(String, i64)>> {
        let mut stmt = lib.db.prepare("SELECT i.source_id, p.started_at FROM plays p JOIN track_ids i ON i.track_id = p.track_id ORDER BY p.started_at, i.source_id")?;
        Ok(stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?)
    }

    #[test]
    fn two_pcs_at_the_listens_cap_end_with_the_same_ones_and_stay_there() -> Result<()> {
        let (a, b) = (Library::in_memory()?, Library::in_memory()?);
        for library in [&a, &b] {
            library.tx(|| (0..500).try_for_each(|n| library.upsert_track(&song(&format!("Song {n}"), &format!("id{n}"))).map(drop)))?;
        }
        // Each at the cap over the same months. Every fourth second is on both, with another song: the cut falls in such ties.
        let fill = "INSERT INTO plays (track_id, started_at, listened_ms, completed) WITH RECURSIVE n(i) AS (SELECT 0 UNION ALL SELECT i + 1 FROM n WHERE i < 49999) SELECT (SELECT min(id) FROM tracks) + (i + ?1) % 500, 1000 + i * 40 + (i % 4 != 0) * ?1, 180000, 1 FROM n";
        a.db.execute(fill, [0])?;
        b.db.execute(fill, [7])?;
        a.merge(&snap(&b))?;
        b.merge(&snap(&a))?;
        let same = listens(&a)?;
        assert!(same.len() >= 50_000 && same == listens(&b)?, "{} and {}", same.len(), listens(&b)?.len());
        // A listen on each drops the oldest there. The other PC's file still holds what was dropped: it neither comes back nor
        // counts as news, and nothing more leaves.
        for (library, at) in [(&a, 9_000_000), (&b, 9_000_100)] {
            let id = library.find(&song("Song 3", "id3"))?.unwrap();
            library.record_play(&Play { track_id: id, started_at: at, listened_ms: 60_000, completed: true, ..Default::default() })?;
        }
        assert_eq!(a.merge(&snap(&b))?.plays, 1);
        assert_eq!(b.merge(&snap(&a))?.plays, 1);
        let same = listens(&a)?;
        assert!(same == listens(&b)?);
        assert_eq!(same.last().unwrap().1, 9_000_100);
        let before = (a.versions.history(), b.versions.history());
        assert!(!a.merge(&snap(&b))?.any() && !b.merge(&snap(&a))?.any());
        assert_eq!((a.versions.history(), b.versions.history()), before, "nothing written");
        // A smaller library that kept older listens, from before: its file brings none of them, nor its songs only they name.
        let c = Library::in_memory()?;
        let old = c.upsert_track(&Track { ids: BTreeMap::new(), ..song("Only there", "") })?;
        c.record_play(&Play { track_id: old, started_at: 10, listened_ms: 60_000, completed: true, from_kind: Some("album".into()), from_name: Some("Harbour".into()), ..Default::default() })?;
        assert!(!a.merge(&snap(&c))?.any());
        Ok(())
    }

    #[test]
    fn the_mark_moves_with_everything_a_snapshot_says_and_nothing_else() -> Result<()> {
        let library = Library::in_memory()?;
        let x = library.upsert_track(&song("X", "x1"))?;
        let y = library.upsert_track(&song("Y", "y1"))?;
        let list = library.edit_playlist(PlaylistEdit::Create { name: "Gym".into() })?.unwrap();
        library.save_playlist(Source::Youtube, "PL1", "Imported", &[song("X", "x1")])?;
        let imported = library.playlists()?.into_iter().find(|p| p.name == "Imported").unwrap().id;
        let session = |index: usize, position: u64, paused: bool| library.set_setting("session", &serde_json::json!({ "ids": [x, y], "index": index, "positionMs": position, "at": 1_000 + position, "paused": paused }));
        // What a round compares: the snapshot without its time.
        let said = || {
            let s = snap(&library);
            serde_json::to_string(&Snapshot { at: 0, now: s.now.clone().map(NowSnap::settled), ..s }).unwrap()
        };
        session(0, 1_000, false)?;
        let changes: [(&str, &dyn Fn() -> Result<()>); 15] = [
            ("a rating", &|| library.set_rating(x, 8)),
            ("a preference", &|| library.set_pref(x, Some(Pref::Less))),
            ("a listen", &|| library.record_play(&Play { track_id: x, started_at: 1_000, listened_ms: 1, completed: true, ..Default::default() })),
            ("a song in a playlist", &|| library.edit_playlist(PlaylistEdit::Add { id: list, track_ids: vec![x] }).map(drop)),
            ("a song added to an imported playlist", &|| library.edit_playlist(PlaylistEdit::Add { id: imported, track_ids: vec![y] }).map(drop)),
            ("a playlist deleted", &|| library.edit_playlist(PlaylistEdit::Delete { id: list }).map(drop)),
            ("a Live Editor version", &|| library.save_edit(None, Some(&format!("t:{x}")), "Slow", "{}", 5).map(drop)),
            ("a setting", &|| library.save_ui_settings(&serde_json::json!({ "theme": "dark" }), 1_000)),
            ("a shared row without its time", &|| library.set_setting("ytm_accounts", &serde_json::json!(["a"]))),
            ("a deletion alone", &|| library.gone("playlist", "youtube:PL9")),
            ("a pause", &|| session(0, 2_000, true)),
            ("a move while paused", &|| session(0, 3_000, true)),
            ("the next song", &|| session(1, 0, false)),
            ("history cleared", &|| library.clear_history()),
            ("a song removed", &|| library.remove_track(x)),
        ];
        for (what, change) in changes {
            let before = (library.snapshot_mark()?, said());
            assert_eq!(library.snapshot_mark()?, before.0, "reading moves nothing");
            change()?;
            assert_ne!(said(), before.1, "{what} travels");
            assert_ne!(library.snapshot_mark()?, before.0, "{what} is seen");
        }
        let before = (library.snapshot_mark()?, said());
        for position in 1..5 {
            session(1, position * 5_000, false)?;
            library.set_setting("sync", &serde_json::json!({ "peers": [position] }))?;
        }
        assert!(!library.merge(&snap(&library))?.any());
        assert_eq!((library.snapshot_mark()?, said()), before, "a song playing, a sync noted, a merge with nothing new");
        Ok(())
    }

    /// The songs read all at once and one by one, as before Dec 2026: the same file to the byte, or every synced PC would
    /// see a change that isn't one.
    #[test]
    fn a_snapshot_is_the_same_with_its_songs_read_at_once() -> Result<()> {
        let library = Library::in_memory()?;
        let all_ids = [(Source::Youtube, "zz"), (Source::Apple, "1"), (Source::Spotify, "s"), (Source::Local, "C:/a.mp3")];
        let full = Track { album: Some("Harbour".into()), isrc: Some("AAAAA0000001".into()), art: Some("https://example.invalid/a.jpg".into()), ids: all_ids.map(|(s, id)| (s, id.to_string())).into(), ..song("Full", "") };
        let full = library.upsert_track(&full)?;
        // Two more ids from one source on one song, neither in alphabetical order; a source this version doesn't know.
        for (source, id) in [("youtube", "mm"), ("youtube", "aa"), ("future", "f1")] {
            library.db.execute("INSERT INTO track_ids (source, source_id, track_id) VALUES (?1, ?2, ?3)", params![source, id, full])?;
        }
        let bare = library.upsert_track(&Track { duration_ms: None, ..song("Bare", "b1") })?;
        let file = library.upsert_track(&Track { ids: BTreeMap::from([(Source::Local, "C:/f.mp3".into())]), ..song("File", "") })?;
        let unused = library.upsert_track(&Track { ids: BTreeMap::from([(Source::Local, "C:/u.mp3".into())]), ..song("File nothing names", "") })?;
        let played = library.upsert_track(&Track { ids: BTreeMap::from([(Source::Local, "C:/p.mp3".into())]), ..song("Playing", "") })?;
        let list = library.edit_playlist(PlaylistEdit::Create { name: "Gym".into() })?.unwrap();
        library.edit_playlist(PlaylistEdit::Add { id: list, track_ids: vec![file, bare] })?;
        library.save_playlist(Source::Youtube, "PL1", "Imported", &[song("Y", "y1")])?;
        let imported = library.playlists()?.into_iter().find(|p| p.name == "Imported").unwrap().id;
        library.edit_playlist(PlaylistEdit::Add { id: imported, track_ids: vec![full] })?;
        library.set_rating(file, 7)?;
        library.set_pref(bare, Some(Pref::Never))?;
        library.record_play(&Play { track_id: file, started_at: 1_000, listened_ms: 60_000, completed: true, from_kind: Some("playlist".into()), from_id: Some(list), ..Default::default() })?;
        library.save_edit(None, Some(&format!("t:{full}")), "Slow", "{}", 5)?;
        // A version of a song gone since: left out both ways.
        library.save_edit(None, Some("t:9999"), "Lost", "{}", 5)?;
        library.set_setting("session", &serde_json::json!({ "ids": [played], "index": 0, "positionMs": 5, "at": 1_700 }))?;
        let written = |refs| -> Result<String> {
            let s = library.snapshot_from(refs, &"a".repeat(32), "PC", Accounts::default(), None)?;
            Ok(serde_json::to_string(&Snapshot { at: 0, ..s })?)
        };
        let (at_once, one_by_one) = (written(Refs::read_all(&library)?)?, written(Refs::default())?);
        assert_eq!(at_once, one_by_one);
        assert!(at_once.contains("\"Playing\"") && at_once.contains("\"aa\"") && !at_once.contains("nothing names"), "{unused}: {at_once}");
        Ok(())
    }

    #[test]
    fn where_a_play_came_from_travels_beside_it_and_is_never_undone() -> Result<()> {
        let (a, b) = (Library::in_memory()?, Library::in_memory()?);
        // Other ids on the second PC.
        b.edit_playlist(PlaylistEdit::Create { name: "Chill".into() })?;
        let x = a.upsert_track(&song("X", "x1"))?;
        let gym = a.edit_playlist(PlaylistEdit::Create { name: "Gym".into() })?.unwrap();
        a.edit_playlist(PlaylistEdit::Add { id: gym, track_ids: vec![x] })?;
        let heard = |started_at| Play { track_id: x, started_at, listened_ms: 60_000, completed: true, ..Default::default() };
        a.record_play(&Play { from_kind: Some("playlist".into()), from_id: Some(gym), ..heard(1_000) })?;
        a.record_play(&Play { from_kind: Some("album".into()), from_name: Some("Harbour".into()), ..heard(2_000) })?;
        let new = snap(&a);
        // As an older app writes it: the same file without the field, which this one still reads.
        let mut file = serde_json::to_value(&new)?;
        assert!(file.as_object_mut().unwrap().remove("playFrom").is_some());
        let old: Snapshot = serde_json::from_value(file)?;
        assert!(old.play_from.is_empty());

        // Where one play came from: kind, playlist id, name.
        type PlayedFrom = (Option<String>, Option<i64>, Option<String>);
        let sources = |lib: &Library| -> Result<Vec<PlayedFrom>> { Ok(lib.plays()?.into_iter().map(|p| (p.from_kind, p.from_id, p.from_name)).collect()) };
        b.merge(&old)?;
        assert_eq!(sources(&b)?, [(None, None, None), (None, None, None)]);
        b.merge(&new)?;
        let there = b.playlists()?.into_iter().find(|p| p.name == "Gym").unwrap().id;
        assert_ne!(there, gym);
        let kept = [(Some("playlist".into()), Some(there), None), (Some("album".into()), None, Some("Harbour".into()))];
        assert_eq!(sources(&b)?, kept);
        // The older app's file again, then another word on the same plays: neither undoes it.
        b.merge(&old)?;
        let mut other = new.clone();
        for from in &mut other.play_from {
            (from.2, from.3) = ("radio".into(), Some("Elsewhere".into()));
        }
        b.merge(&other)?;
        assert_eq!(sources(&b)?, kept);
        // Back on the first PC, its own ids.
        a.merge(&snap(&b))?;
        assert_eq!(sources(&a)?[0], (Some("playlist".into()), Some(gym), None));
        // A change-only snapshot carries it for the plays it carries.
        assert_eq!(changes_since(&new, 0).play_from.len(), 2);
        Ok(())
    }

    /// Dec 2026, a phone's log: "3 songs, 3 plays" merged every few seconds. A PC's file song travels with no id; each
    /// scan on the phone took the row (no source) and its listens, the next live push brought both back, told each time.
    #[test]
    fn a_file_songs_listens_from_another_pc_survive_a_scan_here() -> Result<()> {
        let (pc, phone) = (Library::in_memory()?, Library::in_memory()?);
        let file = Track { title: "Song".into(), artist: "Artist".into(), duration_ms: Some(200_000), ids: BTreeMap::from([(Source::Local, "C:/a.mp3".into())]), ..Default::default() };
        let id = pc.upsert_track(&file)?;
        let started = now_ms() / 1000 - 10;
        pc.record_play(&Play { track_id: id, started_at: started, listened_ms: 60_000, completed: true, ..Default::default() })?;
        let push = changes_since(&snap(&pc), now_ms() - 5_000);
        assert_eq!((phone.merge(&push)?.songs, phone.plays()?.len()), (1, 1));
        phone.replace_local_keeping(&[], &[])?;
        assert_eq!(phone.plays()?.len(), 1);
        assert!(!phone.merge(&push)?.any());
        Ok(())
    }

    #[test]
    fn playlists_songs_and_history_travel_both_ways() -> Result<()> {
        let a = Library::in_memory()?;
        let b = Library::in_memory()?;
        let x = a.upsert_track(&song("X", "x1"))?;
        let gym = a.edit_playlist(PlaylistEdit::Create { name: "Gym".into() })?.unwrap();
        a.edit_playlist(PlaylistEdit::Add { id: gym, track_ids: vec![x] })?;
        a.record_play(&Play { track_id: x, started_at: 1_000, listened_ms: 60_000, completed: true, ..Default::default() })?;
        a.save_playlist(Source::Youtube, "PL1", "Imported", &[song("Y", "y1")])?;
        b.edit_playlist(PlaylistEdit::Create { name: "Chill".into() })?;

        let m = b.merge(&snap(&a))?;
        assert_eq!((m.playlists, m.plays), (2, 1));
        assert_eq!(names(&b), ["Chill", "Gym", "Imported"]);
        let gym_b = b.playlists()?.into_iter().find(|p| p.name == "Gym").unwrap();
        assert!(gym_b.custom);
        assert_eq!(b.playlist_tracks(gym_b.id)?[0].track.title, "X");
        a.merge(&snap(&b))?;
        assert_eq!(names(&a), ["Chill", "Gym", "Imported"]);
        // Merging again changes nothing (history counted once) and writes nothing.
        let before = (b.versions.library(), b.versions.history());
        assert!(!b.merge(&snap(&a))?.any());
        assert_eq!((b.versions.library(), b.versions.history()), before);
        assert_eq!(b.plays()?.len(), 1);
        Ok(())
    }

    #[test]
    fn a_title_turned_on_one_pc_and_not_the_other_stays_as_each_has_it() -> Result<()> {
        let (turned, old) = (Library::in_memory()?, Library::in_memory()?);
        let list = |lib: &Library, title: &str, artist: &str| lib.save_playlist(Source::Youtube, "p1", "Edits", &[Track { artist: artist.into(), ..song(title, "v1") }]);
        list(&turned, "like that *slowed*", "doja cat")?;
        list(&old, "doja cat *slowed*", "like that")?;
        for _ in 0..2 {
            turned.merge(&snap(&old))?;
            old.merge(&snap(&turned))?;
        }
        assert_eq!(titles_sorted(&turned)?, ["like that *slowed*"]);
        assert_eq!(titles_sorted(&old)?, ["doja cat *slowed*"]);
        Ok(())
    }

    /// A song only a video named, as a pasted link saves it: the video's id and frame, no album.
    fn video_song(id: &str, title: &str, artist: &str) -> Track {
        Track { artist: artist.into(), art: Some(crate::model::youtube_art(id)), ..song(title, id) }
    }

    /// A song that makes its artist known: it has an album.
    fn album_song(id: &str, artist: &str) -> Track {
        Track { artist: artist.into(), album: Some("Album".into()), ..song("Say So", id) }
    }

    fn artist_and_title(library: &Library, song: &Track) -> Result<(String, String)> {
        let id = library.find(song)?.expect("the song is there");
        Ok(library.track(id)?.map(|row| (row.track.artist, row.track.title)).expect("the song has a source"))
    }

    #[test]
    fn a_backwards_title_new_here_arrives_the_right_way_round() -> Result<()> {
        let backwards = video_song("v1", "doja cat *slowed*", "like that");
        let right = ("doja cat".to_string(), "like that *slowed*".to_string());
        // This PC knows the artist, and its one-time pass has already run.
        let (here, older) = (Library::in_memory()?, Library::in_memory()?);
        here.upsert_track(&album_song("c1", "Doja Cat"))?;
        here.turn_backwards_titles()?;
        older.upsert_track(&backwards)?;
        here.merge(&snap(&older))?;
        assert_eq!(artist_and_title(&here, &backwards)?, right);
        // An empty library: the same file brings the proof, after the song, and a playlist alone brings another.
        let listed = video_song("v2", "doja cat *sped up*", "paint the town");
        older.upsert_track(&album_song("c1", "Doja Cat"))?;
        older.save_playlist(Source::Youtube, "p1", "Edits", std::slice::from_ref(&listed))?;
        let mut file = snap(&older);
        file.library.retain(|index| !file.tracks[*index as usize].track().ids.values().any(|id| id == "v2"));
        let empty = Library::in_memory()?;
        empty.merge(&file)?;
        assert_eq!(artist_and_title(&empty, &backwards)?, right);
        assert_eq!(artist_and_title(&empty, &listed)?, ("doja cat".to_string(), "paint the town *sped up*".to_string()));
        // The same file again adds nothing and keeps the names.
        assert_eq!(empty.merge(&file)?.songs, 0);
        assert_eq!(artist_and_title(&empty, &backwards)?, right);
        Ok(())
    }

    #[test]
    fn a_merge_renames_no_song_already_here_and_none_it_cannot_tell() -> Result<()> {
        let (here, other) = (Library::in_memory()?, Library::in_memory()?);
        let kept = video_song("v1", "doja cat *slowed*", "like that");
        here.upsert_track(&kept)?;
        other.upsert_track(&kept)?;
        other.upsert_track(&album_song("c1", "Doja Cat"))?;
        let long = Track { duration_ms: Some(10 * 60_000 + 1), ..video_song("v2", "doja cat *sped up*", "paint the town") };
        let unknown = video_song("v3", "Someone", "A Song");
        other.upsert_track(&long)?;
        other.upsert_track(&unknown)?;
        here.merge(&snap(&other))?;
        for song in [&kept, &long, &unknown] {
            assert_eq!(artist_and_title(&here, song)?, (song.artist.clone(), song.title.clone()));
        }
        Ok(())
    }

    #[test]
    fn a_library_that_ran_the_earlier_pass_runs_it_once_more() -> Result<()> {
        let library = Library::in_memory()?;
        let backwards = video_song("v1", "doja cat *slowed*", "like that");
        library.upsert_track(&backwards)?;
        library.upsert_track(&album_song("c1", "Doja Cat"))?;
        library.set_setting("backwardsTitles2", &serde_json::json!(true))?;
        assert_eq!(library.turn_backwards_titles()?, 1);
        assert_eq!(artist_and_title(&library, &backwards)?, ("doja cat".to_string(), "like that *slowed*".to_string()));
        assert_eq!(library.turn_backwards_titles()?, 0);
        Ok(())
    }

    /// `from`'s snapshot as it arrives on `to`: through a folder without a password, or sealed (a password, a paired device).
    fn arrives(from: &Library, to: &Library, sealed: bool) -> Result<()> {
        let key = sealed.then_some([7; 32]);
        to.merge(&decode(&encode(&snap(from), key.as_ref())?, key.as_ref())?)?;
        Ok(())
    }

    #[test]
    fn waiting_likes_travel_and_a_list_of_the_same_name_stays_a_list() -> Result<()> {
        let titles_in = |lib: &Library, list: i64| -> Result<Vec<String>> { Ok(lib.playlist_tracks(list)?.into_iter().map(|song| song.track.title).collect()) };
        let like = |lib: &Library, title: &str| lib.keep_in_own_likes(&[lib.upsert_track(&song(title, title))?]);
        // A list the other PC got from someone: a list here too, sealed or not.
        for sealed in [false, true] {
            let (a, b) = (Library::in_memory()?, Library::in_memory()?);
            a.playlist_with("Liked Music", [a.upsert_track(&song("Theirs", "t"))].into_iter())?;
            arrives(&a, &b, sealed)?;
            assert_eq!((names(&b), b.own_likes()?), (vec!["Liked Music".to_string()], None));
            // The likes made here have their own.
            let own = like(&b, "Mine")?;
            assert_eq!((titles_in(&b, own)?, b.playlists()?.len()), (vec!["Mine".to_string()], 2));
        }

        // Its waiting likes, sealed: this PC, with none, goes on with them, and both keep one list.
        let (a, b) = (Library::in_memory()?, Library::in_memory()?);
        like(&a, "One")?;
        arrives(&a, &b, true)?;
        let own = b.own_likes()?.unwrap();
        assert_eq!(titles_in(&b, own)?, ["One"]);
        std::thread::sleep(std::time::Duration::from_millis(5));
        // Sent from here: gone there too.
        b.edit_playlist(PlaylistEdit::RemoveTrack { id: own, track_id: b.playlist_track_ids(own)?[0] })?;
        arrives(&b, &a, true)?;
        assert!(titles_in(&a, a.own_likes()?.unwrap())?.is_empty());

        // Through an open folder nothing proves whose list it is: it comes as a list.
        let c = Library::in_memory()?;
        like(&a, "Two")?;
        arrives(&a, &c, false)?;
        assert_eq!((names(&c).len(), c.own_likes()?), (1, None));
        // Nor is a list here replaced as the likes by another's.
        let d = Library::in_memory()?;
        let own = like(&d, "Here")?;
        arrives(&a, &d, true)?;
        assert_eq!((d.own_likes()?, titles_in(&d, own)?), (Some(own), vec!["Here".to_string()]));
        Ok(())
    }

    #[test]
    fn a_shared_list_of_likes_goes_on_through_an_open_folder_each_like_once() -> Result<()> {
        let (a, b) = (Library::in_memory()?, Library::in_memory()?);
        let like = |lib: &Library, title: &str| lib.keep_in_own_likes(&[lib.upsert_track(&song(title, title))?]);
        let pause = || std::thread::sleep(std::time::Duration::from_millis(5));
        like(&a, "One")?;
        // Shared by an earlier version, which both PCs found in their library since.
        arrives(&a, &b, true)?;
        pause();
        like(&a, "Two")?;
        arrives(&a, &b, false)?;
        let own = b.own_likes()?.unwrap();
        let waiting = b.playlist_track_ids(own)?;
        assert_eq!(waiting.len(), 2);
        pause();
        // Sent from there.
        for track_id in waiting {
            b.edit_playlist(PlaylistEdit::RemoveTrack { id: own, track_id })?;
        }
        arrives(&b, &a, false)?;
        arrives(&a, &b, false)?;
        for pc in [&a, &b] {
            assert_eq!((pc.playlists()?.len(), pc.playlist_track_ids(pc.own_likes()?.unwrap())?.len()), (1, 0));
        }
        Ok(())
    }

    #[test]
    fn a_shared_list_of_likes_goes_on_with_a_pc_on_an_older_version() -> Result<()> {
        let (a, b) = (Library::in_memory()?, Library::in_memory()?);
        a.keep_in_own_likes(&[a.upsert_track(&song("One", "1"))?])?;
        arrives(&a, &b, true)?;
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.keep_in_own_likes(&[a.upsert_track(&song("Two", "2"))?])?;
        // An older version's file says nothing of it, and reads ours without the word.
        let mut older = serde_json::to_value(snap(&a))?;
        older.as_object_mut().unwrap().remove("ownLikes").expect("said by this version");
        b.merge(&serde_json::from_value(older)?)?;
        assert_eq!(b.playlist_track_ids(b.own_likes()?.unwrap())?.len(), 2);
        // The same file on a PC with no list of likes: it can't tell, the list comes as a list.
        let c = Library::in_memory()?;
        c.merge(&Snapshot { own_likes: None, ..snap(&a) })?;
        assert_eq!((names(&c).len(), c.own_likes()?), (1, None));
        Ok(())
    }

    #[test]
    fn a_song_added_to_an_imported_playlist_travels_and_outlives_the_other_pcs_import() -> Result<()> {
        let a = Library::in_memory()?;
        let b = Library::in_memory()?;
        a.save_playlist(Source::Spotify, "p1", "Road trip", &[song("Y", "y1")])?;
        b.save_playlist(Source::Spotify, "p1", "Road trip", &[song("Y", "y1")])?;
        let pa = a.playlists()?[0].id;
        let x = a.upsert_track(&song("X", "x1"))?;
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.edit_playlist(PlaylistEdit::Add { id: pa, track_ids: vec![x] })?;
        b.merge(&snap(&a))?;
        // B's own next import of the playlist keeps it.
        let pb = b.save_playlist(Source::Spotify, "p1", "Road trip", &[song("Y", "y1")])?;
        let titles: Vec<String> = b.playlist_tracks(pb)?.into_iter().map(|t| t.track.title).collect();
        assert_eq!(titles, ["Y", "X"]);
        assert_eq!(b.playlists()?[0].added.as_ref().map(Vec::len), Some(1));
        Ok(())
    }

    fn titles_of(lib: &Library) -> Result<Vec<String>> {
        let id = lib.playlists()?[0].id;
        Ok(lib.playlist_tracks(id)?.into_iter().map(|t| t.track.title).collect())
    }

    #[test]
    fn an_import_on_the_other_pc_never_drops_a_song_added_here() -> Result<()> {
        let a = Library::in_memory()?;
        let b = Library::in_memory()?;
        a.save_playlist(Source::Spotify, "p1", "Road trip", &[song("Y", "y1")])?;
        b.save_playlist(Source::Spotify, "p1", "Road trip", &[song("Y", "y1")])?;
        let x = a.upsert_track(&song("X", "x1"))?;
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.edit_playlist(PlaylistEdit::Add { id: a.playlists()?[0].id, track_ids: vec![x] })?;
        // B never read A's file, and imports the playlist again later (the service gained Z): B's copy is the newer one.
        std::thread::sleep(std::time::Duration::from_millis(5));
        b.save_playlist(Source::Spotify, "p1", "Road trip", &[song("Y", "y1"), song("Z", "z1")])?;
        a.merge(&snap(&b))?;
        assert_eq!(titles_of(&a)?, ["Y", "Z", "X"]);
        assert_eq!(a.playlists()?[0].added.as_ref().map(Vec::len), Some(1));
        // And B gets it from A, its own import kept.
        b.merge(&snap(&a))?;
        assert_eq!(titles_of(&b)?, ["Y", "Z", "X"]);
        Ok(())
    }

    #[test]
    fn a_song_taken_out_on_one_pc_leaves_the_others() -> Result<()> {
        let a = Library::in_memory()?;
        let b = Library::in_memory()?;
        a.save_playlist(Source::Spotify, "p1", "Road trip", &[song("Y", "y1")])?;
        let x = a.upsert_track(&song("X", "x1"))?;
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.edit_playlist(PlaylistEdit::Add { id: a.playlists()?[0].id, track_ids: vec![x] })?;
        b.merge(&snap(&a))?;
        assert_eq!(titles_of(&b)?, ["Y", "X"]);
        // B's copy turns newer (its own import), then A takes the song out: A's removal still wins on B, and B's file
        // does not bring it back to A.
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.edit_playlist(PlaylistEdit::RemoveTrack { id: a.playlists()?[0].id, track_id: x })?;
        std::thread::sleep(std::time::Duration::from_millis(5));
        b.save_playlist(Source::Spotify, "p1", "Road trip", &[song("Y", "y1"), song("Z", "z1")])?;
        b.merge(&snap(&a))?;
        assert_eq!(titles_of(&b)?, ["Y", "Z"]);
        assert_eq!(b.playlists()?[0].added, None);
        a.merge(&snap(&b))?;
        assert_eq!(titles_of(&a)?, ["Y", "Z"]);
        Ok(())
    }

    #[test]
    fn a_file_from_an_older_app_without_added_keeps_the_song() -> Result<()> {
        let a = Library::in_memory()?;
        a.save_playlist(Source::Spotify, "p1", "Road trip", &[song("Y", "y1")])?;
        let x = a.upsert_track(&song("X", "x1"))?;
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.edit_playlist(PlaylistEdit::Add { id: a.playlists()?[0].id, track_ids: vec![x] })?;
        // An older app's file: the playlist imported there later, without the song, and no `added` at all.
        let old = Library::in_memory()?;
        std::thread::sleep(std::time::Duration::from_millis(5));
        old.save_playlist(Source::Spotify, "p1", "Road trip", &[song("Y", "y1")])?;
        let mut file = snap(&old);
        file.playlists[0].added.clear();
        a.merge(&file)?;
        assert_eq!(titles_of(&a)?, ["Y", "X"]);
        Ok(())
    }

    #[test]
    fn newest_change_wins_and_deletions_spread() -> Result<()> {
        let a = Library::in_memory()?;
        let b = Library::in_memory()?;
        let gym = a.edit_playlist(PlaylistEdit::Create { name: "Gym".into() })?.unwrap();
        b.merge(&snap(&a))?;
        let gym_b = b.playlists()?[0].id;
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.edit_playlist(PlaylistEdit::Rename { id: gym, name: "Gym (old)".into() })?;
        std::thread::sleep(std::time::Duration::from_millis(5));
        b.edit_playlist(PlaylistEdit::Rename { id: gym_b, name: "Gym 2026".into() })?;
        // Conflict: B renamed last, B's name everywhere.
        a.merge(&snap(&b))?;
        b.merge(&snap(&a))?;
        assert_eq!(names(&a), ["Gym 2026"]);
        assert_eq!(names(&b), ["Gym 2026"]);
        // Deleted on A: gone from B, and B's old copy doesn't bring it back.
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.edit_playlist(PlaylistEdit::Delete { id: gym })?;
        let old_b = snap(&b);
        assert_eq!(b.merge(&snap(&a))?.deleted, 1);
        assert!(names(&b).is_empty());
        a.merge(&old_b)?;
        assert!(names(&a).is_empty());
        Ok(())
    }

    #[test]
    fn another_pcs_made_up_mixes_do_not_come_back() -> Result<()> {
        let (a, b) = (Library::in_memory()?, Library::in_memory()?);
        a.save_playlist(Source::Youtube, "RDTMAK5", "My Mix", &[song("Only", "o1"), song("Kept", "k1")])?;
        a.save_playlist(Source::Youtube, "PL1", "Mine", &[song("Kept", "k1")])?;
        b.merge(&a.snapshot("pc-a", "A", Default::default(), None)?)?;
        assert_eq!(b.playlists()?.into_iter().map(|p| p.source_id).collect::<Vec<_>>(), ["PL1"]);
        assert_eq!(b.tracks()?.into_iter().map(|t| t.track.title).collect::<Vec<_>>(), ["Kept"]);
        Ok(())
    }

    #[test]
    fn a_mix_song_with_another_source_or_an_edit_still_comes() -> Result<()> {
        let (a, b) = (Library::in_memory()?, Library::in_memory()?);
        let mut two_sources = song("Two", "t1");
        two_sources.ids.insert(Source::Spotify, "s1".into());
        a.save_playlist(Source::Youtube, "RDTMAK5", "My Mix", &[two_sources, song("Edited", "e1"), song("Only", "o1")])?;
        let mut snapshot = a.snapshot("pc-a", "A", Default::default(), None)?;
        snapshot.edits.push(EditSnap { uid: "u1".into(), song: Some("yt:e1".into()), name: "x".into(), effects: "{}".into(), active: true, updated: 1 });
        b.merge(&snapshot)?;
        let mut titles: Vec<String> = b.tracks()?.into_iter().map(|t| t.track.title).collect();
        titles.sort();
        assert_eq!(titles, ["Edited", "Two"]);
        Ok(())
    }

    fn from_spotify(name: &str) -> Track {
        Track { ids: BTreeMap::from([(Source::Spotify, name.into())]), ..song(name, name) }
    }

    fn titles_sorted(lib: &Library) -> Result<Vec<String>> {
        let mut titles: Vec<String> = lib.tracks()?.into_iter().map(|t| t.track.title).collect();
        titles.sort();
        Ok(titles)
    }

    #[test]
    fn another_pc_s_disconnect_takes_its_songs_here_not_yours() -> Result<()> {
        let (a, b) = (Library::in_memory()?, Library::in_memory()?);
        let imported = ["gone 1", "gone 2", "gone 3", "listed", "played", "rated"].map(from_spotify);
        a.save_playlist(Source::Spotify, "p1", "From Spotify", &imported)?;
        b.merge(&snap(&a))?;
        // B's own use of three of them.
        let id = |name: &str| b.find(&from_spotify(name)).map(|found| found.unwrap());
        let mine = b.edit_playlist(PlaylistEdit::Create { name: "Mine".into() })?.unwrap();
        b.edit_playlist(PlaylistEdit::Add { id: mine, track_ids: vec![id("listed")?] })?;
        b.record_play(&Play { track_id: id("played")?, started_at: 2_000, listened_ms: 1, completed: true, ..Default::default() })?;
        b.set_rating(id("rated")?, 8)?;
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.remove_spotify_imports()?;
        // The playlist and three songs.
        assert_eq!(b.merge(&snap(&a))?.deleted, 4);
        assert_eq!(titles_sorted(&b)?, ["listed", "played", "rated"]);
        assert_eq!(names(&b), ["Mine"]);
        // Nothing marked as removed: a later import brings them back.
        assert!(snap(&b).removed.is_empty());
        Ok(())
    }

    #[test]
    fn a_song_with_a_youtube_version_too_stays_through_a_disconnect() -> Result<()> {
        let (a, b) = (Library::in_memory()?, Library::in_memory()?);
        a.save_playlist(Source::Spotify, "p1", "From Spotify", &[from_spotify("both")])?;
        b.merge(&snap(&a))?;
        // B found its YouTube version.
        let mut both = from_spotify("both");
        both.ids.insert(Source::Youtube, "video".into());
        b.upsert_track(&both)?;
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.remove_spotify_imports()?;
        // The playlist only.
        assert_eq!(b.merge(&snap(&a))?.deleted, 1);
        assert_eq!(titles_sorted(&b)?, ["both"]);
        // A song with another source again: B's library brings it to A.
        a.merge(&snap(&b))?;
        assert_eq!(titles_sorted(&a)?, ["both"]);
        Ok(())
    }

    #[test]
    fn an_older_pc_s_library_does_not_bring_them_back() -> Result<()> {
        let (a, b, old) = (Library::in_memory()?, Library::in_memory()?, Library::in_memory()?);
        a.save_playlist(Source::Spotify, "p1", "From Spotify", &[from_spotify("gone")])?;
        b.merge(&snap(&a))?;
        // An older version removes the playlist and keeps the song, listed in its library.
        old.upsert_track(&from_spotify("gone"))?;
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.remove_spotify_imports()?;
        b.merge(&snap(&a))?;
        for pc in [&a, &b] {
            assert!(!pc.merge(&snap(&old))?.any());
            assert!(pc.tracks()?.is_empty());
        }
        Ok(())
    }

    #[test]
    fn a_reimport_brings_them_back_everywhere() -> Result<()> {
        let (a, b) = (Library::in_memory()?, Library::in_memory()?);
        let import = || a.save_playlist(Source::Spotify, "p1", "From Spotify", &[from_spotify("back")]);
        import()?;
        b.merge(&snap(&a))?;
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.remove_spotify_imports()?;
        b.merge(&snap(&a))?;
        assert!(b.tracks()?.is_empty());
        std::thread::sleep(std::time::Duration::from_millis(5));
        import()?;
        b.merge(&snap(&a))?;
        assert_eq!(titles_sorted(&b)?, ["back"]);
        assert_eq!(names(&b), ["From Spotify"]);
        // The next import records nothing new.
        let recorded = snap(&a).gone;
        std::thread::sleep(std::time::Duration::from_millis(5));
        import()?;
        assert_eq!(snap(&a).gone, recorded);
        // Dropped from the list on Spotify later: a library song like any other, no merge sweeps it.
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.save_playlist(Source::Spotify, "p1", "From Spotify", &[from_spotify("other")])?;
        b.merge(&snap(&a))?;
        for pc in [&a, &b] {
            pc.merge(&snap(&Library::in_memory()?))?;
            assert_eq!(titles_sorted(pc)?, ["back", "other"]);
        }
        Ok(())
    }

    #[test]
    fn a_song_added_again_by_hand_or_liked_stays() -> Result<()> {
        let lib = Library::in_memory()?;
        lib.save_playlist(Source::Spotify, "p1", "From Spotify", &[from_spotify("hand"), from_spotify("liked")])?;
        lib.remove_spotify_imports()?;
        // Added by hand, in no list: the next merge leaves it.
        lib.unremove(&from_spotify("hand"))?;
        lib.upsert_track(&from_spotify("hand"))?;
        lib.add_likes(&[from_spotify("liked")])?;
        assert_eq!(lib.merge(&snap(&Library::in_memory()?))?.deleted, 0);
        assert_eq!(titles_sorted(&lib)?, ["hand", "liked"]);
        assert_eq!(snap(&lib).gone.iter().filter(|gone| gone.kind == "import-back").count(), 2);
        Ok(())
    }

    #[test]
    fn a_song_added_by_hand_stays_though_the_disconnect_s_clock_was_ahead() -> Result<()> {
        let lib = Library::in_memory()?;
        // Disconnected on a PC whose clock runs far ahead of this one's.
        lib.db.execute("INSERT INTO sync_gone (kind, key, at) VALUES ('import-left', 'spotify:hand', 9000000000000)", [])?;
        lib.unremove(&from_spotify("hand"))?;
        lib.upsert_track(&from_spotify("hand"))?;
        assert_eq!(lib.merge(&snap(&Library::in_memory()?))?.deleted, 0);
        assert_eq!(titles_sorted(&lib)?, ["hand"]);
        Ok(())
    }

    #[test]
    fn records_stored_before_an_update_clean_up_at_the_next_merge() -> Result<()> {
        let b = Library::in_memory()?;
        b.upsert_track(&from_spotify("gone"))?;
        // As an older version stored it: kept, never applied, and never merged again.
        b.db.execute("INSERT INTO sync_gone (kind, key, at) VALUES ('import-left', 'spotify:gone', 1)", [])?;
        assert_eq!(b.merge(&snap(&Library::in_memory()?))?.deleted, 1);
        assert!(b.tracks()?.is_empty());
        Ok(())
    }

    #[test]
    fn an_unknown_gone_kind_is_kept_and_sent_on() -> Result<()> {
        // A file in today's format, with a kind this version doesn't know.
        let file = r#"{"format":1,"device":"d","deviceName":"PC","at":1,"tracks":[],"library":[],"playlists":[],
            "gone":[{"kind":"future","key":"k","at":5}],"removed":[],"prefs":[],"plays":[],"edits":[],"settings":{},
            "accounts":{"spotify":false,"youtube":false}}"#;
        let lib = Library::in_memory()?;
        lib.merge(&serde_json::from_str(file)?)?;
        assert_eq!(snap(&lib).gone, [Gone { kind: "future".into(), key: "k".into(), at: 5 }]);
        Ok(())
    }

    #[test]
    fn removed_songs_prefs_and_cleared_history() -> Result<()> {
        let a = Library::in_memory()?;
        let b = Library::in_memory()?;
        let x = a.upsert_track(&song("X", "x1"))?;
        let z = a.upsert_track(&song("Z", "z1"))?;
        a.set_pref(z, Some(Pref::Never))?;
        b.merge(&snap(&a))?;
        assert_eq!(b.tracks()?.len(), 2);
        assert_eq!(b.prefs()?.values().copied().collect::<Vec<_>>(), [Pref::Never]);
        // Same millisecond = no newer change: wait, like the other tests.
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.remove_track(x)?;
        a.set_pref(z, None)?;
        b.merge(&snap(&a))?;
        assert_eq!(b.tracks()?.iter().map(|t| t.track.title.as_str()).collect::<Vec<_>>(), ["Z"]);
        assert!(b.prefs()?.is_empty());
        // A play on B, then history cleared on A later: gone from B too.
        let zb = b.tracks()?[0].id;
        b.record_play(&Play { track_id: zb, started_at: 2_000, listened_ms: 1, completed: false, ..Default::default() })?;
        a.clear_history()?;
        b.merge(&snap(&a))?;
        assert!(b.plays()?.is_empty());
        Ok(())
    }

    #[test]
    fn dates_beyond_any_clock_are_left_out_the_rest_comes() -> Result<()> {
        let (a, b) = (Library::in_memory()?, Library::in_memory()?);
        let x = a.upsert_track(&song("X", "x1"))?;
        a.record_play(&Play { track_id: x, started_at: 1_000, listened_ms: 1, completed: true, ..Default::default() })?;
        a.save_edit(None, None, "Slow", "{}", 5)?;
        let mut sent = snap(&a);
        for started in [i64::MAX, i64::MIN] {
            sent.plays.push((0, started, 1, true));
            sent.play_from.push((0, started, "album".into(), None));
            sent.edits.push(EditSnap { uid: format!("far{started}"), updated: started, ..sent.edits[0].clone() });
        }
        let merged = b.merge(&sent)?;
        assert_eq!((merged.plays, merged.edits), (1, 1));
        Ok(())
    }

    #[test]
    fn a_live_push_carries_only_the_changes_and_merges_like_the_snapshot() -> Result<()> {
        let a = Library::in_memory()?;
        let b = Library::in_memory()?;
        let x = a.upsert_track(&song("X", "x1"))?;
        let y = a.upsert_track(&song("Y", "y1"))?;
        let old = a.edit_playlist(PlaylistEdit::Create { name: "Old".into() })?.unwrap();
        a.edit_playlist(PlaylistEdit::Add { id: old, track_ids: vec![x] })?;
        let gone = a.edit_playlist(PlaylistEdit::Create { name: "Gone".into() })?.unwrap();
        a.set_rating(x, 4)?;
        b.merge(&snap(&a))?;
        let since = snap(&a).at;
        std::thread::sleep(std::time::Duration::from_millis(5));
        // After the last exchange: a new playlist, a rating, a deletion, a setting.
        let new = a.edit_playlist(PlaylistEdit::Create { name: "New".into() })?.unwrap();
        a.edit_playlist(PlaylistEdit::Add { id: new, track_ids: vec![y] })?;
        a.set_rating(y, 10)?;
        a.edit_playlist(PlaylistEdit::Delete { id: gone })?;
        a.save_ui_settings(&serde_json::json!({ "accent": "red" }), now_ms())?;
        let full = snap(&a);
        let d = changes_since(&full, since);
        assert_eq!(d.playlists.iter().map(|p| p.name.as_str()).collect::<Vec<_>>(), ["New"]);
        assert_eq!(d.tracks.iter().map(|t| t.title.as_str()).collect::<Vec<_>>(), ["Y"]);
        assert_eq!((d.ratings.len(), d.gone.len(), d.settings.len(), d.library.len()), (1, 1, 1, 0));
        b.merge(&d)?;
        // Same as the whole snapshot: nothing left for it to bring.
        assert_eq!(names(&b), ["New", "Old"]);
        assert!(!b.merge(&full)?.any());
        // Nothing since: an empty push.
        let none = changes_since(&full, full.at);
        assert!(none.playlists.is_empty() && none.tracks.is_empty() && none.settings.is_empty());
        Ok(())
    }

    #[test]
    fn ratings_go_both_ways_the_latest_winning() -> Result<()> {
        let a = Library::in_memory()?;
        let b = Library::in_memory()?;
        let x = a.upsert_track(&song("X", "x1"))?;
        a.set_rating(x, 8)?;
        b.merge(&snap(&a))?;
        let xb = b.tracks()?[0].id;
        assert_eq!(b.play_stats()?[&xb].2, 8);
        // Changed on B later: A takes it; A's older value doesn't come back.
        std::thread::sleep(std::time::Duration::from_millis(5));
        b.set_rating(xb, 3)?;
        a.merge(&snap(&b))?;
        b.merge(&snap(&a))?;
        assert_eq!((a.play_stats()?[&x].2, b.play_stats()?[&xb].2), (3, 3));
        // Taken off on A: off on B.
        std::thread::sleep(std::time::Duration::from_millis(5));
        a.set_rating(x, 0)?;
        b.merge(&snap(&a))?;
        assert!(!b.play_stats()?.contains_key(&xb));
        // An older app's file has no ratings: nothing changes.
        let mut old: Snapshot = serde_json::from_value(serde_json::to_value(snap(&a))?)?;
        old.ratings.clear();
        assert!(serde_json::from_str::<Snapshot>(&serde_json::to_string(&old)?.replace(",\"ratings\":[]", "")).is_ok());
        Ok(())
    }

    /// The file as a PC scans it before the song is known: a row of its own.
    fn the_file() -> crate::local::LocalSong {
        crate::local::LocalSong::from(Track { title: "Daft Punk - Get Lucky".into(), artist: "Some Channel".into(), duration_ms: Some(248_500), ids: BTreeMap::from([(Source::Local, "C:/m/get-lucky.mp3".into())]), ..Default::default() })
    }

    fn a_video(title: &str, artist: &str, video: &str) -> Track {
        Track { title: title.into(), artist: artist.into(), duration_ms: Some(248_000), ids: BTreeMap::from([(Source::Youtube, video.into())]), ..Default::default() }
    }

    /// Two PCs that both scanned the file as a row of its own, one listen of it and one shared playlist "Road" holding it.
    fn two_pcs_holding_the_file() -> Result<(Library, Library)> {
        let (one, two) = (Library::in_memory()?, Library::in_memory()?);
        one.replace_local(&[the_file()])?;
        two.replace_local(&[the_file()])?;
        let own = one.tracks()?[0].id;
        one.record_play(&Play { track_id: own, started_at: 5, listened_ms: 200_000, completed: true, ..Default::default() })?;
        let road = one.edit_playlist(PlaylistEdit::Create { name: "Road".into() })?.unwrap();
        one.edit_playlist(PlaylistEdit::Add { id: road, track_ids: vec![own] })?;
        two.merge(&snap(&one))?;
        Ok((one, two))
    }

    /// The song becomes known to this PC, and its next scan folds the file into it. The song's row.
    fn fold_the_file_into_its_song(lib: &Library) -> Result<i64> {
        let lucky = lib.upsert_track(&a_video("Get Lucky", "Daft Punk", "5NV6Rdv1a3I"))?;
        lib.replace_local(&[the_file()])?;
        Ok(lucky)
    }

    #[test]
    fn a_scan_does_not_overwrite_a_playlist_change_made_on_the_other_pc() -> Result<()> {
        let (one, two) = two_pcs_holding_the_file()?;
        let road = two.playlists()?.into_iter().find(|p| p.name == "Road").unwrap().id;
        std::thread::sleep(std::time::Duration::from_millis(5));
        let added = two.upsert_track(&a_video("Contact", "Daft Punk", "BBBBBBBBBBB"))?;
        two.edit_playlist(PlaylistEdit::Add { id: road, track_ids: vec![added] })?;
        std::thread::sleep(std::time::Duration::from_millis(5));
        fold_the_file_into_its_song(&one)?;
        two.merge(&snap(&one))?;
        assert_eq!(two.playlist_tracks(road)?.len(), 2, "the song added by hand there is still in the playlist");
        Ok(())
    }

    #[test]
    fn a_scan_does_not_overwrite_a_live_editor_change_made_on_the_other_pc() -> Result<()> {
        let (one, two) = two_pcs_holding_the_file()?;
        let own = one.tracks()?[0].id;
        one.save_edit(None, Some(&format!("t:{own}")), "Mine", "{\"speed\":0.8}", 100)?;
        two.merge(&snap(&one))?;
        let there = two.tracks()?[0].id;
        let edit = two.edits(Some(&format!("t:{there}")))?[0].id;
        two.save_edit(Some(edit), Some(&format!("t:{there}")), "Mine", "{\"speed\":0.5}", 200)?;
        fold_the_file_into_its_song(&one)?;
        two.merge(&snap(&one))?;
        let effects: String = two.db.query_row("SELECT effects FROM edits", [], |row| row.get(0))?;
        assert_eq!(effects, "{\"speed\":0.5}", "the later change stays");
        Ok(())
    }

    #[test]
    fn a_listen_is_counted_once_after_both_pcs_folded_the_file() -> Result<()> {
        let (one, two) = two_pcs_holding_the_file()?;
        fold_the_file_into_its_song(&one)?;
        two.merge(&snap(&one))?;
        two.replace_local(&[the_file()])?;
        let listens: i64 = two.db.query_row("SELECT COUNT(*) FROM plays", [], |row| row.get(0))?;
        assert_eq!(listens, 1, "one listen, counted once on the second PC");
        Ok(())
    }

    #[test]
    fn a_file_folded_into_its_song_is_not_brought_back_by_an_older_pc() -> Result<()> {
        let (one, two) = two_pcs_holding_the_file()?;
        let lucky = fold_the_file_into_its_song(&one)?;
        // The older PC still has the file as a row of its own, in the shared list, and adds a song to that list.
        std::thread::sleep(std::time::Duration::from_millis(5));
        let road_there = two.playlists()?.into_iter().find(|p| p.name == "Road").unwrap().id;
        let added = two.upsert_track(&a_video("Contact", "Daft Punk", "BBBBBBBBBBB"))?;
        two.edit_playlist(PlaylistEdit::Add { id: road_there, track_ids: vec![added] })?;
        one.merge(&snap(&two))?;
        // Its row of the file is read as the song: no second row, no listen on one, and the shared list holds the song.
        let rows: i64 = one.db.query_row("SELECT COUNT(*) FROM tracks", [], |row| row.get(0))?;
        let listens_elsewhere: i64 = one.db.query_row("SELECT COUNT(*) FROM plays WHERE track_id != ?1", [lucky], |row| row.get(0))?;
        assert_eq!((rows, listens_elsewhere), (2, 0));
        let road = one.playlists()?.into_iter().find(|p| p.name == "Road").unwrap().id;
        let on_the_list: Vec<i64> = one.playlist_tracks(road)?.iter().map(|t| t.id).collect();
        assert_eq!(on_the_list.len(), 2);
        assert_eq!(on_the_list[0], lucky);
        Ok(())
    }

    #[test]
    fn a_file_row_from_another_pc_does_not_go_to_a_song_this_pc_holds_no_file_for() -> Result<()> {
        let (_, two) = two_pcs_holding_the_file()?;
        // A song of the same names and length here, that this PC never held a file for: nothing says the file is it.
        let one = Library::in_memory()?;
        let lucky = one.upsert_track(&a_video("Get Lucky", "Daft Punk", "5NV6Rdv1a3I"))?;
        one.merge(&snap(&two))?;
        let listens_on_it: i64 = one.db.query_row("SELECT COUNT(*) FROM plays WHERE track_id = ?1", [lucky], |row| row.get(0))?;
        assert_eq!(listens_on_it, 0, "the song stays as it was");
        Ok(())
    }

    #[test]
    fn live_editor_versions_follow_their_song() -> Result<()> {
        let a = Library::in_memory()?;
        let b = Library::in_memory()?;
        // Different row ids on each PC.
        b.upsert_track(&song("Other", "o1"))?;
        let x = a.upsert_track(&song("X", "x1"))?;
        let v = a.save_edit(None, Some(&format!("t:{x}")), "Slowed", "{\"speed\":0.8}", 100)?;
        a.activate_edit(&format!("t:{x}"), Some(v))?;
        a.save_edit(None, None, "Preset", "{}", 100)?;
        b.merge(&snap(&a))?;
        let xb = b.tracks()?.into_iter().find(|t| t.track.title == "X").unwrap().id;
        let edits = b.edits(Some(&format!("t:{xb}")))?;
        assert_eq!((edits[0].name.as_str(), edits[0].active), ("Slowed", true));
        assert_eq!(b.edits(None)?.len(), 1);
        a.delete_edit(v)?;
        b.merge(&snap(&a))?;
        assert!(b.edits(Some(&format!("t:{xb}")))?.is_empty());
        Ok(())
    }

    #[test]
    fn one_stamped_key_does_not_hide_the_others() -> Result<()> {
        let a = Library::in_memory()?;
        a.save_ui_settings(&serde_json::json!({ "theme": "dark" }), 10)?;
        a.set_setting("ui", &serde_json::json!({ "theme": "dark", "crossfade": 4, "zoom": 110 }))?;
        assert!(a.settings_unstamped()?);
        a.stamp_all_settings(50)?;
        assert!(!a.settings_unstamped()?);
        assert_eq!(a.times()?.get("ui.theme").and_then(Value::as_i64), Some(10));
        assert_eq!(a.times()?.get("ui.crossfade").and_then(Value::as_i64), Some(50));
        Ok(())
    }

    #[test]
    fn settings_newest_key_wins_local_ones_stay() -> Result<()> {
        let a = Library::in_memory()?;
        let b = Library::in_memory()?;
        a.save_ui_settings(&serde_json::json!({ "theme": "dark", "zoom": 110, "crossfade": 4, "updateChannel": "beta" }), 10)?;
        b.save_ui_settings(&serde_json::json!({ "theme": "light", "zoom": 100, "crossfade": 0, "updateChannel": "stable" }), 5)?;
        b.save_ui_settings(&serde_json::json!({ "theme": "light", "zoom": 100, "crossfade": 6, "updateChannel": "stable" }), 20)?;
        b.merge(&snap(&a))?;
        a.merge(&snap(&b))?;
        for lib in [&a, &b] {
            let ui = lib.setting("ui")?.unwrap();
            assert_eq!((ui["theme"].as_str(), ui["crossfade"].as_i64()), (Some("dark"), Some(6)));
        }
        // Zoom and the update channel are this PC's own.
        assert_eq!(a.setting("ui")?.unwrap()["zoom"], 110);
        assert_eq!(b.setting("ui")?.unwrap()["zoom"], 100);
        assert_eq!(a.setting("ui")?.unwrap()["updateChannel"], "beta");
        assert_eq!(b.setting("ui")?.unwrap()["updateChannel"], "stable");
        Ok(())
    }

    /// Home's layout as v12 saved it by default, as v13 moves it (the week off), and as someone arranged it.
    fn home(sections: &str) -> Value {
        sections.split(' ').map(|section| serde_json::json!({ "id": section.trim_start_matches('-'), "on": !section.starts_with('-') })).collect()
    }
    const HOME_V12: &str = "quick week mixes recent playlists youtube -releases added";
    const HOME_V13: &str = "quick -week mixes recent playlists youtube added -releases";
    const HOME_WEEK_BACK: &str = "quick week mixes recent playlists youtube added -releases";
    const HOME_ARRANGED: &str = "week quick mixes recent playlists youtube -releases added";

    fn save_home(library: &Library, version: i64, sections: &str, at: i64) {
        library.save_ui_settings(&serde_json::json!({ "homeSections": home(sections), "defaultsVersion": version }), at).unwrap();
    }

    fn home_of(library: &Library) -> Value {
        library.setting("ui").unwrap().unwrap()["homeSections"].clone()
    }

    #[test]
    fn an_updates_move_of_a_default_never_beats_what_another_pc_arranged() {
        let (updated, older) = (Library::in_memory().unwrap(), Library::in_memory().unwrap());
        save_home(&updated, 12, HOME_V12, 10);
        save_home(&older, 12, HOME_V12, 10);
        // Arranged on the PC still on v12, not synced yet; then the other one updates, later.
        save_home(&older, 12, HOME_ARRANGED, 20);
        save_home(&updated, 13, HOME_V13, 30);
        older.merge(&snap(&updated)).unwrap();
        assert_eq!(home_of(&older), home(HOME_ARRANGED));
        updated.merge(&snap(&older)).unwrap();
        assert_eq!(home_of(&updated), home(HOME_ARRANGED));
    }

    #[test]
    fn two_synced_pcs_on_two_versions_keep_their_own_default_home_until_one_changes_it() {
        let (updated, older) = (Library::in_memory().unwrap(), Library::in_memory().unwrap());
        save_home(&older, 12, HOME_V12, 10);
        save_home(&updated, 12, HOME_V12, 5);
        updated.merge(&snap(&older)).unwrap();
        save_home(&updated, 13, HOME_V13, 30);
        for _ in 0..2 {
            older.merge(&snap(&updated)).unwrap();
            updated.merge(&snap(&older)).unwrap();
        }
        assert_eq!((home_of(&older), home_of(&updated)), (home(HOME_V12), home(HOME_V13)));
        // The week put back on the updated PC: it travels, and the older version's next save (another key) leaves it.
        save_home(&updated, 13, HOME_WEEK_BACK, 40);
        older.merge(&snap(&updated)).unwrap();
        older.save_ui_settings(&serde_json::json!({ "homeSections": home_of(&older), "defaultsVersion": 12, "theme": "dark" }), 50).unwrap();
        updated.merge(&snap(&older)).unwrap();
        assert_eq!((home_of(&older), home_of(&updated)), (home(HOME_WEEK_BACK), home(HOME_WEEK_BACK)));
        // The version stays each PC's own: what comes from the older one never makes the step run again.
        assert_eq!(updated.setting("ui").unwrap().unwrap()["defaultsVersion"], 13);
    }

    #[test]
    fn a_new_lite_never_turns_a_full_apps_animations_off_nor_takes_them_back() -> Result<()> {
        let full = Library::in_memory()?;
        let lite = Library::in_memory()?;
        // A full app's saved settings, then a Lite installed later: its first save stamps everything, newer.
        full.save_ui_settings(&serde_json::json!({ "theme": "dark", "motion": true, "backdropMotion": true, "backdropFlow": true, "crossfade": 4, "defaultsVersion": 12 }), 10)?;
        lite.save_ui_settings(&serde_json::json!({ "theme": "system", "motion": false, "backdropMotion": false, "backdropFlow": false, "crossfade": 2, "defaultsVersion": 12 }), 20)?;
        full.merge(&snap(&lite))?;
        lite.merge(&snap(&full))?;
        for (library, animations) in [(&full, true), (&lite, false)] {
            let ui = library.setting("ui")?.unwrap();
            assert_eq!((ui["motion"].as_bool(), ui["backdropMotion"].as_bool()), (Some(animations), Some(animations)));
            // The rest still travels.
            assert_eq!(ui["theme"], "system");
        }
        // An older version still sends them: ignored here.
        let mut older = snap(&lite);
        for key in ["ui.motion", "ui.backdropMotion"] {
            older.settings.insert(key.into(), Stamped { value: false.into(), at: 99 });
        }
        full.merge(&older)?;
        assert_eq!(full.setting("ui")?.unwrap()["motion"], true);
        Ok(())
    }

    #[test]
    fn a_pc_that_joins_keeps_its_settings_times_until_the_merge_is_done() -> Result<()> {
        let shown = Library::in_memory()?;
        let joins = Library::in_memory()?;
        shown.save_ui_settings(&serde_json::json!({ "theme": "dark" }), 10)?;
        joins.save_ui_settings(&serde_json::json!({ "theme": "light" }), 20)?;
        let mut sent = snap(&joins);
        sent.settings_give_way();
        assert_eq!(shown.merge(&sent)?.settings, 0, "nothing of it wins there");
        // The connection cut now: nothing changed here. A snapshot that can't be merged neither.
        let mut broken = snap(&shown);
        broken.library.push(999);
        assert!(joins.join(&broken).is_err());
        assert!(joins.join(&Snapshot { format: FORMAT + 1, ..snap(&shown) }).is_err());
        assert_eq!(snap(&joins).settings["ui.theme"], Stamped { value: "light".into(), at: 20 });
        joins.join(&snap(&shown))?;
        assert_eq!(snap(&joins).settings["ui.theme"], Stamped { value: "dark".into(), at: 10 });
        Ok(())
    }

    #[test]
    fn a_joining_pc_takes_the_others_settings_and_never_overwrites_them() -> Result<()> {
        let full = Library::in_memory()?;
        let lite = Library::in_memory()?;
        let themes = serde_json::json!([{ "id": "custom-night", "name": "Night" }]);
        full.save_ui_settings(&serde_json::json!({ "theme": "dark", "customThemes": themes, "crossfade": 4 }), 10)?;
        // A Lite installed later, never changed: its first save stamped every default, newer than the full app's.
        lite.save_ui_settings(&serde_json::json!({ "theme": "system", "customThemes": [], "crossfade": 2 }), 20)?;
        lite.take_others_settings()?;
        assert!(lite.settings_unstamped()?);
        // By the folder or over the network, the snapshot leaves after the call: nothing in it beats anyone.
        let joining = snap(&lite);
        assert!(joining.settings.values().all(|setting| setting.at == 0));
        assert_eq!(full.merge(&joining)?.settings, 0);
        lite.merge(&snap(&full))?;
        full.merge(&snap(&lite))?;
        for library in [&full, &lite] {
            let ui = library.setting("ui")?.unwrap();
            assert_eq!((&ui["theme"], &ui["customThemes"], &ui["crossfade"]), (&"dark".into(), &themes, &4.into()));
        }
        // A change made on the joiner afterwards travels as usual.
        lite.save_ui_settings(&serde_json::json!({ "theme": "light", "customThemes": themes, "crossfade": 4 }), 30)?;
        full.merge(&snap(&lite))?;
        assert_eq!(full.setting("ui")?.unwrap()["theme"], "light");
        Ok(())
    }

    #[test]
    fn an_updates_new_setting_never_beats_a_choice_made_elsewhere() -> Result<()> {
        let chosen = Library::in_memory()?;
        let updated = Library::in_memory()?;
        // Both had settings before the update; one PC's user then picks the new one.
        for library in [&chosen, &updated] {
            library.save_ui_settings(&serde_json::json!({ "theme": "dark" }), 10)?;
        }
        chosen.save_ui_settings(&serde_json::json!({ "theme": "dark", "glow": "off" }), 20)?;
        chosen.save_ui_settings(&serde_json::json!({ "theme": "dark", "glow": "strong" }), 30)?;
        // The other updates later: its first save brings the default.
        updated.save_ui_settings(&serde_json::json!({ "theme": "dark", "glow": "soft" }), 40)?;
        chosen.merge(&snap(&updated))?;
        updated.merge(&snap(&chosen))?;
        for library in [&chosen, &updated] {
            assert_eq!(library.setting("ui")?.unwrap()["glow"], "strong");
        }
        Ok(())
    }

    #[test]
    fn a_received_snapshot_never_sets_a_songs_file_path() -> Result<()> {
        let sender = Library::in_memory()?;
        sender.save_ui_settings(&serde_json::json!({ "theme": "dark" }), 10)?;
        let mut sent = snap(&sender);
        // A file as some older or foreign writer made it: songs with file paths.
        let song = |title: &str, ids: &[(Source, &str)]| TrackRef { title: title.into(), artist: "Artist".into(), album: None, duration_ms: Some(1000), isrc: None, ids: ids.iter().map(|(source, id)| (*source, id.to_string())).collect(), art: None };
        sent.tracks = vec![song("Both", &[(Source::Youtube, "video"), (Source::Local, r"C:\Music\a.mp3")]), song("File only", &[(Source::Local, r"\\server\share\b.mp3")])];
        sent.library = vec![0, 1];
        let received = decode(&encode(&sent, None)?, None)?;
        assert_eq!(received.tracks[0].ids, BTreeMap::from([(Source::Youtube, "video".to_string())]));
        assert!(received.tracks[1].ids.is_empty());
        let library = Library::in_memory()?;
        library.merge(&received)?;
        let paths: i64 = library.db.query_row("SELECT COUNT(*) FROM track_ids WHERE source = ?1", [Source::Local.as_str()], |row| row.get(0))?;
        assert_eq!(paths, 0);
        // The song itself still arrives.
        assert!(library.tracks()?.iter().any(|row| row.track.title == "Both"));
        Ok(())
    }

    #[test]
    fn a_pc_joins_others_or_resumes_its_own_sync() {
        use OwnSettings::{Keep, Reference, TakeOthers};
        // A new, empty folder: the reference. A folder with other PCs, never seen: joined.
        assert_eq!(settings_through_folder(true, false, false, false), Reference);
        assert_eq!(settings_through_folder(false, false, false, false), TakeOthers);
        // Resumed: the same folder, or stopped then started again (its file still there). Paired devices: already syncing.
        assert_eq!(settings_through_folder(false, true, false, false), Keep);
        assert_eq!(settings_through_folder(false, false, true, false), Keep);
        assert_eq!(settings_through_folder(false, false, false, true), Keep);
        // By a code: a new PC joins; one syncing, or one that forgot a device and pairs again, keeps its own.
        assert_eq!(settings_by_code(false, false, false), TakeOthers);
        assert_eq!(settings_by_code(true, false, false), Keep);
        assert_eq!(settings_by_code(false, true, false), Keep);
        assert_eq!(settings_by_code(false, false, true), Keep);
    }

    #[test]
    fn adding_a_backup_brings_what_it_holds_and_takes_nothing_away() -> Result<()> {
        let dir = std::env::temp_dir().join(format!("legato-add-backup-test-{}", std::process::id()));
        std::fs::create_dir_all(&dir)?;
        let file = dir.join("old.legato");
        {
            let old = Library::open(&file)?;
            let kept = old.upsert_track(&song("Kept", "k1"))?;
            old.record_play(&Play { track_id: kept, started_at: 1_000, listened_ms: 60_000, completed: true, ..Default::default() })?;
            old.record_play(&Play { track_id: kept, started_at: 2_000, listened_ms: 60_000, completed: true, ..Default::default() })?;
            old.save_playlist(Source::Youtube, "PLshared", "Shared", &[song("Kept", "k1")])?;
            old.save_playlist(Source::Youtube, "PLold", "Only in the backup", &[song("Old", "o1")])?;
            old.save_playlist(Source::Youtube, "RDmix", "A made-up mix", &[song("Mixed", "m1")])?;
            old.save_ui_settings(&serde_json::json!({ "theme": "custom-night", "customThemes": [{ "id": "custom-night" }], "zoom": 150 }), 10)?;
            // An older app's schema (v25): brought up to date in a copy only.
            old.db.execute_batch("DROP TRIGGER temp.song_set; DROP TRIGGER playlist_name_kept; ALTER TABLE plays DROP COLUMN from_kind; ALTER TABLE plays DROP COLUMN from_id; ALTER TABLE plays DROP COLUMN from_name; ALTER TABLE tracks DROP COLUMN chapters; PRAGMA user_version = 25;")?;
        }
        let before = std::fs::read(&file)?;

        let library = Library::open(dir.join("library.db"))?;
        let here = library.upsert_track(&song("Here", "h1"))?;
        library.record_play(&Play { track_id: here, started_at: 5_000, listened_ms: 60_000, completed: true, ..Default::default() })?;
        // Older here than in the backup, and shorter on purpose: it stays as it is.
        library.save_playlist(Source::Youtube, "PLshared", "Shared, renamed here", &[song("Here", "h1")])?;
        library.db.execute("UPDATE playlists SET updated = 1", [])?;
        library.save_ui_settings(&serde_json::json!({ "theme": "light", "customThemes": [], "zoom": 100 }), 20)?;

        let add = |settings, now| library.merge_backup(read_backup(&file, &dir.join("library.db"), now)?, settings, now);
        let merged = add(false, 1_000)?;
        assert_eq!((merged.plays, merged.settings, merged.deleted, merged.removed), (2, 0, 0, 0));
        assert_eq!(names(&library), ["Only in the backup", "Shared, renamed here"]);
        let titles: Vec<String> = library.tracks()?.into_iter().map(|row| row.track.title).collect();
        assert!(titles.contains(&"Here".into()) && titles.contains(&"Old".into()) && !titles.contains(&"Mixed".into()), "{titles:?}");
        let shared = library.playlists()?.into_iter().find(|list| list.name == "Shared, renamed here").unwrap().id;
        assert_eq!(library.playlist_tracks(shared)?.len(), 1);
        assert_eq!(library.setting("ui")?.unwrap()["theme"], "light");

        // With its settings: its themes back, this PC's own kept, stamped now so they travel.
        let merged = add(true, 2_000)?;
        // The theme and the themes change; the zoom is this PC's own.
        assert_eq!((merged.plays, merged.settings, merged.deleted), (0, 2, 0));
        let ui = library.setting("ui")?.unwrap();
        assert_eq!((ui["theme"].as_str(), ui["customThemes"][0]["id"].as_str(), ui["zoom"].as_i64()), (Some("custom-night"), Some("custom-night"), Some(100)));
        assert_eq!(snap(&library).settings["ui.theme"].at, 2_000);
        // Again: nothing changes, and nothing is said to; the newer time is still taken.
        assert_eq!(add(true, 2_500)?.settings, 0);
        assert_eq!(snap(&library).settings["ui.theme"].at, 2_500);
        assert_eq!(std::fs::read(&file)?, before);

        std::fs::write(dir.join("not.legato"), "hello")?;
        assert!(read_backup(&dir.join("not.legato"), &dir.join("library.db"), 3_000).is_err());
        // The copy made beside the library left once read.
        assert!(std::fs::read_dir(&dir)?.all(|entry| !entry.unwrap().file_name().to_string_lossy().starts_with("legato-add-backup")));
        drop(library);
        std::fs::remove_dir_all(&dir)?;
        Ok(())
    }

    #[test]
    fn hidden_playlists_keep_pointing_at_the_same_playlist() -> Result<()> {
        let a = Library::in_memory()?;
        let b = Library::in_memory()?;
        b.edit_playlist(PlaylistEdit::Create { name: "B first".into() })?;
        let gym = a.edit_playlist(PlaylistEdit::Create { name: "Gym".into() })?.unwrap();
        a.save_ui_settings(&serde_json::json!({ "hiddenPlaylists": [format!("custom:{gym}"), "youtube:PL1"] }), 10)?;
        b.merge(&snap(&a))?;
        let gym_b = b.playlists()?.into_iter().find(|p| p.name == "Gym").unwrap().id;
        assert_ne!(gym_b, gym);
        assert_eq!(b.setting("ui")?.unwrap()["hiddenPlaylists"], serde_json::json!([format!("custom:{gym_b}"), "youtube:PL1"]));
        Ok(())
    }

    #[test]
    fn files_seal_with_the_password_and_refuse_downgrades() -> Result<()> {
        let lib = Library::in_memory()?;
        lib.upsert_track(&song("X", "x1"))?;
        let s = lib.snapshot(&"a".repeat(32), "PC", Accounts { spotify: true, youtube: false }, Some(Secrets { audd_token: Some("t".into()), ..Secrets::default() }))?;
        let (manifest, key) = Manifest::protected("correct horse")?;
        let sealed = encode(&s, Some(&key))?;
        assert!(!String::from_utf8_lossy(&sealed).contains("\"t\""));
        assert_eq!(decode(&sealed, Some(&manifest.unlock("correct horse")?))?, s);
        assert!(manifest.unlock("wrong").is_err());
        assert!(decode(&sealed, None).is_err());
        assert!(decode(&sealed, Some(&[7; 32])).is_err());
        let plain = encode(&s, None)?;
        // A plain file's secrets (written by hand, or by anyone with the folder) are dropped.
        assert_eq!(decode(&plain, None)?, Snapshot { secrets: None, ..s.clone() });
        assert!(decode(&plain, Some(&key)).is_err());
        assert!(decode(b"MASYNC\x00garbage", None).is_err());
        assert_eq!(unpack(&pack(&s)?)?, s);
        Ok(())
    }

    #[test]
    fn a_round_stops_on_another_key_or_a_password_gone() -> Result<()> {
        let (manifest, key) = Manifest::protected("correct horse")?;
        assert_eq!(manifest.round_key(Some(key))?, Some(key));
        assert!(manifest.round_key(Some([7; 32])).is_err(), "set up again with another password");
        assert!(manifest.round_key(None).is_err());
        assert!(Manifest::plain().round_key(Some(key)).is_err(), "set up again without a password");
        assert_eq!(Manifest::plain().round_key(None)?, None);
        Ok(())
    }

    #[test]
    fn a_folder_description_half_arrived_is_not_an_empty_folder() -> Result<()> {
        let folder = tempfile::tempdir()?;
        assert_eq!(Manifest::read(folder.path())?, None);
        let (manifest, _) = Manifest::protected("correct horse")?;
        manifest.write(folder.path())?;
        assert_eq!(Manifest::read(folder.path())?, Some(manifest));
        let path = folder.path().join(MANIFEST);
        let whole = std::fs::read(&path)?;
        for part in [&whole[..whole.len() / 2], &[]] {
            std::fs::write(&path, part)?;
            assert!(Manifest::read(folder.path()).is_err(), "{} bytes", part.len());
        }
        // As versions before Dec 2026 wrote it.
        std::fs::write(&path, r#"{ "format": 1, "protected": false }"#)?;
        assert_eq!(Manifest::read(folder.path())?, Some(Manifest::plain()));
        assert_eq!(std::fs::read_dir(folder.path())?.count(), 1, "nothing left beside");
        Ok(())
    }

    #[test]
    fn a_file_that_cannot_be_read_stops_no_other_and_is_left_as_it_is() -> Result<()> {
        let folder = tempfile::tempdir()?;
        let at = |device: char| folder.path().join(device_file(&device.to_string().repeat(32)).unwrap());
        let me = "e".repeat(32);
        let from = |title: &str, id: &str| -> Result<Vec<u8>> {
            let library = Library::in_memory()?;
            library.upsert_track(&song(title, id))?;
            encode(&snap(&library), None)
        };
        // First by name: half a file. Then a good one, a newer app's, one sealed in a folder without a password; this PC's own.
        let whole = from("Late", "l1")?;
        let half = whole[..whole.len() / 2].to_vec();
        let newer = encode(&Snapshot { format: FORMAT + 1, ..snap(&Library::in_memory()?) }, None)?;
        let sealed = encode(&snap(&Library::in_memory()?), Some(&[7; 32]))?;
        for (device, bytes) in [('a', &half), ('b', &from("Good", "g1")?), ('c', &newer), ('d', &sealed), ('e', &half)] {
            std::fs::write(at(device), bytes)?;
        }
        let library = Library::in_memory()?;
        let titles = || -> Result<Vec<String>> {
            let mut titles: Vec<String> = library.tracks()?.into_iter().map(|row| row.track.title).collect();
            titles.sort();
            Ok(titles)
        };
        let mut files = OtherFiles::default();
        let mut round = |now| files.round(folder.path(), &me, None, now, |s| library.merge(s));

        let (merged, unreadable) = round(0);
        assert_eq!((merged.songs, titles()?), (1, vec!["Good".to_string()]));
        assert!(unreadable.is_empty(), "OneDrive may still be writing them: {unreadable:?}");
        assert!(round(60_000).1.is_empty());
        let names: Vec<String> = round(STILL_WRITTEN).1.into_iter().map(|u| u.file).collect();
        assert_eq!(names, ['a', 'c', 'd'].map(|d| device_file(&d.to_string().repeat(32)).unwrap()));
        assert_eq!((std::fs::read(at('a'))?, std::fs::read(at('c'))?, std::fs::read(at('d'))?), (half, newer, sealed), "never rewritten");
        // More of it came, still not all: the wait starts again. Then the whole file: merged, and no longer told of.
        std::fs::write(at('a'), &whole[..whole.len() - 4])?;
        assert_eq!(round(STILL_WRITTEN + 1).1.len(), 2);
        std::fs::write(at('a'), &whole)?;
        let (merged, unreadable) = round(STILL_WRITTEN + 2);
        assert_eq!((merged.songs, unreadable.len()), (1, 2));
        assert_eq!(titles()?, ["Good", "Late"]);
        // Read once: the next round merges nothing again. A file gone from the folder is told of no more.
        std::fs::remove_file(at('c'))?;
        std::fs::remove_file(at('d'))?;
        let (merged, unreadable) = round(3 * STILL_WRITTEN);
        assert!(!merged.any() && unreadable.is_empty());
        Ok(())
    }

    #[test]
    fn onedrive_from_its_variables() {
        let env = |k: &str| match k {
            "OneDrive" | "OneDriveConsumer" => Some(r"C:\Users\me\OneDrive".to_string()),
            "OneDriveCommercial" => Some(r"C:\Users\me\OneDrive - Work".to_string()),
            _ => None,
        };
        assert_eq!(onedrive_folders(env), [PathBuf::from(r"C:\Users\me\OneDrive"), PathBuf::from(r"C:\Users\me\OneDrive - Work")]);
        assert!(onedrive_folders(|_| None).is_empty());
        assert_eq!(device_file(&"ab".repeat(16)).unwrap(), format!("{}.legatosync", "ab".repeat(16)));
        assert!(device_file("../x").is_none());
        assert_eq!(new_device_id().len(), 32);
    }
}
