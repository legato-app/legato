//! Keep offline: songs of the user's own server copied to this device, so they play without it (`music_core::offline`:
//! names, what to fetch and remove, a copy read from a byte). The interface sends the whole list of kept songs, as
//! server item ids; playlists and albums are its own business. Nothing is kept here but the folder. One worker copies,
//! one song at a time.

use crate::{CmdResult, servers};
use music_connectors::freespace;
use music_connectors::servers::Conn;
use music_core::offline;
use music_core::server::{self, Account};
use music_player::http::{Reply, unreachable};
use serde::Serialize;
use std::collections::{BTreeMap, HashSet};
use std::fs;
use std::io::{self, Write};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard, OnceLock, PoisonError};
use std::time::{Duration, Instant};
use tauri::AppHandle;

/// Said when the disk is nearly full.
const NO_ROOM: &str = "Not enough free space to keep more songs on this device";
/// The server has this long to start sending a song.
const ANSWER: Duration = Duration::from_secs(30);
/// How often a phone's connection is looked at again, while waiting for Wi-Fi or copying.
const RECHECK: Duration = if cfg!(test) { Duration::from_millis(1) } else { Duration::from_secs(10) };

/// The open profile's offline folder, set at the start (`Fetch` has no app to ask).
static DIR: OnceLock<PathBuf> = OnceLock::new();

#[derive(Default)]
struct Worker {
    /// The last list the interface sent.
    wanted: Vec<String>,
    /// Bumped by a new list and by a clear: the pass under way plans again.
    list: u64,
    running: bool,
    copying: Option<String>,
    /// Why the last pass left songs out, in words.
    stopped: Option<String>,
    /// A phone's setting: copy on a metered connection too.
    mobile_data: bool,
    /// Resting until Wi-Fi is back.
    waiting: bool,
}

static WORKER: Mutex<Worker> = Mutex::new(Worker { wanted: Vec::new(), list: 0, running: false, copying: None, stopped: None, mobile_data: false, waiting: false });

fn worker() -> MutexGuard<'static, Worker> {
    WORKER.lock().unwrap_or_else(PoisonError::into_inner)
}

pub fn start(app: &AppHandle) {
    let _ = DIR.set(crate::profile::dirs(app).data.join("offline"));
}

fn folder() -> CmdResult<&'static Path> {
    DIR.get().map(PathBuf::as_path).ok_or_else(|| "Nothing can be kept on this device".into())
}

/// The servers signed in: only theirs are fetched, estimated or removed by a list.
fn keys() -> Vec<String> {
    servers::accounts().iter().map(Account::key).collect()
}

/// A kept copy, as the engine takes a server's ranged answer. `id`: "<server key>:<item>".
pub fn reply(id: &str, from: u64) -> Option<Reply> {
    let (key, item) = server::split_item(id)?;
    let copy = offline::open(DIR.get()?, key, item, from)?;
    Some(Reply { status: 206, content_length: Some(copy.length), content_range: Some(copy.content_range), content_type: Some(copy.content_type.into()), body: Box::new(copy.file) })
}

#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct OfflineEstimate {
    /// Songs of signed-in servers, each once.
    songs: u32,
    /// Bytes still to copy, as far as the servers say.
    bytes: u64,
    /// Songs still to copy whose size the server doesn't say: not in `bytes`.
    unknown: u32,
    /// Bytes free on this device.
    free: u64,
}

/// What keeping these songs would take, for the question asked first.
#[tauri::command]
pub async fn offline_estimate(items: Vec<String>) -> CmdResult<OfflineEstimate> {
    let dir = folder()?;
    let keys = keys();
    let wanted = offline::of_servers(&items, &keys);
    let songs = wanted.len() as u32;
    let copies = offline::copies(dir);
    let mut missing: BTreeMap<&str, Vec<String>> = BTreeMap::new();
    for (key, item) in wanted {
        if !copies.contains_key(&(key.to_string(), offline::copy_name(key, item))) {
            missing.entry(key).or_default().push(item.to_string());
        }
    }
    let (mut bytes, mut unknown) = (0, 0);
    for (key, items) in missing {
        let Some(account) = servers::account(key) else { continue };
        let sizes: Vec<u64> = Conn::from_account(&account).sizes(&items).await.map_err(|e| format!("{e:#}"))?.into_iter().flatten().collect();
        unknown += items.len().saturating_sub(sizes.len()) as u32;
        bytes += sizes.into_iter().sum::<u64>();
    }
    let free = freespace::free_bytes(dir).map_err(|e| e.to_string())?;
    Ok(OfflineEstimate { songs, bytes, unknown, free })
}

