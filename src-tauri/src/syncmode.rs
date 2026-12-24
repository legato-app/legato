//! Sync Mode shell: where the files live (a OneDrive folder found on this PC, or one the user picks), this PC's id and
//! file key (OS keychain), the minute timer, and the local network exchange. Logic (snapshot, merge, sealing) lives in
//! `music_core::syncmode`.

use crate::secrets::AUDD_TOKEN;
use crate::{AppState, CmdResult, err, ytm};
use music_connectors::nearby;
use music_core::library::now_ms;
use music_core::syncmode::{self as sm, Accounts, Key, Manifest, Merged, Secrets, Snapshot};
use serde::{Deserialize, Serialize};
use std::collections::{BTreeMap, HashMap};
use std::hash::{Hash, Hasher};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

/// Folder made inside the chosen one.
const DIR: &str = "Legato Sync";
const MANIFEST: &str = "sync.json";
/// This PC's Sync Mode settings (library settings row, never synced).
const CONFIG: &str = "sync";
/// Keychain entry: the folder's file key (protected folders).
const KEY: &str = "sync_key";
const FIRST: Duration = Duration::from_secs(15);
const EVERY: Duration = Duration::from_secs(60);

/// The open profile's sync folder inside the chosen one (`sm::profile_folder`). The first name's folder is carried over
/// first (`rename.rs`, installed app only; the first profile's alone had one).
fn sync_dir(app: &AppHandle, folder: &Path) -> PathBuf {
    let uid = crate::profile::uid(app);
    #[cfg(not(feature = "lite"))]
    if uid == music_core::profiles::MAIN_UID {
        crate::rename::sync_folder(folder);
    }
    sm::profile_folder(&folder.join(DIR), &uid)
}

#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct Config {
    #[serde(default)]
    pub(crate) device: String,
    /// Folder holding `Legato Sync`. None = off.
    #[serde(default)]
    pub(crate) folder: Option<String>,
    /// Was in a sync before (a folder stopped, a device forgotten): pairing again keeps this PC's settings.
    #[serde(default)]
    pub(crate) left_a_sync: bool,
    /// The OneDrive question was answered (set up, or not now).
    #[serde(default)]
    pub(crate) asked: bool,
    /// Sync over the network (`devices.rs`): announced, listening.
    #[serde(default)]
    pub(crate) network: bool,
    /// Devices sync on "Sync now" only.
    #[serde(default)]
    pub(crate) manual: bool,
    /// Trusted devices (their pair keys: keychain).
    #[serde(default)]
    pub(crate) peers: Vec<music_core::devices::Peer>,
    /// The other PCs' files met in the folder, by file name.
    #[serde(default)]
    files: BTreeMap<String, KnownFile>,
}

/// Another PC's file in the folder.
#[derive(Debug, Default, Clone, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct KnownFile {
    /// That PC's name, from the last time its file could be read (its name in the folder says nothing to anyone).
    name: String,
    /// The user was told it can't be read: not again until it can.
    #[serde(default)]
    told: bool,
}

/// One round's news of the folder's files: `read` (file, its PC's name, merged or not) and `unreadable`, remembered as
/// told. Returns the names of the PCs whose file can't be read, and of those the ones to tell the user about now.
fn note_files(files: &mut BTreeMap<String, KnownFile>, read: Vec<(String, String, bool)>, unreadable: &[sm::Unreadable]) -> (Vec<String>, Vec<String>) {
    for (file, name, merged) in read {
        let known = files.entry(file).or_default();
        *known = KnownFile { name, told: known.told && !merged };
    }
    let (mut all, mut fresh) = (Vec::new(), Vec::new());
    for u in unreadable {
        let known = files.entry(u.file.clone()).or_insert_with(|| KnownFile { name: u.file.clone(), told: false });
        all.push(known.name.clone());
        if !std::mem::replace(&mut known.told, true) {
            fresh.push(known.name.clone());
        }
    }
    (all, fresh)
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "SyncDevice")]
pub struct Device {
    name: String,
    at: i64,
    accounts: Accounts,
}

/// Settings › Sync.
#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "SyncStatus")]
pub struct Status {
    /// OneDrive folders found on this PC.
    onedrive: Vec<String>,
    folder: Option<String>,
    protected: bool,
    asked: bool,
    device_name: String,
    /// Other PCs met (through the folder or the network).
    devices: Vec<Device>,
    last: Option<i64>,
    error: Option<String>,
    /// PCs whose file in the folder can't be read (the others still sync).
    unreadable: Vec<String>,
}

