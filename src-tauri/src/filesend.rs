//! Send local files to a paired device (`docs/file-send.md`): the user picks songs, the other device says yes, the files
//! go straight over the local link and land in its receiving folder, which its library watches. The wire is the file
//! sync's (`music_connectors::{files, filesxfer, filesnet}`); the disk ends are `filesdisk`.

use crate::devices::{addresses, key_of, me};
use crate::{AppState, CmdResult, err, syncmode};
use music_connectors::devices::{Incoming, Refused};
use music_connectors::filemsg::{Stopped, Why};
use music_connectors::files::{self, Accepted, Channel, Registry, Token};
use music_connectors::filesdisk::{self, DiskAsk, DiskSink, DiskSource};
use music_connectors::filesnet::{self, Listing};
use music_connectors::filesxfer::{self, Ask, Decision, Opened, Offered, Settings, Sink, Source};
use music_connectors::freespace;
use music_core::filesync::state::{Opened as StateOpened, State as SyncState};
use serde::Serialize;
use std::collections::HashMap;
use std::path::PathBuf;
use std::pin::Pin;
use std::sync::atomic::{AtomicU32, AtomicU64, Ordering};
use std::sync::{Arc, Mutex};
use std::task::{Context, Poll};
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};
use tokio::io::{AsyncRead, ReadBuf};
use tokio::net::TcpStream;
use tokio::sync::{mpsc, oneshot, watch};

/// The file wire this device says it speaks in its intro (`Intro::files`): 1 on a computer; on a phone only when its
/// receiving folder takes a file (Android 11 on: an app writes its own files in Download; below, nothing is sent to it).
pub fn files_word() -> u32 {
    #[cfg(target_os = "android")]
    {
        static WRITABLE: std::sync::OnceLock<bool> = std::sync::OnceLock::new();
        u32::from(*WRITABLE.get_or_init(|| takes_a_file(std::path::Path::new(PHONE_FOLDER))))
    }
    #[cfg(not(target_os = "android"))]
    {
        1
    }
}

/// A phone's receiving folder: Download/Legato on its own storage. Download takes any kind of file (the `.legato-part`
/// too, which Music would refuse), and the phone's scan already reads Download (`musicFolders`, MainActivity.kt).
#[cfg(target_os = "android")]
const PHONE_FOLDER: &str = "/storage/emulated/0/Download/Legato";

/// Can a file be made, written and removed in `folder` (made when missing)?
#[cfg_attr(not(target_os = "android"), allow(dead_code))]
fn takes_a_file(folder: &std::path::Path) -> bool {
    let probe = folder.join(".legato-probe");
    let written = std::fs::create_dir_all(folder).and_then(|()| std::fs::write(&probe, b"legato"));
    let removed = std::fs::remove_file(&probe);
    written.is_ok() && removed.is_ok()
}
/// Kept free on the receiving disk besides what is received.
const MARGIN: u64 = 256 << 20;
/// The user's answer: a little less than the exchange waits (`filesxfer::Settings::decision_wait`).
const ANSWER_WAIT: Duration = Duration::from_secs(14 * 60);
/// How often the interface hears the progress.
const TICK: Duration = Duration::from_millis(500);
/// The receiving folder, under the system's Music folder.
const FOLDER: &str = "Legato";

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "FileTransferStage")]
pub enum Stage {
    /// Waiting for the receiving device's yes.
    Asking,
    Running,
    Done,
    /// The other device said no, or nothing in time.
    Declined,
    /// Not enough room on the receiving device.
    NoRoom,
    /// The other device is busy with another transfer.
    Busy,
    Cancelled,
    Failed,
}

/// "file-transfer" event: one transfer, sending or receiving, as it goes.
#[derive(Clone, Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "FileTransfer")]
pub struct Transfer {
    pub sending: bool,
    /// The other device's name.
    pub device: String,
    pub files: u32,
    #[ts(type = "number")]
    pub bytes: u64,
    pub done_files: u32,
    #[ts(type = "number")]
    pub done_bytes: u64,
    pub stage: Stage,
    /// Picked songs that could not be sent (no file here, kept online, unreadable).
    pub left_out: u32,
    /// Files that did not arrive whole.
    pub failed: u32,
}

