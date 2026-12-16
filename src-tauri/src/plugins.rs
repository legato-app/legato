//! Third-party plugins, shell side: the plugins folder (`<app data>\plugins\<id>`), install (a checked copy of the
//! folder the user picked, after they approved its permissions), on / off, and the bridge. Calls a plugin makes come
//! here already permission-checked (`music_plugins`): its storage, the library and the network gateway are answered
//! in Rust; player, menus, panel, style and Live Editor go to the interface ("plugin-call", answered by
//! `plugin_reply`). Logic: `crates/plugins`.

use crate::{AppState, CmdResult, err};
use music_plugins::discord_move;
use music_plugins::quiz;
use music_plugins::storage;
use music_plugins::verify;
use music_plugins::net::{Gateway, Request};
use music_plugins::{Call, Manifest, Outbox, Permission, Route, Running, ThemeScript};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use std::collections::{HashMap, HashSet, VecDeque};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use tauri::{AppHandle, Emitter, Manager, State};

/// Library settings row: each plugin's on / off and approved permissions.
const REGISTRY: &str = "plugins";
const MAX_FILES: usize = 50;
const MAX_SIZE: u64 = 5 << 20;
const MAX_SCRIPT: u64 = 2 << 20;
const FILE_KINDS: [&str; 6] = ["js", "json", "md", "txt", "png", "css"];
const LOG_LINES: usize = 200;

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Entry {
    on: bool,
    granted: Vec<String>,
}

#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct PluginInfo {
    id: String,
    manifest: Option<Manifest>,
    on: bool,
    running: bool,
    granted: Vec<String>,
    /// Broken plugin.json, or why it stopped.
    error: Option<String>,
    folder: String,
    /// Signed by an author the app knows, and unchanged since (`music_plugins::verify`).
    verified: bool,
    /// It has a picture that passed the checks (`music_plugins::icon`), served as `plugin/<id>` (art.rs).
    icon: bool,
}

/// A folder before installing it: what it is and what it asks for.
#[derive(Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "PluginInspect")]
pub struct Inspect {
    manifest: Manifest,
    /// Version installed now (an update).
    installed: Option<String>,
    /// Permissions not approved before (all of them for a new plugin).
    new_permissions: Vec<String>,
    files: usize,
    size: u64,
    verified: bool,
}

#[derive(Default)]
pub struct Plugins {
    running: Mutex<HashMap<String, Running>>,
    errors: Mutex<HashMap<String, String>>,
    logs: Mutex<HashMap<String, VecDeque<String>>>,
    gateway: Gateway,
    /// A blind test is open (`plugin_quiz`): plugins learn nothing of what plays.
    quiz: AtomicBool,
    /// Plugins with a library search running: one at a time each (a search reads the whole library).
    searching: Mutex<HashSet<String>>,
}

/// A plugin's search slot, given back when the search ends however it ends.
struct Searching<'a> {
    plugins: &'a Plugins,
    plugin: &'a str,
}

impl<'a> Searching<'a> {
    fn start(plugins: &'a Plugins, plugin: &'a str) -> Result<Self, String> {
        let free = plugins.searching.lock().unwrap().insert(plugin.to_string());
        free.then(|| Self { plugins, plugin }).ok_or_else(|| "library.search: one search at a time".to_string())
    }
}

impl Drop for Searching<'_> {
    fn drop(&mut self) {
        self.plugins.searching.lock().unwrap().remove(self.plugin);
    }
}

fn dir(app: &AppHandle) -> CmdResult<PathBuf> {
    Ok(crate::profile::dirs(app).plugins)
}

fn registry(state: &AppState) -> HashMap<String, Entry> {
    state.lib().setting_as(REGISTRY).unwrap_or_default()
}

fn save_registry(state: &AppState, r: &HashMap<String, Entry>) -> CmdResult<()> {
    state.lib().set_setting(REGISTRY, &json!(r)).map_err(err)
}

/// An installed plugin's picture, checked again as it is served.
pub fn icon(app: &AppHandle, id: &str) -> Option<Vec<u8>> {
    // The id from a URL: a plain folder name only.
    if !music_plugins::manifest::id_ok(id) {
        return None;
    }
    let folder = dir(app).ok()?.join(id);
    music_plugins::icon::read(&folder, &Manifest::read(&folder).ok()?)
}