/// A folder before setting up: new, or another PC syncs there already (with a password or not).
#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "SyncProbe")]
pub struct Probe {
    exists: bool,
    protected: bool,
    devices: usize,
}

#[derive(Default)]
pub struct SyncMode {
    inner: Mutex<Inner>,
    /// The other PCs' files, held by the round going on: one at a time (timer, button).
    files: Mutex<sm::OtherFiles>,
    running: tokio::sync::Mutex<()>,
}

impl SyncMode {
    fn files(&self) -> std::sync::MutexGuard<'_, sm::OtherFiles> {
        self.files.lock().unwrap_or_else(std::sync::PoisonError::into_inner)
    }

    /// Another folder, or none: nothing known of the last one, once its round is over.
    async fn forget_folder(&self) {
        let _one = self.running.lock().await;
        *self.files() = sm::OtherFiles::default();
        let mut inner = self.inner.lock().unwrap();
        inner.written = None;
        inner.error = None;
        inner.unreadable.clear();
    }
}

#[derive(Default)]
struct Inner {
    /// Last snapshot written: its `mark` (the same = not even built again) and its hash without its time (the same = not
    /// written again).
    written: Option<(u64, u64)>,
    devices: HashMap<String, Device>,
    last: Option<i64>,
    error: Option<String>,
    unreadable: Vec<String>,
    /// The newest last song another PC brought (pick up on another PC).
    pickup: Option<Pickup>,
}

/// Another PC's last song: the interface offers it when this PC's own is older and nothing plays here.
#[derive(Clone, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Pickup {
    device_name: String,
    /// Its row in this library; None: `track` plays from outside it.
    track_id: Option<i64>,
    track: music_core::model::Track,
    position_ms: u64,
    /// When that PC saved it (unix ms).
    at: i64,
}

/// Another PC's last song, if one came in since launch.
#[tauri::command]
pub async fn sync_pickup(sync: State<'_, SyncMode>) -> CmdResult<Option<Pickup>> {
    Ok(sync.inner.lock().unwrap().pickup.clone())
}

impl Inner {
    /// Keeps a failed round's text. True when new (not the one held): only then logged. Folder that stays broken
    /// would fill the diagnostics log, a line a minute. A good round clears the text.
    fn fail(&mut self, text: &str) -> bool {
        let fresh = self.error.as_deref() != Some(text);
        if fresh {
            self.error = Some(text.to_string());
        }
        fresh
    }
}

#[cfg(not(target_os = "android"))]
pub(crate) fn device_name() -> String {
    std::env::var("COMPUTERNAME").ok().filter(|n| !n.is_empty()).unwrap_or_else(|| "PC".into())
}

/// Android: the phone's market name when it has one ("Galaxy S23"), else its model ("Pixel 8").
#[cfg(target_os = "android")]
pub(crate) fn device_name() -> String {
    ["ro.product.marketname", "ro.config.marketing_name", "ro.product.model"].iter().find_map(|k| system_property(k)).unwrap_or_else(|| "Android".into())
}

#[cfg(target_os = "android")]
fn system_property(key: &str) -> Option<String> {
    let key = std::ffi::CString::new(key).ok()?;
    let mut buf = [0 as libc::c_char; libc::PROP_VALUE_MAX as usize];
    // Safety: buf holds PROP_VALUE_MAX bytes, the most the call writes (NUL included).
    let n = unsafe { libc::__system_property_get(key.as_ptr(), buf.as_mut_ptr()) };
    let value = (n > 0).then(|| unsafe { std::ffi::CStr::from_ptr(buf.as_ptr()) }.to_string_lossy().trim().to_string())?;
    (!value.is_empty()).then_some(value)
}

fn read_config(lib: &music_core::library::Library) -> Config {
    let mut c: Config = lib.setting_as(CONFIG).unwrap_or_default();
    if sm::device_file(&c.device).is_none() {
        c.device = sm::new_device_id();
        let _ = lib.set_setting(CONFIG, &serde_json::json!(c));
    }
    c
}

pub(crate) fn config(state: &AppState) -> Config {
    read_config(&state.lib())
}

/// Changes the config as it is saved now, the library held meanwhile: of two changes at once, neither undoes the other.
/// `change` must not lock the library.
pub(crate) fn change_config<T>(state: &AppState, change: impl FnOnce(&mut Config) -> T) -> CmdResult<T> {
    let lib = state.lib();
    let mut c = read_config(&lib);
    let before = c.clone();
    let out = change(&mut c);
    if c != before {
        lib.set_setting(CONFIG, &serde_json::json!(c)).map_err(err)?;
    }
    Ok(out)
}