/// "file-offer" event, on the receiving device: the question, with what is left on its disk after.
#[derive(Clone, Debug, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "FileOffer")]
pub struct Offer {
    pub device: String,
    pub files: u32,
    #[ts(type = "number")]
    pub bytes: u64,
    /// Free on the receiving disk once they are there; None when the system can't say.
    #[ts(type = "number | null")]
    pub left: Option<u64>,
    /// Where they will land.
    pub folder: String,
}

/// Transfers running here: one sending and one receiving at most.
pub struct FileSend {
    registry: Registry,
    inner: Mutex<Inner>,
}

impl Default for FileSend {
    fn default() -> FileSend {
        FileSend { registry: Registry::new(), inner: Mutex::new(Inner::default()) }
    }
}

#[derive(Default)]
struct Inner {
    sending: Option<watch::Sender<Option<Stopped>>>,
    receiving: Option<watch::Sender<Option<Stopped>>>,
    /// The flows of the session being received, by its token.
    flows: HashMap<Token, mpsc::Sender<Channel<TcpStream>>>,
    /// The receiving user's answer, while asked.
    answer: Option<oneshot::Sender<bool>>,
}

fn file_send(app: &AppHandle) -> &FileSend {
    app.state::<FileSend>().inner()
}

fn inner(app: &AppHandle) -> std::sync::MutexGuard<'_, Inner> {
    file_send(app).inner.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Bytes and files counted as they go, read by the ticker.
#[derive(Default)]
struct Counted {
    bytes: AtomicU64,
    files: AtomicU32,
}

/// A file being sent, its bytes counted as they are read.
struct CountedReader {
    reader: Box<dyn AsyncRead + Send + Unpin>,
    counted: Arc<Counted>,
}

impl AsyncRead for CountedReader {
    fn poll_read(mut self: Pin<&mut Self>, context: &mut Context<'_>, buffer: &mut ReadBuf<'_>) -> Poll<std::io::Result<()>> {
        let before = buffer.filled().len();
        let polled = Pin::new(&mut self.reader).poll_read(context, buffer);
        let read = buffer.filled().len() - before;
        self.counted.bytes.fetch_add(read as u64, Ordering::Relaxed);
        polled
    }
}

struct CountedSource {
    source: DiskSource,
    counted: Arc<Counted>,
}

#[async_trait::async_trait]
impl Source for CountedSource {
    async fn open(&self, hash: &str, offset: u64) -> anyhow::Result<Option<Opened>> {
        Ok(self.source.open(hash, offset).await?.map(|opened| Opened { reader: Box::new(CountedReader { reader: opened.reader, counted: self.counted.clone() }), size: opened.size }))
    }
}

struct CountedSink {
    sink: DiskSink,
    counted: Arc<Counted>,
}

#[async_trait::async_trait]
impl Sink for CountedSink {
    async fn begin(&mut self, entry: &music_connectors::filemsg::Entry) -> anyhow::Result<filesxfer::Begun> {
        self.sink.begin(entry).await
    }
    async fn write(&mut self, hash: &str, bytes: &[u8]) -> anyhow::Result<()> {
        self.sink.write(hash, bytes).await?;
        self.counted.bytes.fetch_add(bytes.len() as u64, Ordering::Relaxed);
        Ok(())
    }
    async fn commit(&mut self, hash: &str) -> anyhow::Result<()> {
        self.sink.commit(hash).await?;
        self.counted.files.fetch_add(1, Ordering::Relaxed);
        Ok(())
    }
    async fn discard(&mut self, hash: &str) -> anyhow::Result<()> {
        self.sink.discard(hash).await
    }
}

/// The transfer as it is now, told to the interface.
#[derive(Clone)]
struct Told {
    app: AppHandle,
    view: Arc<Mutex<Transfer>>,
    counted: Arc<Counted>,
}

impl Told {
    fn new(app: &AppHandle, view: Transfer) -> Told {
        Told { app: app.clone(), view: Arc::new(Mutex::new(view)), counted: Arc::new(Counted::default()) }
    }