/// The whole list of kept songs, sent again when it or `mobile_data` changes: what it lacks is removed, what is missing
/// copied. Songs of a server not signed in are ignored, its copies left alone. `mobile_data` means nothing on a PC.
#[tauri::command]
pub async fn offline_sync(items: Vec<String>, mobile_data: bool) -> CmdResult<()> {
    folder()?;
    let mut worker = worker();
    worker.wanted = items;
    worker.mobile_data = mobile_data;
    worker.waiting = false;
    worker.list += 1;
    if !std::mem::replace(&mut worker.running, true) {
        tauri::async_runtime::spawn(run());
    }
    Ok(())
}

#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct KeptSong {
    item: String,
    bytes: u64,
}

#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct OfflineStatus {
    /// Songs of the last list (signed-in servers, each once).
    songs: u32,
    /// Those with a copy.
    kept: Vec<KeptSong>,
    running: bool,
    /// The song being copied.
    copying: Option<String>,
    /// Why the last pass left songs out.
    stopped: Option<String>,
    /// Nothing is copied until the phone is back on Wi-Fi.
    waiting: bool,
}

#[tauri::command]
pub async fn offline_status() -> CmdResult<OfflineStatus> {
    let dir = folder()?;
    let (items, running, copying, stopped, waiting) = {
        let worker = worker();
        (worker.wanted.clone(), worker.running, worker.copying.clone(), worker.stopped.clone(), worker.waiting)
    };
    let keys = keys();
    let wanted = offline::of_servers(&items, &keys);
    let copies = offline::copies(dir);
    let kept = wanted
        .iter()
        .filter_map(|(key, item)| Some(KeptSong { item: server::item_id(key, item), bytes: fs::metadata(copies.get(&(key.to_string(), offline::copy_name(key, item)))?).ok()?.len() }))
        .collect();
    Ok(OfflineStatus { songs: wanted.len() as u32, kept, running, copying, stopped, waiting })
}

/// Held by the worker: after a panic in a pass, the next list starts one again. A normal end rests under the list's
/// own lock (`run`), so a list sent meanwhile is never missed.
struct Resting;

impl Drop for Resting {
    fn drop(&mut self) {
        if std::thread::panicking() {
            let mut worker = worker();
            worker.running = false;
            worker.copying = None;
            worker.waiting = false;
        }
    }
}

/// Passes until one ends on the list it started with.
async fn run() {
    let _resting = Resting;
    let Some(dir) = DIR.get() else { return };
    loop {
        let (list, wanted) = {
            let mut worker = worker();
            worker.stopped = None;
            (worker.list, worker.wanted.clone())
        };
        let stopped = pass(dir, &wanted, list, || freespace::space(dir).is_ok_and(|(free, total)| offline::has_room(free, total)), waits).await;
        let mut worker = worker();
        worker.copying = None;
        if worker.list == list {
            worker.stopped = stopped;
            worker.running = false;
            return;
        }
    }
}

/// Only a phone's connection can be metered here.
fn metered() -> bool {
    #[cfg(target_os = "android")]
    return crate::network::metered();
    #[cfg(not(target_os = "android"))]
    false
}

fn waits() -> bool {
    let mobile_data = worker().mobile_data;
    offline::waits_for_wifi(mobile_data, metered())
}

/// Rests while the connection may not be used. False: a new list came meanwhile, the pass plans again.
async fn wait_for_wifi(list: u64, waits: &impl Fn() -> bool) -> bool {
    while worker().list == list {
        let waiting = waits();
        worker().waiting = waiting;
        if !waiting {
            return true;
        }
        tokio::time::sleep(RECHECK).await;
    }
    false
}