fn read_manifest(dir: &Path) -> Option<Manifest> {
    serde_json::from_slice(&std::fs::read(dir.join(MANIFEST)).ok()?).ok()
}

/// Keychain text ↔ key (hex).
fn file_key(state: &AppState) -> Option<Key> {
    let hex: String = state.store.load(KEY)?;
    let bytes: Option<Vec<u8>> = (0..hex.len()).step_by(2).map(|i| u8::from_str_radix(hex.get(i..i + 2)?, 16).ok()).collect();
    bytes?.try_into().ok()
}

/// What a snapshot says from outside the library. Secrets only when `sealed`.
fn outside_library(state: &AppState, sealed: bool) -> (Accounts, Option<Secrets>) {
    // `spotify` and `spotify_client_id` stay in the format for older versions: there is no app key any more.
    let accounts = Accounts { spotify: false, youtube: ytm::session(&state.app).is_some() };
    let secrets = sealed.then(|| Secrets { spotify_client_id: None, audd_token: state.store.load(AUDD_TOKEN), servers: crate::servers::sealed() });
    (accounts, secrets)
}

/// The same number as long as `snapshot` would say the same, without building it (an idle round). Taken before the snapshot
/// it stands for: a change in between is then seen at the next round.
pub(crate) fn mark(state: &AppState, device: &str, sealed: bool) -> anyhow::Result<u64> {
    let outside = outside_library(state, sealed);
    let library = state.lib().snapshot_mark()?;
    Ok(hash(&serde_json::to_vec(&(library, outside, device, device_name(), crate::profile::uid(&state.app)))?))
}

/// This PC's snapshot. Secrets only when `sealed` (protected file, or the network's code-keyed channel).
/// Never from a sync command: `ytm::session` needs the main thread free.
pub(crate) fn snapshot(state: &AppState, device: &str, sealed: bool) -> anyhow::Result<Snapshot> {
    let (accounts, secrets) = outside_library(state, sealed);
    let mut mine = state.lib().snapshot(device, &device_name(), accounts, secrets)?;
    let uid = crate::profile::uid(&state.app);
    if uid != music_core::profiles::MAIN_UID {
        mine.without_shared_settings();
        mine.profile = Some(uid);
    }
    Ok(mine)
}

/// What another PC brought: merged in, its secrets fill what's missing here (never replace), the UI reloads.
pub(crate) fn take(app: &AppHandle, s: &Snapshot) -> anyhow::Result<Merged> {
    let state = app.state::<AppState>();
    // Another profile's: another person's library. Nothing of it comes in.
    let uid = crate::profile::uid(app);
    s.is_of(&uid)?;
    let merged = if uid == music_core::profiles::MAIN_UID {
        let merged = state.lib().merge(s)?;
        if merged.settings > 0 {
            crate::profile::give_shared(app, &state.lib());
        }
        merged
    } else {
        let mut own = s.clone();
        own.without_shared_settings();
        state.lib().merge(&own)?
    };
    if let Some(secrets) = &s.secrets {
        if state.store.load::<String>(AUDD_TOKEN).is_none()
            && let Some(t) = secrets.audd_token.as_ref().filter(|t| t.len() <= 200)
        {
            state.store.save(AUDD_TOKEN, t)?;
        }
        crate::servers::take(&state, &secrets.servers)?;
    }
    let sync = app.state::<SyncMode>();
    sync.inner.lock().unwrap().devices.insert(s.device.clone(), Device { name: s.device_name.chars().take(60).collect(), at: s.at, accounts: s.accounts.clone() });
    let newer = s.now.as_ref().filter(|n| sync.inner.lock().unwrap().pickup.as_ref().is_none_or(|p| p.at < n.at));
    if let Some(n) = newer {
        let pickup = Pickup { device_name: s.device_name.chars().take(60).collect(), track_id: state.lib().pickup_row(n)?, track: n.track.track(), position_ms: n.position_ms, at: n.at };
        sync.inner.lock().unwrap().pickup = Some(pickup.clone());
        let _ = app.emit_to("main", "sync-pickup", &pickup);
    }
    if merged.any() {
        let _ = app.emit_to("main", "sync", &merged);
    }
    Ok(merged)
}