    fn emit(&self) {
        let mut view = self.view.lock().unwrap_or_else(|poisoned| poisoned.into_inner());
        view.done_bytes = self.counted.bytes.load(Ordering::Relaxed);
        if !view.sending {
            view.done_files = self.counted.files.load(Ordering::Relaxed);
        }
        let _ = self.app.emit_to("main", "file-transfer", view.clone());
    }

    fn set(&self, change: impl FnOnce(&mut Transfer)) {
        change(&mut self.view.lock().unwrap_or_else(|poisoned| poisoned.into_inner()));
        self.emit();
    }

    /// Tells the progress every `TICK` until dropped.
    fn ticking(&self) -> tauri::async_runtime::JoinHandle<()> {
        let told = self.clone();
        tauri::async_runtime::spawn(async move {
            loop {
                tokio::time::sleep(TICK).await;
                told.emit();
            }
        })
    }
}

/// How a transfer ended, from what the exchange said.
fn ended(declined: Option<Why>, cancelled: Option<filesxfer::Cancelled>, failed: usize) -> Stage {
    match (declined, cancelled) {
        (Some(Why::Space), _) => Stage::NoRoom,
        (Some(Why::Busy), _) => Stage::Busy,
        (Some(Why::User), _) => Stage::Declined,
        (None, Some(cancelled)) if cancelled.why == Stopped::Space => Stage::NoRoom,
        (None, Some(cancelled)) if cancelled.why == Stopped::User => Stage::Cancelled,
        (None, Some(_)) => Stage::Failed,
        (None, None) if failed > 0 => Stage::Failed,
        (None, None) => Stage::Done,
    }
}

fn device_name(state: &AppState, id: &str) -> String {
    syncmode::config(state).peers.into_iter().find(|peer| peer.card.id == id).map(|peer| peer.card.name).unwrap_or_default()
}

/// Sends the local files of `tracks` to the paired device `device`. Returns once the offer is made; the rest is told by
/// "file-transfer" events.
#[tauri::command]
pub async fn files_send(app: AppHandle, state: State<'_, AppState>, device: String, tracks: Vec<i64>) -> CmdResult<()> {
    let peer = syncmode::config(&state).peers.into_iter().find(|peer| peer.card.id == device).ok_or("Pair this device first")?;
    if peer.files == 0 {
        return Err("That device can't receive files: update Legato on it (a phone can't yet)".into());
    }
    let key = key_of(&state, &device).ok_or("Pair this device again")?;
    if inner(&app).sending.is_some() {
        return Err("Files are already being sent".into());
    }
    let paths: Vec<PathBuf> = {
        let lib = state.lib();
        tracks.iter().filter_map(|id| lib.local_path(*id).ok().flatten()).map(PathBuf::from).collect()
    };
    let without_file = tracks.len().saturating_sub(paths.len());
    if paths.is_empty() {
        return Err("None of these songs has a file on this device".into());
    }
    let (picked, unreadable) = tauri::async_runtime::spawn_blocking(move || filesdisk::pick(&paths)).await.map_err(err)?;
    if picked.is_empty() {
        return Err("These files can't be read on this device".into());
    }
    let source = DiskSource::picked(picked);
    let entries = source.entries();
    let listing: Listing = Arc::new(filesnet::interfaces);
    let me_id = me(&state).id;
    let mut session = None;
    let mut refusal = String::from("Not on the same network: both devices need one Wi-Fi or a cable (no VPN, no mobile data)");
    for addr in addresses(&app, &peer) {
        let Some(local) = filesnet::local_for(addr, &listing()) else { continue };
        let dialed = filesnet::Peer { me: me_id.clone(), peer: device.clone(), key, files: peer.files, addr, local };
        match dialed.open(listing.clone()).await {
            Ok(opened) => {
                session = Some(opened);
                break;
            }
            Err(error) => refusal = if error.is::<Refused>() { String::from("That device said no: it forgot this one, or can't receive files now") } else { error.to_string() },
        }
    }
    let (control, flows) = session.ok_or(refusal)?;
    let (cancel, cancelled) = watch::channel(None);
    {
        let mut running = inner(&app);
        if running.sending.is_some() {
            return Err("Files are already being sent".into());
        }
        running.sending = Some(cancel);
    }
    let told = Told::new(&app, Transfer {
        sending: true,
        device: peer.card.name.clone(),
        files: entries.len() as u32,
        bytes: entries.iter().map(|entry| entry.size).sum(),
        done_files: 0,
        done_bytes: 0,
        stage: Stage::Asking,
        left_out: (without_file + unreadable) as u32,
        failed: 0,
    });
    told.emit();
    let source = Arc::new(CountedSource { source, counted: told.counted.clone() });
    tauri::async_runtime::spawn(async move {
        let ticker = told.ticking();
        let report = filesxfer::send(control, flows, entries, source, cancelled, Settings::default()).await;
        ticker.abort();
        inner(&told.app).sending = None;
        match report {
            Ok(report) => {
                let failed = report.bad.len();
                let stage = ended(report.declined, report.cancelled, failed);
                told.set(|view| {
                    view.done_files = report.got.len() as u32;
                    view.failed = failed as u32;
                    view.stage = stage;
                });
            }
            Err(error) => {
                crate::diag::warn("filesend", "Sending files failed", &error.to_string());
                told.set(|view| view.stage = Stage::Failed);
            }
        }
    });
    Ok(())
}