/// One pass over `wanted`: what nothing keeps removed, what is missing copied while `has_room` (asked before each song)
/// and not `waits` (a phone off Wi-Fi: the pass rests). Returns why songs were left out.
async fn pass(dir: &Path, wanted: &[String], list: u64, has_room: impl Fn() -> bool, waits: impl Fn() -> bool) -> Option<String> {
    let plan = offline::plan(wanted, &offline::files(dir), &keys());
    offline::remove(dir, &plan.remove);
    // Servers off or refusing: their other songs would fail the same.
    let mut down = HashSet::new();
    let (mut stopped, mut copied) = (None, 0);
    'songs: for id in &plan.fetch {
        if worker().list != list {
            break;
        }
        let Some((key, item)) = server::split_item(id) else { continue };
        if down.contains(key) {
            continue;
        }
        let copy_result = loop {
            if !wait_for_wifi(list, &waits).await {
                break 'songs;
            }
            if !has_room() {
                crate::diag::warn("offline", "Copying stopped: the disk is nearly full", "");
                return Some(NO_ROOM.into());
            }
            let result = copy(dir, id, key, item, &waits).await;
            // Cut because Wi-Fi was left: the same song again once back.
            if matches!(result, Ok(true)) || !waits() {
                break result;
            }
        };
        match copy_result {
            Ok(done) => copied += u32::from(done),
            Err(said) => {
                crate::diag::warn("offline", "A song couldn't be kept on this device", &said);
                if unreachable(&io::Error::new(servers::kind_of(&said), said.as_str())) {
                    down.insert(key);
                }
                stopped = Some(said);
            }
        }
    }
    if copied > 0 {
        crate::diag::info("offline", "Songs copied to keep offline", &copied.to_string());
    }
    stopped
}

/// One song into its part, then its name: a half file never plays. False: given up, the list dropped it, its server
/// was signed out or Wi-Fi was left.
async fn copy(dir: &Path, id: &str, key: &str, item: &str, waits: &impl Fn() -> bool) -> Result<bool, String> {
    let Some(account) = servers::account(key) else { return Ok(false) };
    worker().copying = Some(id.to_string());
    let part = offline::part_path(dir, key, item);
    let received = receive(&account, id, item, &part, waits).await;
    if !matches!(received, Ok(true)) {
        let _ = fs::remove_file(&part);
    }
    // Signed out meanwhile: the sign-out's removal may have met the file still open.
    if servers::account(key).is_none() {
        offline::remove_server(dir, key);
    }
    received
}

async fn receive(account: &Account, id: &str, item: &str, part: &Path, waits: &impl Fn() -> bool) -> Result<bool, String> {
    let unwritten = |e: io::Error| format!("The copy couldn't be written: {e}");
    let cut = |why: String| format!("Your music server stopped sending this song ({why})");
    let conn = Conn::from_account(account);
    let mut song = tokio::time::timeout(ANSWER, conn.download(item)).await.map_err(|_| "Your music server doesn't answer (timed out)".to_string())?.map_err(|e| format!("{e:#}"))?;
    if let Some(parent) = part.parent() {
        fs::create_dir_all(parent).map_err(unwritten)?;
    }
    let mut file = fs::File::create(part).map_err(unwritten)?;
    let (mut written, mut seen) = (0u64, 0);
    let mut looked = Instant::now();
    while let Some(chunk) = tokio::time::timeout(servers::CHUNK_WAIT, song.body.chunk()).await.map_err(|_| cut("timed out".into()))?.map_err(|e| cut(format!("{e:#}")))? {
        // A new list that still holds this song lets it finish.
        {
            let worker = worker();
            if worker.list != seen {
                if !worker.wanted.iter().any(|wanted| wanted == id) {
                    return Ok(false);
                }
                seen = worker.list;
            }
        }
        if servers::account(conn.key()).is_none() {
            return Ok(false);
        }
        if looked.elapsed() >= RECHECK {
            if waits() {
                return Ok(false);
            }
            looked = Instant::now();
        }
        file.write_all(&chunk).map_err(unwritten)?;
        written += chunk.len() as u64;
    }
    if written == 0 || song.content_length.is_some_and(|length| length != written) {
        return Err(cut("not all of it came".into()));
    }
    drop(file);
    offline::finish(part, song.content_type.as_deref()).map_err(unwritten)?;
    Ok(true)
}