/// A snapshot without its time and a playing song's position (saved every few seconds): what says it changed. Written
/// again for a new song or a pause, not every minute of music.
pub(crate) fn stable_json(s: &Snapshot) -> Vec<u8> {
    let now = s.now.clone().map(sm::NowSnap::settled);
    serde_json::to_vec(&Snapshot { at: 0, now, ..s.clone() }).unwrap_or_default()
}

fn hash(bytes: &[u8]) -> u64 {
    let mut h = std::collections::hash_map::DefaultHasher::new();
    bytes.hash(&mut h);
    h.finish()
}

/// One folder round: other PCs' new files merged, this PC's file written if it changed.
fn folder_round(app: &AppHandle) -> anyhow::Result<Merged> {
    let state = app.state::<AppState>();
    let sync = app.state::<SyncMode>();
    let c = config(&state);
    let Some(folder) = c.folder else { return Ok(Merged::default()) };
    let dir = sync_dir(app, Path::new(&folder));
    let manifest = read_manifest(&dir).ok_or_else(|| anyhow::anyhow!("The sync folder is gone (moved, or OneDrive is off)"))?;
    // Told before any file is read or written: with another key than the folder's, every file would look damaged and
    // nobody could read this PC's.
    let key = match (manifest.protected, file_key(&state)) {
        (true, Some(key)) if manifest.opens_with(&key) => Some(key),
        (true, _) => anyhow::bail!("Enter the sync password on this PC"),
        (false, Some(_)) => anyhow::bail!("This sync folder had a password and has none now: stop syncing here, then set it up again"),
        (false, None) => None,
    };
    let mut read = Vec::new();
    let (total, unreadable) = sync.files().round(&dir, &c.device, key.as_ref(), now_ms(), |s| {
        // A file of another profile put here by hand: passed over, this profile's own round goes on.
        let merged = if let Err(error) = s.is_of(&crate::profile::uid(app)) {
            crate::diag::warn("syncmode", "a sync file passed over", &error.to_string());
            Ok(Merged::default())
        } else {
            take(app, s)
        };
        read.extend(sm::device_file(&s.device).map(|file| (file, s.device_name.chars().take(60).collect(), merged.is_ok())));
        merged
    });
    let (all, fresh) = change_config(&state, |c| note_files(&mut c.files, read, &unreadable)).map_err(anyhow::Error::msg)?;
    sync.inner.lock().unwrap().unreadable = all;
    if !fresh.is_empty() {
        crate::diag::warn("syncmode", "a sync file can't be read", &unreadable.iter().map(|u| u.error.as_str()).collect::<Vec<_>>().join(", "));
        let _ = app.emit_to("main", "sync-unreadable", &fresh);
    }
    let mark = mark(&state, &c.device, key.is_some())?;
    let written = sync.inner.lock().unwrap().written;
    if written.is_some_and(|(built, _)| built == mark) {
        return Ok(total);
    }
    let mine = snapshot(&state, &c.device, key.is_some())?;
    let h = hash(&stable_json(&mine));
    if written.is_none_or(|(_, last)| last != h) {
        let name = sm::device_file(&c.device).expect("checked id");
        let tmp = dir.join(format!("{name}.tmp"));
        let mut file = std::fs::File::create(&tmp)?;
        file.write_all(&sm::encode(&mine, key.as_ref())?)?;
        // On the disk before the rename: a power cut then leaves the last file, not an empty one.
        file.sync_all()?;
        drop(file);
        std::fs::rename(&tmp, dir.join(name))?;
    }
    sync.inner.lock().unwrap().written = Some((mark, h));
    Ok(total)
}

async fn round(app: &AppHandle) -> CmdResult<Merged> {
    let sync = app.state::<SyncMode>();
    let _one = sync.running.lock().await;
    let a = app.clone();
    let out = tauri::async_runtime::spawn_blocking(move || folder_round(&a)).await.map_err(err)?;
    let mut inner = sync.inner.lock().unwrap();
    match out {
        Ok(m) => {
            inner.last = Some(now_ms());
            inner.error = None;
            logged("folder", Ok(m))
        }
        Err(e) => {
            let text = e.to_string();
            let fresh = inner.fail(&text);
            if fresh { logged("folder", Err(text)) } else { Err(text) }
        }
    }
}

/// A sync exchange (`kind` = folder, offering, joining…) in the diagnostics log: a failure, or what a merge changed.
/// No device name or path in the message; the error's text or the counts as the detail. The result goes on unchanged.
pub(crate) fn logged(kind: &str, result: CmdResult<Merged>) -> CmdResult<Merged> {
    match &result {
        Err(e) => crate::diag::warn("syncmode", &format!("{kind} sync failed"), e),
        // Most rounds change nothing: not one line a minute.
        Ok(merged) if merged.any() => crate::diag::info("syncmode", &format!("{kind} sync merged"), &merged.summary()),
        Ok(_) => {}
    }
    result
}