/// The files that would be copied: plain files of known kinds, flat, bounded.
fn files(folder: &Path, m: &Manifest) -> anyhow::Result<Vec<(PathBuf, u64)>> {
    let mut out = Vec::new();
    for e in std::fs::read_dir(folder)? {
        let e = e?;
        let meta = std::fs::symlink_metadata(e.path())?;
        let kind_ok = e.path().extension().and_then(|x| x.to_str()).is_some_and(|x| FILE_KINDS.contains(&x.to_lowercase().as_str()))
            || e.file_name().to_str().is_some_and(|name| music_plugins::manifest::FILES.contains(&name) || [verify::FILE_LIST, verify::SIGNATURE].contains(&name));
        if meta.is_file() && kind_ok {
            out.push((e.path(), meta.len()));
        }
    }
    anyhow::ensure!(out.len() <= MAX_FILES, "Too many files (over {MAX_FILES})");
    anyhow::ensure!(out.iter().map(|(_, s)| s).sum::<u64>() <= MAX_SIZE, "Plugin over 5 MB");
    let main = out.iter().find(|(p, _)| p.file_name().and_then(|n| n.to_str()) == Some(m.main.as_str())).ok_or_else(|| anyhow::anyhow!("{} is missing", m.main))?;
    anyhow::ensure!(main.1 <= MAX_SCRIPT, "{} is over 2 MB", m.main);
    Ok(out)
}

/// "plugin-call" event: a plugin asks the interface for something (answered by `plugin_reply`).
#[derive(Clone, Serialize, ts_rs::TS)]
#[ts(export, rename = "PluginCall")]
struct UiCall {
    plugin: String,
    id: u64,
    method: String,
    #[ts(type = "Record<string, unknown>")]
    args: Value,
}

/// Bridge for one app: calls out, logs kept, stops told to the interface.
struct Bridge(AppHandle);

impl Outbox for Bridge {
    fn call(&self, call: Call) {
        let app = self.0.clone();
        let blank = quiz::blank_answer(&call.method).filter(|_| app.state::<Plugins>().quiz.load(Ordering::Relaxed));
        if call.route != Route::Shell && blank.is_none() {
            let _ = app.emit_to("main", "plugin-call", UiCall { plugin: call.plugin, id: call.id, method: call.method, args: call.args });
            return;
        }
        tauri::async_runtime::spawn(async move {
            let result = match blank {
                Some(empty) => Ok(empty),
                None => shell_call(&app, &call).await,
            };
            if let Some(p) = app.state::<Plugins>().running.lock().unwrap().get(&call.plugin) {
                p.reply(call.id, result);
            }
        });
    }

    fn log(&self, plugin: &str, level: &str, text: &str) {
        let plugins = self.0.state::<Plugins>();
        let mut logs = plugins.logs.lock().unwrap();
        let lines = logs.entry(plugin.to_string()).or_default();
        if lines.len() >= LOG_LINES {
            lines.pop_front();
        }
        lines.push_back(format!("{level}: {}", text.chars().take(2000).collect::<String>()));
    }

    fn stopped(&self, plugin: &str, error: Option<String>) {
        let plugins = self.0.state::<Plugins>();
        if let Some(e) = &error {
            plugins.errors.lock().unwrap().insert(plugin.to_string(), e.clone());
            self.log(plugin, "error", e);
        }
        // Its thread ended by itself (error): forget it, the interface drops its menus and panel.
        if error.is_some() {
            plugins.running.lock().unwrap().remove(plugin);
        }
        let _ = self.0.emit_to("main", "plugin-state", plugin);
    }
}

fn storage_key(id: &str) -> String {
    format!("plugin:{id}")
}