/// The receiving user's answer to "file-offer".
#[tauri::command]
pub async fn files_answer(app: AppHandle, yes: bool) -> CmdResult<()> {
    if let Some(answer) = inner(&app).answer.take() {
        let _ = answer.send(yes);
    }
    Ok(())
}

/// Stops the transfer sending (or receiving) here; what arrived whole stays.
#[tauri::command]
pub async fn files_cancel(app: AppHandle, sending: bool) -> CmdResult<()> {
    let mut running = inner(&app);
    let cancel = if sending { running.sending.as_ref() } else { running.receiving.as_ref() };
    if let Some(cancel) = cancel {
        let _ = cancel.send(Some(Stopped::User));
    }
    if !sending && let Some(answer) = running.answer.take() {
        let _ = answer.send(false);
    }
    Ok(())
}

/// The folder the user picked for received files (`receivedFolder`, Settings › Accounts › Local files): an absolute path
/// only, anything else is no choice.
#[cfg_attr(target_os = "android", allow(dead_code))]
fn picked_folder(ui: Option<&serde_json::Value>) -> Option<PathBuf> {
    let picked = PathBuf::from(ui?.get("receivedFolder")?.as_str()?);
    picked.is_absolute().then_some(picked)
}

/// The folder received files land in: the one picked, else `Music/Legato`.
#[cfg(not(target_os = "android"))]
fn receiving_folder(app: &AppHandle) -> CmdResult<PathBuf> {
    let ui = app.state::<AppState>().lib().setting("ui").ok().flatten();
    if let Some(picked) = picked_folder(ui.as_ref()) {
        return Ok(picked);
    }
    Ok(app.path().audio_dir().map_err(err)?.join(FOLDER))
}

/// On a phone, always Download/Legato.
#[cfg(target_os = "android")]
fn receiving_folder(_app: &AppHandle) -> CmdResult<PathBuf> {
    Ok(PathBuf::from(PHONE_FOLDER))
}

/// Where received files land when no folder is picked, for Settings.
#[tauri::command]
pub async fn files_folder(app: AppHandle) -> CmdResult<String> {
    Ok(app.path().audio_dir().map_err(err)?.join(FOLDER).display().to_string())
}

/// Asks nothing already here and declines what can't fit (`DiskAsk`), then asks the user.
struct UserAsk {
    disk: DiskAsk,
    told: Told,
    folder: PathBuf,
    busy: bool,
}