/// Minute timer (folder mode only; idle otherwise).
pub fn spawn(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST).await;
        loop {
            if config(&app.state::<AppState>()).folder.is_some() {
                let _ = round(&app).await;
            }
            tokio::time::sleep(EVERY).await;
        }
    });
}

#[tauri::command]
pub async fn sync_status(state: State<'_, AppState>, sync: State<'_, SyncMode>) -> CmdResult<Status> {
    let c = config(&state);
    let protected = c.folder.as_ref().and_then(|f| read_manifest(&sync_dir(&state.app, Path::new(f)))).is_some_and(|m| m.protected);
    let onedrive = sm::onedrive_folders(|k| std::env::var(k).ok()).into_iter().filter(|p| p.is_dir()).map(|p| p.display().to_string()).collect();
    let inner = sync.inner.lock().unwrap();
    let mut devices: Vec<Device> = inner.devices.values().cloned().collect();
    devices.sort_by_key(|d| std::cmp::Reverse(d.at));
    Ok(Status { onedrive, folder: c.folder, protected, asked: c.asked, device_name: device_name(), devices, last: inner.last, error: inner.error.clone(), unreadable: inner.unreadable.clone() })
}

/// Before setting up `folder`: does another PC sync there already, with a password?
#[tauri::command]
pub async fn sync_probe(state: State<'_, AppState>, folder: String) -> CmdResult<Probe> {
    let dir = sync_dir(&state.app, Path::new(&folder));
    let me = config(&state).device;
    Ok(match read_manifest(&dir) {
        Some(m) => Probe { exists: true, protected: m.protected, devices: sm::other_files(&dir, &me).len() },
        None => Probe { exists: false, protected: false, devices: 0 },
    })
}

/// Sync through `folder` (made there: `Legato Sync`). New folder: protected if a password is given. Folder used by
/// another PC: its choice holds, the password must match.
#[tauri::command]
pub async fn sync_setup(app: AppHandle, state: State<'_, AppState>, folder: String, password: Option<String>) -> CmdResult<Merged> {
    let root = PathBuf::from(&folder);
    if !root.is_absolute() || !root.is_dir() {
        return Err("This folder can't be found".into());
    }
    let dir = sync_dir(&app, &root);
    let password = password.filter(|p| !p.is_empty());
    let (key, first) = match read_manifest(&dir) {
        Some(m) if m.protected => {
            let pw = password.ok_or("This sync folder has a password: enter it")?;
            let key = tauri::async_runtime::spawn_blocking(move || m.unlock(&pw)).await.map_err(err)?.map_err(err)?;
            (Some(key), false)
        }
        Some(_) => (None, sm::other_files(&dir, &config(&state).device).is_empty()),
        None => {
            std::fs::create_dir_all(&dir).map_err(err)?;
            let (manifest, key) = match password {
                Some(pw) => {
                    let (m, k) = tauri::async_runtime::spawn_blocking(move || Manifest::protected(&pw)).await.map_err(err)?.map_err(err)?;
                    (m, Some(k))
                }
                None => (Manifest::plain(), None),
            };
            std::fs::write(dir.join(MANIFEST), serde_json::to_vec_pretty(&manifest).map_err(err)?).map_err(err)?;
            (key, true)
        }
    };
    match key {
        Some(k) => state.store.save(KEY, &k.iter().map(|b| format!("{b:02x}")).collect::<String>()).map_err(err)?,
        None => state.store.set(KEY, None).map_err(err)?,
    }
    let c = config(&state);
    // The reference, joining others, or resuming this PC's own sync (`sm::settings_through_folder`).
    let configured = c.folder.as_deref() == Some(folder.as_str());
    let wrote_here = sm::device_file(&c.device).is_some_and(|name| dir.join(name).is_file());
    match sm::settings_through_folder(first, configured, wrote_here, !c.peers.is_empty()) {
        sm::OwnSettings::Reference => state.lib().stamp_all_settings(now_ms()).map_err(err)?,
        sm::OwnSettings::TakeOthers => {
            state.lib().take_others_settings().map_err(err)?;
            crate::profile::take_others_settings(&app);
        }
        sm::OwnSettings::Keep => {}
    }
    change_config(&state, |c| {
        c.folder = Some(folder);
        c.asked = true;
    })?;
    app.state::<SyncMode>().forget_folder().await;
    round(&app).await
}