/// Calls answered on the Rust side: the plugin's own storage, the library, the network.
async fn shell_call(app: &AppHandle, call: &Call) -> Result<Value, String> {
    let state = app.state::<AppState>();
    let a = &call.args;
    match call.method.as_str() {
        "storage.get" | "storage.set" | "storage.remove" | "storage.keys" => {
            // A theme's code keeps its own beside what this PC allowed (`theme_code.rs`), never in a profile's library.
            if call.plugin.starts_with(music_plugins::theme::ID_PREFIX) {
                return crate::theme_code::storage(app, &call.plugin, &call.method, a);
            }
            let lib = state.lib();
            let store = storage::store_of(lib.setting(&storage_key(&call.plugin)).ok().flatten());
            let answer = storage::answer(store, &call.method, a, storage::MAX_PLUGIN)?;
            if let Some(changed) = answer.changed {
                lib.set_setting(&storage_key(&call.plugin), &Value::Object(changed)).map_err(err)?;
            }
            Ok(answer.value)
        }
        "library.tracks" => {
            let tracks = state.lib().tracks().map_err(err)?;
            Ok(json!(tracks.iter().map(track_json).collect::<Vec<_>>()))
        }
        "library.playlists" => {
            let lists = state.lib().playlists().map_err(err)?;
            Ok(json!(lists.iter().map(|p| json!({ "id": p.id, "name": p.name, "custom": p.custom, "source": p.source, "trackCount": p.track_count })).collect::<Vec<_>>()))
        }
        "library.playlist" => {
            let id = a["id"].as_i64().ok_or("library.playlist: id")?;
            let lib = state.lib();
            let p = lib.playlists().map_err(err)?.into_iter().find(|p| p.id == id).ok_or("No such playlist")?;
            let tracks = lib.playlist_tracks(id).map_err(err)?;
            Ok(json!({ "id": p.id, "name": p.name, "custom": p.custom, "tracks": tracks.iter().map(track_json).collect::<Vec<_>>() }))
        }
        "discord.set" => {
            let (client_id, mut presence) = music_connectors::discord::from_plugin(a.clone()).map_err(|e| e.to_string())?;
            // The artist's small picture, of the song the app plays (never a name only the plugin gave). The plugin's
            // answer waits for no request: a picture not known yet is asked for behind (`fill_picture`).
            let playing = state.playing_artist.lock().unwrap().clone();
            if let Some((artist, _)) = playing {
                let name = crate::discord::looked_up(&artist);
                if crate::discord::same_artist(&presence.artist, name) {
                    presence.artist_art = crate::discord::known_picture(&state, name).flatten();
                }
            }
            state.discord.send(crate::discord::Update::Set { client_id, presence: Some(presence) });
            crate::discord::fill_picture(app);
            Ok(json!(state.discord.status()))
        }
        "discord.clear" => {
            state.discord.send(crate::discord::Update::Off);
            Ok(Value::Null)
        }
        "discord.status" => Ok(json!(state.discord.status())),
        "library.search" => {
            let plugins = app.state::<Plugins>();
            let _slot = Searching::start(&plugins, &call.plugin)?;
            if a["query"].as_str().is_some_and(|query| query.chars().count() > 200) {
                return Err("library.search: 200 characters at most".into());
            }
            let limit = a["limit"].as_u64().unwrap_or(100).min(100) as usize;
            let tracks = state.lib().tracks().map_err(err)?;
            let found = music_core::plugin_view::search_tracks(&tracks, a["query"].as_str().unwrap_or_default(), limit);
            Ok(json!(found.into_iter().map(track_json).collect::<Vec<_>>()))
        }
        "history.recent" => {
            let limit = a["limit"].as_u64().unwrap_or(100).clamp(1, 500) as u32;
            let lib = state.lib();
            let plays = lib.plays_before(a["before"].as_i64(), limit).map_err(err)?;
            let songs = lib.tracks().map_err(err)?;
            let listened = music_core::plugin_view::recent_plays(&plays, &songs)
                .into_iter()
                .map(|(play, song)| json!({ "trackId": play.track_id, "title": song.track.title, "artist": song.track.artist, "startedAt": play.started_at, "listenedMs": play.listened_ms, "completed": play.completed }));
            Ok(json!(listened.collect::<Vec<_>>()))
        }
        "net.fetch" => {
            let req: Request = serde_json::from_value(a.clone()).map_err(|_| "net.fetch: bad request".to_string())?;
            let r = app.state::<Plugins>().gateway.fetch(&req).await.map(|r| json!(r)).map_err(|e| e.to_string());
            // Answered: the host was reached (a refused one never was). Settings › Privacy.
            if r.is_ok() {
                music_core::netlog::note_url(&req.url, music_core::netlog::Via::Plugin, false);
            }
            r
        }
        m => Err(format!("Unknown method: {m}")),
    }
}

/// A song as plugins see it: no local file path.
fn track_json(t: &music_core::library::LibraryTrack) -> Value {
    let sources: Vec<&str> = t.track.ids.keys().map(|s| s.as_str()).collect();
    json!({ "id": t.id, "title": t.track.title, "artist": t.track.artist, "album": t.track.album, "durationMs": t.track.duration_ms, "sources": sources, "art": t.track.art.as_deref().filter(|art| music_connectors::art::public_cover(art)) })
}