#[async_trait::async_trait]
impl Ask for UserAsk {
    async fn decide(&mut self, offered: &Offered) -> Decision {
        if self.busy {
            return Decision::Declined(Why::Busy);
        }
        let wanted = match self.disk.decide(offered).await {
            Decision::Want(hashes) if !hashes.is_empty() => hashes,
            other => return other,
        };
        let bytes: u64 = offered.entries.iter().filter(|entry| wanted.contains(&entry.hash)).map(|entry| entry.size).sum();
        let left = freespace::free_bytes(&self.folder).ok().map(|free| free.saturating_sub(bytes));
        let (answer, answered) = oneshot::channel();
        inner(&self.told.app).answer = Some(answer);
        self.told.set(|view| {
            view.files = wanted.len() as u32;
            view.bytes = bytes;
            view.stage = Stage::Asking;
        });
        let device = self.told.view.lock().unwrap_or_else(|poisoned| poisoned.into_inner()).device.clone();
        let _ = self.told.app.emit_to("main", "file-offer", Offer { device, files: wanted.len() as u32, bytes, left, folder: self.folder.display().to_string() });
        let yes = matches!(tokio::time::timeout(ANSWER_WAIT, answered).await, Ok(Ok(true)));
        inner(&self.told.app).answer = None;
        if yes {
            self.told.set(|view| view.stage = Stage::Running);
            Decision::Want(wanted)
        } else {
            Decision::Declined(Why::User)
        }
    }
}

/// The receiving state and folder: `filesync.db` beside the app's data, the folder made when missing.
fn open_receiving(app: &AppHandle, folder: &std::path::Path) -> anyhow::Result<(Arc<Mutex<SyncState>>, i64)> {
    std::fs::create_dir_all(folder)?;
    let path = crate::profile::root(app)?.join("filesync.db");
    let StateOpened::Ready(state) = SyncState::open(&path)? else { anyhow::bail!("A newer Legato keeps the file sync's state") };
    let id = state.folder(&folder.display().to_string())?.id;
    Ok((Arc::new(Mutex::new(state)), id))
}

/// The receiving folder watched by the library, then scanned: each file links to its song.
async fn watch_received(app: &AppHandle, folder: &std::path::Path) {
    let state = app.state::<AppState>();
    let mut folders = crate::library_cmd::folders(&state.lib());
    // Inside a watched folder already (a phone's Download): scanned again, not added twice.
    let watched = folders.iter().any(|watched| folder.starts_with(watched));
    let folder = folder.display().to_string();
    let result = if watched {
        crate::library_cmd::rescan_local(state).await
    } else {
        folders.push(folder);
        crate::library_cmd::set_local_folders(state, folders).await
    };
    if let Err(error) = result {
        crate::diag::warn("filesend", "Scanning received files failed", &error);
    }
}

/// A connection with `Hello::Files` from a trusted device (`devices::answer`): a session's control, or one of its flows.
pub async fn accepted(app: &AppHandle, incoming: Incoming, me_id: &str, key: &[u8; 32]) {
    if files_word() == 0 {
        return incoming.refuse().await;
    }
    let listing = filesnet::interfaces;
    let accepted = match files::accept(incoming, me_id, key, &file_send(app).registry, &listing).await {
        Ok(accepted) => accepted,
        Err(error) => return crate::diag::info("filesend", "A file connection was refused", &error.to_string()),
    };
    match accepted {
        Accepted::Flow { channel, token } => {
            let flows = inner(app).flows.get(&token).cloned();
            if let Some(flows) = flows {
                let _ = flows.send(channel).await;
            }
        }
        Accepted::Control { channel, live } => receive(app, channel, live).await,
    }
}