/// Stops syncing here; files stay in the folder (other PCs keep going).
#[tauri::command]
pub async fn sync_stop(state: State<'_, AppState>, sync: State<'_, SyncMode>) -> CmdResult<()> {
    change_config(&state, |c| {
        c.folder = None;
        c.left_a_sync = true;
    })?;
    state.store.set(KEY, None).map_err(err)?;
    sync.forget_folder().await;
    Ok(())
}

#[tauri::command]
pub async fn sync_now(app: AppHandle) -> CmdResult<Merged> {
    round(&app).await
}

/// "Not now" on the OneDrive question.
#[tauri::command]
pub async fn sync_dismiss(state: State<'_, AppState>) -> CmdResult<()> {
    change_config(&state, |c| c.asked = true)
}

/// Over the network only the first profile pairs and syncs, until it is decided how a device joins a profile: an older
/// Legato merges whatever it gets, so another profile's snapshot never leaves that way. (A sync folder keeps the others
/// apart by their own folder.)
pub(crate) fn network_profile(app: &AppHandle) -> CmdResult<()> {
    if crate::profile::uid(app) != music_core::profiles::MAIN_UID {
        return Err("Only the first profile pairs with other devices for now".into());
    }
    Ok(())
}

/// An older Legato's code (the one-off swap): `devices.rs` falls back to it when no new device shows one.
pub(crate) async fn join(app: AppHandle, state: &AppState, code: String) -> CmdResult<Merged> {
    network_profile(&app)?;
    let mine = sm::pack(&snapshot(state, &config(state).device, true).map_err(err)?).map_err(err)?;
    let theirs = nearby::sync_join(code.trim(), &mine).await.map_err(err)?;
    tauri::async_runtime::spawn_blocking(move || sm::unpack(&theirs).and_then(|s| take(&app, &s))).await.map_err(err)?.map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_file_that_cannot_be_read_is_told_once_by_its_pcs_name() {
        let mut files = BTreeMap::new();
        let broken = |file: &str| sm::Unreadable { file: file.into(), error: "Damaged sync file".into() };
        let study = |names: &[&str]| names.iter().map(|n| n.to_string()).collect::<Vec<_>>();
        assert_eq!(note_files(&mut files, vec![("a.legatosync".into(), "Study".into(), true)], &[]), (vec![], vec![]));
        assert_eq!(note_files(&mut files, vec![], &[broken("a.legatosync")]), (study(&["Study"]), study(&["Study"])));
        // The next rounds, a restart in between (the config row read again): Settings still says it, no message.
        let saved = serde_json::to_string(&Config { files, ..Default::default() }).unwrap();
        let mut files = serde_json::from_str::<Config>(&saved).unwrap().files;
        assert_eq!(note_files(&mut files, vec![], &[broken("a.legatosync")]), (study(&["Study"]), vec![]));
        // Its name can be read but a newer app wrote it, seconds after a start: still no message.
        note_files(&mut files, vec![("a.legatosync".into(), "Study".into(), false)], &[]);
        assert_eq!(note_files(&mut files, vec![], &[broken("a.legatosync")]).1, study(&[]));
        // Merged again, then broken again: news. One never read has only its file's name.
        note_files(&mut files, vec![("a.legatosync".into(), "Study".into(), true)], &[]);
        let both = study(&["Study", "b.legatosync"]);
        assert_eq!(note_files(&mut files, vec![], &[broken("a.legatosync"), broken("b.legatosync")]), (both.clone(), both));
        // A config from before: no files known.
        assert!(serde_json::from_str::<Config>(r#"{"device":"d","asked":true}"#).unwrap().files.is_empty());
    }

    #[test]
    fn a_failure_that_repeats_is_logged_once() {
        let mut inner = Inner::default();
        assert!(inner.fail("The sync folder is gone"), "first round to fail");
        for _ in 0..30 {
            assert!(!inner.fail("The sync folder is gone"), "same failure a minute later");
        }
        assert_eq!(inner.error.as_deref(), Some("The sync folder is gone"), "Settings still shows it");
        assert!(inner.fail("Enter the sync password on this PC"), "another failure is news");
        assert!(!inner.fail("Enter the sync password on this PC"));
        // A good round clears the text (round()): the same failure back later is a new one.
        inner.error = None;
        assert!(inner.fail("Enter the sync password on this PC"), "back after a good round");
    }
}