fn start(app: &AppHandle, id: &str, granted: &[String]) -> CmdResult<()> {
    let folder = dir(app)?.join(id);
    let m = Manifest::read(&folder).map_err(err)?;
    let code = std::fs::read_to_string(folder.join(&m.main)).map_err(err)?;
    // Only what was approved and is still asked for.
    let granted: Vec<Permission> = m.permissions().into_iter().filter(|p| granted.contains(&p.as_string())).collect();
    let plugins = app.state::<Plugins>();
    plugins.errors.lock().unwrap().remove(id);
    let running = Running::start(m, granted, code, &app.package_info().version.to_string(), Arc::new(Bridge(app.clone())));
    plugins.running.lock().unwrap().insert(id.to_string(), running);
    Ok(())
}

/// A theme's code, in a plugin's place (`theme.<theme id>`): one at most runs, the current theme's. Its id.
pub(crate) fn start_theme_code(app: &AppHandle, theme_id: &str, name: &str, script: ThemeScript) -> String {
    stop_theme_code(app);
    // The user approved this very code with what it asks for (`theme_code.rs`): all of it is granted.
    let approved = script.permissions.clone();
    let running = Running::start_theme(theme_id, name, script, &approved, &app.package_info().version.to_string(), Arc::new(Bridge(app.clone())));
    let id = running.manifest.id.clone();
    let plugins = app.state::<Plugins>();
    plugins.errors.lock().unwrap().remove(&id);
    plugins.running.lock().unwrap().insert(id.clone(), running);
    id
}

/// Whatever theme's code runs, stopped: the interface takes off what it changed.
pub(crate) fn stop_theme_code(app: &AppHandle) {
    let ids: Vec<String> = app.state::<Plugins>().running.lock().unwrap().keys().filter(|id| id.starts_with(music_plugins::theme::ID_PREFIX)).cloned().collect();
    for id in ids {
        stop(app, &id);
    }
}

/// The theme's code running now, if any.
pub(crate) fn theme_code_running(app: &AppHandle) -> Option<String> {
    app.state::<Plugins>().running.lock().unwrap().keys().find(|id| id.starts_with(music_plugins::theme::ID_PREFIX)).cloned()
}

fn stop(app: &AppHandle, id: &str) {
    // Dropping it stops its thread.
    let stopped = app.state::<Plugins>().running.lock().unwrap().remove(id);
    // What it showed on Discord goes with it.
    if stopped.is_some_and(|running| running.granted().contains(&Permission::DiscordPresence)) {
        app.state::<AppState>().discord.send(crate::discord::Update::Off);
    }
    let _ = app.emit_to("main", "plugin-state", id);
}

/// At launch: the plugins left on, the bundled one refreshed first.
pub fn start_all(app: &AppHandle) {
    let state = app.state::<AppState>();
    let reg = registry(&state);
    if let (Ok(root), Ok(bundled)) = (dir(app), Manifest::parse(discord_move::FILES[0].1))
        && reg.contains_key(&bundled.id)
    {
        match discord_move::refresh(&root.join(&bundled.id)) {
            Ok(true) => crate::diag::info("plugins", "bundled plugin refreshed", ""),
            Ok(false) => {}
            Err(error) => crate::diag::warn("plugins", "bundled plugin not refreshed", &format!("{error:#}")),
        }
    }
    for (id, e) in reg {
        if !e.on {
            continue;
        }
        if let Err(error) = start(app, &id, &e.granted) {
            app.state::<Plugins>().errors.lock().unwrap().insert(id.clone(), error);
        }
        // Started after the page listed them: it looks again.
        let _ = app.emit_to("main", "plugin-state", &id);
    }
}

#[tauri::command]
pub async fn plugins_list(app: AppHandle, state: State<'_, AppState>, plugins: State<'_, Plugins>) -> CmdResult<Vec<PluginInfo>> {
    let reg = registry(&state);
    let root = dir(&app)?;
    let mut out = Vec::new();
    let trusted = verify::trusted();
    for e in std::fs::read_dir(&root).into_iter().flatten().flatten() {
        let Some(id) = e.file_name().to_str().map(String::from) else { continue };
        if !e.path().is_dir() {
            continue;
        }
        let entry = reg.get(&id).cloned().unwrap_or_default();
        let (manifest, broken) = match Manifest::read(&e.path()) {
            Ok(m) => (Some(m), None),
            Err(e) => (None, Some(e.to_string())),
        };
        out.push(PluginInfo {
            verified: manifest.as_ref().is_some_and(|m| verify::verified(&e.path(), &m.author, &trusted)),
            icon: manifest.as_ref().is_some_and(|m| music_plugins::icon::read(&e.path(), m).is_some()),
            running: plugins.running.lock().unwrap().contains_key(&id),
            error: broken.or_else(|| plugins.errors.lock().unwrap().get(&id).cloned()),
            folder: e.path().display().to_string(),
            on: entry.on,
            granted: entry.granted,
            manifest,
            id,
        });
    }
    out.sort_by(|a, b| a.id.cmp(&b.id));
    Ok(out)
}