async fn receive(app: &AppHandle, control: Channel<TcpStream>, live: files::Live) {
    let state = app.state::<AppState>();
    let device = device_name(&state, live.peer());
    let Ok(folder) = receiving_folder(app) else { return };
    let (sync_state, folder_id) = match open_receiving(app, &folder) {
        Ok(opened) => opened,
        Err(error) => return crate::diag::warn("filesend", "The receiving folder can't be used", &error.to_string()),
    };
    let Ok(sink) = DiskSink::new(folder.clone(), sync_state.clone(), folder_id, live.peer()) else { return };
    let (cancel, cancelled) = watch::channel(None);
    let (flow_sender, flows) = filesnet::handed();
    let busy = {
        let mut running = inner(app);
        let busy = running.receiving.is_some();
        if !busy {
            running.receiving = Some(cancel);
            running.flows.insert(live.token(), flow_sender);
        }
        busy
    };
    let told = Told::new(app, Transfer { sending: false, device, files: 0, bytes: 0, done_files: 0, done_bytes: 0, stage: Stage::Asking, left_out: 0, failed: 0 });
    let question: filesdisk::Question = Box::new(|offered: &Offered| Decision::Want(offered.entries.iter().map(|entry| entry.hash.clone()).collect()));
    let free: filesdisk::FreeSpace = Box::new(|path: &std::path::Path| freespace::free_bytes(path));
    let mut ask = UserAsk { disk: DiskAsk::new(folder.clone(), sync_state, folder_id, free, MARGIN, question), told: told.clone(), folder: folder.clone(), busy };
    let sink: Arc<tokio::sync::Mutex<dyn Sink>> = Arc::new(tokio::sync::Mutex::new(CountedSink { sink, counted: told.counted.clone() }));
    let ticker = told.ticking();
    let report = filesxfer::receive(control, flows, &mut ask, sink, cancelled, Settings::default()).await;
    ticker.abort();
    if busy {
        return;
    }
    {
        let mut running = inner(app);
        running.receiving = None;
        running.flows.remove(&live.token());
        running.answer = None;
    }
    match report {
        Ok(report) => {
            let failed = report.bad.len() + report.failed.len();
            let stage = ended(report.declined, report.cancelled, failed);
            told.set(|view| {
                view.done_files = report.got.len() as u32;
                view.failed = failed as u32;
                view.stage = stage;
            });
            if !report.got.is_empty() {
                watch_received(app, &folder).await;
            }
        }
        Err(error) => {
            crate::diag::warn("filesend", "Receiving files failed", &error.to_string());
            told.set(|view| view.stage = Stage::Failed);
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_absolute_folder_is_a_choice() {
        let ui = |value: serde_json::Value| Some(serde_json::json!({ "receivedFolder": value }));
        let absolute = if cfg!(windows) { "D:\\Received" } else { "/home/me/Received" };
        assert_eq!(picked_folder(ui(serde_json::json!(absolute)).as_ref()), Some(PathBuf::from(absolute)));
        assert_eq!(picked_folder(ui(serde_json::json!("")).as_ref()), None);
        assert_eq!(picked_folder(ui(serde_json::json!("relative/here")).as_ref()), None);
        assert_eq!(picked_folder(ui(serde_json::json!(3)).as_ref()), None);
        assert_eq!(picked_folder(None), None);
    }

    #[test]
    fn a_folder_that_takes_a_file_is_made_and_left_clean() {
        let dir = tempfile::tempdir().unwrap();
        let folder = dir.path().join("Download/Legato");
        assert!(takes_a_file(&folder));
        assert_eq!(std::fs::read_dir(&folder).unwrap().count(), 0);
        let blocked = dir.path().join("file");
        std::fs::write(&blocked, b"x").unwrap();
        assert!(!takes_a_file(&blocked.join("Legato")));
    }

    #[test]
    fn how_a_transfer_ended_is_told_from_the_exchanges_words() {
        let cut = |why| Some(filesxfer::Cancelled { why, by_peer: true });
        assert_eq!(ended(None, None, 0), Stage::Done);
        assert_eq!(ended(None, None, 2), Stage::Failed);
        assert_eq!(ended(Some(Why::User), None, 0), Stage::Declined);
        assert_eq!(ended(Some(Why::Space), None, 0), Stage::NoRoom);
        assert_eq!(ended(Some(Why::Busy), None, 0), Stage::Busy);
        assert_eq!(ended(None, cut(Stopped::User), 0), Stage::Cancelled);
        assert_eq!(ended(None, cut(Stopped::Space), 0), Stage::NoRoom);
        assert_eq!(ended(None, cut(Stopped::Network), 0), Stage::Failed);
    }
}