/// A server signed out: its copies go with it.
pub fn forget(key: &str) {
    if let Some(dir) = DIR.get() {
        offline::remove_server(dir, key);
    }
}

/// Every copy removed (Settings › Storage), the copying stopped. Bytes freed.
pub fn clear() -> u64 {
    {
        let mut worker = worker();
        worker.wanted.clear();
        worker.list += 1;
        worker.stopped = None;
        worker.waiting = false;
    }
    let Some(dir) = DIR.get() else { return 0 };
    let before = music_core::storage::size(dir);
    let _ = fs::remove_dir_all(dir);
    before.saturating_sub(music_core::storage::size(dir))
}

/// The bytes the copies take.
pub fn bytes() -> u64 {
    DIR.get().map_or(0, |dir| music_core::storage::size(dir))
}

#[cfg(test)]
mod tests {
    use super::*;
    use music_connectors::servers::NO_DOWNLOADS;
    use music_core::server::Kind;

    #[test]
    fn a_pass_copies_what_it_can_and_stops_asking_a_server_that_refuses() {
        let mut mock = mockito::Server::new();
        let mut song = |item: &str, status: usize, kind: &str, body: &str, asked: usize| mock.mock("GET", "/rest/download.view").match_query(mockito::Matcher::UrlEncoded("id".into(), item.into())).with_status(status).with_header("content-type", kind).with_body(body).expect(asked).create();
        let gone = song("gone", 200, "application/json", r#"{"subsonic-response":{"status":"failed","error":{"code":70,"message":"no"}}}"#, 1);
        let fine = song("fine", 200, "audio/flac", "0123456789", 2);
        let refused = song("role", 403, "text/html", "Forbidden", 1);
        let after = song("after", 200, "audio/flac", "x", 0);
        let _alone = servers::ACCOUNTS_IN_TEST.lock().unwrap_or_else(PoisonError::into_inner);
        let account = Account { kind: Kind::Subsonic, address: mock.url(), user: "me".into(), password: "pw".into(), ..Default::default() };
        let key = account.key();
        servers::set_accounts(vec![account]);
        let dir = tempfile::tempdir().unwrap();
        let wanted = ["gone", "fine", "role", "after"].map(|item| server::item_id(&key, item));

        let stopped = tauri::async_runtime::block_on(pass(dir.path(), &wanted, 0, || true, || false));
        assert_eq!(stopped.as_deref(), Some(NO_DOWNLOADS));
        assert_eq!(offline::open(dir.path(), &key, "fine", 4).map(|copy| copy.length), Some(6));
        assert_eq!(offline::files(dir.path()).len(), 1, "no part is left behind");
        for asked in [gone, refused, after] {
            asked.assert();
        }
        // A disk nearly full copies nothing and says so; the copy stays.
        assert_eq!(tauri::async_runtime::block_on(pass(dir.path(), &wanted, 0, || false, || false)).as_deref(), Some(NO_ROOM));
        assert_eq!(offline::files(dir.path()).len(), 1);
        // Off Wi-Fi twice, then back: the song is copied then, not given up.
        let elsewhere = tempfile::tempdir().unwrap();
        let looks = std::cell::Cell::new(0);
        let off_wifi = || looks.replace(looks.get() + 1) < 2;
        assert_eq!(tauri::async_runtime::block_on(pass(elsewhere.path(), &wanted[1..2], 0, || true, off_wifi)), None);
        assert_eq!(offline::files(elsewhere.path()).len(), 1);
        assert!(looks.get() > 2 && !worker().waiting);
        fine.assert();
        servers::set_accounts(Vec::new());
    }

    #[test]
    fn a_panic_in_a_pass_leaves_the_worker_free_to_start_again() {
        worker().running = true;
        let ended = std::panic::catch_unwind(|| {
            let _resting = Resting;
            panic!("a pass");
        });
        assert!(ended.is_err() && !worker().running);
    }
}