#[tauri::command]
pub async fn plugin_inspect(app: AppHandle, state: State<'_, AppState>, folder: String) -> CmdResult<Inspect> {
    let folder = PathBuf::from(folder);
    let m = Manifest::read(&folder).map_err(err)?;
    let files = files(&folder, &m).map_err(err)?;
    let installed = Manifest::read(&dir(&app)?.join(&m.id)).ok().map(|x| x.version);
    let granted = registry(&state).get(&m.id).map(|e| e.granted.clone()).unwrap_or_default();
    let verified = verify::verified(&folder, &m.author, &verify::trusted());
    Ok(Inspect { verified, new_permissions: music_plugins::perms::added(&granted, &m.permissions), installed, files: files.len(), size: files.iter().map(|(_, s)| s).sum(), manifest: m })
}

/// Installs (or updates) the plugin in `folder`, its permissions approved by the user, and turns it on.
#[tauri::command]
pub async fn plugin_install(app: AppHandle, state: State<'_, AppState>, folder: String) -> CmdResult<String> {
    let folder = PathBuf::from(folder);
    let m = Manifest::read(&folder).map_err(err)?;
    let files = files(&folder, &m).map_err(err)?;
    let target = dir(&app)?.join(&m.id);
    if folder.canonicalize().ok() == target.canonicalize().ok() {
        return Err("This is the installed copy".into());
    }
    stop(&app, &m.id);
    let tmp = dir(&app)?.join(format!(".{}.new", m.id));
    let _ = std::fs::remove_dir_all(&tmp);
    std::fs::create_dir_all(&tmp).map_err(err)?;
    for (path, _) in &files {
        std::fs::copy(path, tmp.join(path.file_name().expect("file"))).map_err(err)?;
    }
    let _ = std::fs::remove_dir_all(&target);
    std::fs::rename(&tmp, &target).map_err(err)?;
    let mut reg = registry(&state);
    reg.insert(m.id.clone(), Entry { on: true, granted: m.permissions.clone() });
    save_registry(&state, &reg)?;
    start(&app, &m.id, &m.permissions)?;
    Ok(m.id)
}

/// Done once per library: the settings row.
const DISCORD_MOVED: &str = "discordPluginMoved1";

/// For who had the built-in Discord presence on (`settings`: its settings): the bundled plugin installed, its
/// permissions granted, the settings moved into its storage. Done now: "moved", or "kept" for a plugin installed by
/// hand already (its settings and grants left alone here; `start_all` still replaces the files of a copy older than the
/// app's); the interface switches the old one off. None: done before.
#[tauri::command]
pub async fn plugin_adopt_discord(app: AppHandle, state: State<'_, AppState>, settings: Value) -> CmdResult<Option<&'static str>> {
    if state.lib().setting(DISCORD_MOVED).map_err(err)?.is_some() {
        return Ok(None);
    }
    let manifest = Manifest::parse(discord_move::FILES[0].1).map_err(err)?;
    let mut reg = registry(&state);
    let new = !reg.contains_key(&manifest.id);
    if new {
        let target = dir(&app)?.join(&manifest.id);
        std::fs::create_dir_all(&target).map_err(err)?;
        for (name, content) in discord_move::FILES {
            std::fs::write(target.join(name), content).map_err(err)?;
        }
        state.lib().set_setting(&storage_key(&manifest.id), &discord_move::storage(&settings)).map_err(err)?;
        reg.insert(manifest.id.clone(), Entry { on: true, granted: manifest.permissions.clone() });
        save_registry(&state, &reg)?;
        start(&app, &manifest.id, &manifest.permissions)?;
        let _ = app.emit_to("main", "plugin-state", &manifest.id);
    }
    state.lib().set_setting(DISCORD_MOVED, &json!(true)).map_err(err)?;
    Ok(Some(if new { "moved" } else { "kept" }))
}

#[tauri::command]
pub async fn plugin_set(app: AppHandle, state: State<'_, AppState>, id: String, on: bool) -> CmdResult<()> {
    let mut reg = registry(&state);
    let entry = reg.get_mut(&id).ok_or("Plugin not installed")?;
    entry.on = on;
    let granted = entry.granted.clone();
    save_registry(&state, &reg)?;
    if on {
        start(&app, &id, &granted)
    } else {
        stop(&app, &id);
        Ok(())
    }
}

/// Everything the plugin stored (its settings) erased; a running one starts again on its defaults.
#[tauri::command]
pub async fn plugin_reset(app: AppHandle, state: State<'_, AppState>, id: String) -> CmdResult<()> {
    let reg = registry(&state);
    let entry = reg.get(&id).ok_or("Plugin not installed")?;
    // Stopped first: nothing of the old run writes after the erasure.
    stop(&app, &id);
    state.lib().set_setting(&storage_key(&id), &Value::Null).map_err(err)?;
    if entry.on { start(&app, &id, &entry.granted) } else { Ok(()) }
}

/// Removes the plugin, its storage and its log.
#[tauri::command]
pub async fn plugin_uninstall(app: AppHandle, state: State<'_, AppState>, plugins: State<'_, Plugins>, id: String) -> CmdResult<()> {
    stop(&app, &id);
    let mut reg = registry(&state);
    reg.remove(&id);
    save_registry(&state, &reg)?;
    state.lib().set_setting(&storage_key(&id), &Value::Null).map_err(err)?;
    plugins.logs.lock().unwrap().remove(&id);
    plugins.errors.lock().unwrap().remove(&id);
    let target = dir(&app)?.join(&id);
    if target.parent() == Some(dir(&app)?.as_path()) {
        let _ = std::fs::remove_dir_all(target);
    }
    Ok(())
}

/// The interface's answer to a "plugin-call".
#[tauri::command]
pub fn plugin_reply(plugins: State<Plugins>, plugin: String, id: u64, ok: bool, value: Option<Value>, error: Option<String>) {
    if let Some(p) = plugins.running.lock().unwrap().get(&plugin) {
        p.reply(id, if ok { Ok(value.unwrap_or(Value::Null)) } else { Err(error.unwrap_or_else(|| "Failed".into())) });
    }
}

/// An app event for every plugin allowed to hear it (track, playing).
#[tauri::command]
pub fn plugin_event(plugins: State<Plugins>, name: String, payload: Value) {
    if !["track", "playing", "ended", "seek", "volume", "queue"].contains(&name.as_str()) {
        return;
    }
    if plugins.quiz.load(Ordering::Relaxed) && quiz::hides_event(&name) {
        return;
    }
    // A theme's code hears of the app its own way (`theme_event`).
    for (id, p) in plugins.running.lock().unwrap().iter() {
        if !id.starts_with(music_plugins::theme::ID_PREFIX) {
            p.event(&name, payload.clone());
        }
    }
}

/// An event for the theme's code running now, if it may hear it (`THEME_EVENTS`), never what a blind test hides.
pub(crate) fn theme_event(app: &AppHandle, name: &str, payload: Value) {
    let plugins = app.state::<Plugins>();
    if plugins.quiz.load(Ordering::Relaxed) && quiz::hides_event(name) {
        return;
    }
    for (id, p) in plugins.running.lock().unwrap().iter() {
        if id.starts_with(music_plugins::theme::ID_PREFIX) {
            p.event(name, payload.clone());
        }
    }
}

/// A blind test opened or closed. Sync, like `plugin_event`: the two keep the order the interface sent them in.
#[tauri::command]
pub fn plugin_quiz(plugins: State<Plugins>, open: bool) {
    plugins.quiz.store(open, Ordering::Relaxed);
}

/// One plugin's menu item or panel control was used.
#[tauri::command]
pub fn plugin_input(plugins: State<Plugins>, plugin: String, name: String, payload: Value) {
    if !["command", "panel"].contains(&name.as_str()) {
        return;
    }
    if let Some(p) = plugins.running.lock().unwrap().get(&plugin) {
        p.event(&name, payload);
    }
}

/// The visualizer's frame for the plugin whose look shows (bands, beat, level): the latest only, never queued.
#[tauri::command]
pub fn plugin_frame(plugins: State<Plugins>, plugin: String, payload: Value) {
    if let Some(p) = plugins.running.lock().unwrap().get(&plugin) {
        p.frame(payload);
    }
}

#[tauri::command]
pub fn plugin_log(plugins: State<Plugins>, id: String) -> Vec<String> {
    plugins.logs.lock().unwrap().get(&id).map(|l| l.iter().cloned().collect()).unwrap_or_default()
}
