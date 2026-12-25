//! Cast a song to a DLNA / UPnP speaker or TV (Settings › Devices › Cast to speakers, off by default). The renderers
//! on this network are found by SSDP (`music_connectors::dlna`); to play one, this PC serves that single file on a private
//! address and port, behind a random token in the path, and hands the renderer the address. Private peers only, GET and
//! HEAD with byte ranges, one song at a time (a new cast stops the one before), nothing is ever served that is not the song
//! asked for, and nothing leaves the local network. A song of your music server is fetched by this PC as the device asks
//! for it (the engine's own fetcher): the server's address and sign-in never reach the device.

use crate::{AppState, CmdResult, err};
use music_connectors::dlna::{self, Renderer};
use music_core::remote;
use music_player::http::{Fetch, PODCAST, RADIO, parse_range, refused};
use serde::Serialize;
use std::io::{Read, Seek, SeekFrom, Write};
use std::net::{Ipv4Addr, SocketAddr, TcpListener, TcpStream};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::State;
use url::Url;

/// How long the search listens for answers.
const SEARCH: Duration = Duration::from_millis(2500);
/// The file server closes when nothing has been connected to it for this long (a renderer holds its connection while it
/// plays; a paused one that buffered the whole song needs none), so no listener lingers after a song or a forgotten cast.
const IDLE: Duration = Duration::from_secs(300);
/// Descriptions opened at once during a search, and the whole search's limit.
const PARALLEL: usize = 8;
/// Connections of the file server at once: a device opens a few.
const MAX_OPEN: usize = 32;
const SCAN_LIMIT: Duration = Duration::from_secs(8);

#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CastDevice {
    /// Where its description is (the id the other commands take).
    pub id: String,
    pub name: String,
}

struct Serving {
    at: SocketAddr,
    stop: Arc<AtomicBool>,
    /// The control address of the device it was handed to.
    to: Option<Url>,
}

static SERVING: Mutex<Option<Serving>> = Mutex::new(None);

/// The device this PC casts to (its id, then itself), kept from its play to its stop: its description is not read again
/// at every question.
static CASTING: Mutex<Option<(String, Renderer)>> = Mutex::new(None);

/// What the device says it is doing. The rest is None when it doesn't say.
#[derive(Debug, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct CastStatus {
    /// `PLAYING`, `PAUSED_PLAYBACK`, `STOPPED`, `TRANSITIONING`, `NO_MEDIA_PRESENT`.
    pub state: String,
    pub position_ms: Option<u64>,
    pub duration_ms: Option<u64>,
    /// 0 to 100.
    pub volume: Option<u8>,
}

/// The audio type a renderer is told for a file, by its extension; None for anything else (not served).
fn mime_of(path: &Path) -> Option<&'static str> {
    Some(match path.extension()?.to_str()?.to_ascii_lowercase().as_str() {
        "mp3" => "audio/mpeg",
        "flac" => "audio/flac",
        "m4a" | "m4b" | "aac" | "mp4" => "audio/mp4",
        "ogg" | "oga" | "opus" => "audio/ogg",
        "wav" => "audio/wav",
        _ => return None,
    })
}

/// What the file server hands out.
#[derive(Clone)]
enum Served {
    /// A file of this PC.
    File(PathBuf),
    /// A song of your music server: `key` is the engine's name for it (`<server>:<item>`), `fetch` builds each request.
    Server { key: String, transcode: bool, fetch: Arc<dyn Fetch> },
}

const ONLY_SONGS: &str = "Only songs from your files or your music server can be cast";

/// Where a library song to cast comes from.
#[derive(Debug, PartialEq)]
enum Origin {
    File(PathBuf),
    /// Its name for the engine's fetcher.
    Server(String),
}

/// Your file first, else your music server's song. A radio station or a podcast episode is not a song of yours.
fn origin(local: Option<String>, server: Option<String>) -> Option<Origin> {
    local.map(|path| Origin::File(path.into())).or_else(|| server.filter(|key| !key.starts_with(RADIO) && !key.starts_with(PODCAST)).map(Origin::Server))
}

/// The type a device is told for a server song, and whether the server must convert it: its own file when a device
/// takes it, else its MP3 (the engine's own fallback).
fn server_type(sent: Option<&str>) -> (&'static str, bool) {
    let sent = sent.and_then(|kind| kind.split(';').next()).map(|kind| kind.trim().to_ascii_lowercase());
    let taken = ["audio/mpeg", "audio/flac", "audio/mp4", "audio/ogg", "audio/wav"].into_iter().find(|known| sent.as_deref() == Some(*known));
    taken.map_or(("audio/mpeg", true), |kind| (kind, false))
}

/// A server song ready to be served: one request for its type first, off the async thread (`Fetch` blocks on the
/// runtime). Its body is not read.
async fn server_song(key: String, fetch: Arc<dyn Fetch>) -> Result<(Served, &'static str), String> {
    let (probe, asked) = (fetch.clone(), key.clone());
    let (status, sent) = tauri::async_runtime::spawn_blocking(move || probe.get(&asked, 0, false).map(|reply| (reply.status, reply.content_type))).await.map_err(err)?.map_err(err)?;
    if !matches!(status, 200 | 206) {
        return Err(refused(status).to_string());
    }
    let (mime, transcode) = server_type(sent.as_deref());
    Ok((Served::Server { key, transcode, fetch }, mime))
}

/// A request head → (is HEAD, its Range header) when it asks for exactly `/<token>/file` by GET or HEAD.
fn asked(head: &str, token: &str) -> Option<(bool, Option<String>)> {
    let mut lines = head.lines();
    let mut first = lines.next()?.split_whitespace();
    let (method, path) = (first.next()?, first.next()?);
    if !matches!(method, "GET" | "HEAD") || path != format!("/{token}/file") {
        return None;
    }
    let range = lines.find_map(|l| l.split_once(':').filter(|(k, _)| k.trim().eq_ignore_ascii_case("range")).map(|(_, v)| v.trim().to_string()));
    Some((method == "HEAD", range))
}

fn answer(mut stream: TcpStream, served: &Served, mime: &str, token: &str) -> std::io::Result<()> {
    stream.set_write_timeout(Some(Duration::from_secs(30)))?;
    let text = crate::remote::read_head(&mut stream, Duration::from_secs(10))?;
    let Some((is_head, range)) = asked(&text, token) else { return stream.write_all(b"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n") };
    match served {
        Served::File(path) => send_file(stream, path, mime, is_head, range.as_deref()),
        Served::Server { key, transcode, fetch } => relay(stream, fetch.as_ref(), key, *transcode, mime, is_head, range.as_deref()),
    }
}

/// The head of an answer with a song in it. `length` None: the connection's close ends it.
fn song_head(status: &str, mime: &str, length: Option<u64>, content_range: Option<String>) -> String {
    let mut out = format!("HTTP/1.1 {status}\r\nContent-Type: {mime}\r\nAccept-Ranges: bytes\r\ntransferMode.dlna.org: Streaming\r\ncontentFeatures.dlna.org: DLNA.ORG_OP=01;DLNA.ORG_CI=0\r\nConnection: close\r\n");
    if let Some(length) = length {
        out.push_str(&format!("Content-Length: {length}\r\n"));
    }
    if let Some(range) = content_range {
        out.push_str(&format!("Content-Range: {range}\r\n"));
    }
    out.push_str("\r\n");
    out
}

fn send_file(mut stream: TcpStream, path: &Path, mime: &str, is_head: bool, range: Option<&str>) -> std::io::Result<()> {
    let mut file = std::fs::File::open(path)?;
    let len = file.metadata()?.len();
    let Some((first, last)) = crate::art::byte_range(range, len) else {
        return stream.write_all(format!("HTTP/1.1 416 Range Not Satisfiable\r\nContent-Range: bytes */{len}\r\nContent-Length: 0\r\nConnection: close\r\n\r\n").as_bytes());
    };
    let partial = range.is_some();
    let status = if partial { "206 Partial Content" } else { "200 OK" };
    let head = song_head(status, mime, Some(last - first + 1), partial.then(|| format!("bytes {first}-{last}/{len}")));
    stream.write_all(head.as_bytes())?;
    if is_head {
        return Ok(());
    }
    file.seek(SeekFrom::Start(first))?;
    std::io::copy(&mut file.take(last - first + 1), &mut stream)?;
    Ok(())
}

/// A server song passed on as it comes. Nothing of the server's answer is copied to the device but numbers: its length
/// and range. A server that ignores the range sends the whole song, and so does this.
fn relay(mut stream: TcpStream, fetch: &dyn Fetch, key: &str, transcode: bool, mime: &str, is_head: bool, range: Option<&str>) -> std::io::Result<()> {
    const REFUSED: &[u8] = b"HTTP/1.1 502 Bad Gateway\r\nContent-Length: 0\r\nConnection: close\r\n\r\n";
    // A range of a HEAD, or one counted from an end not known yet ("bytes=-500"): the whole song.
    let range = range.filter(|r| !is_head && !r.starts_with("bytes=-"));
    let (from, to) = crate::art::byte_range(range, u64::MAX).unwrap_or((0, u64::MAX - 1));
    let Ok(reply) = fetch.get(key, from, transcode) else { return stream.write_all(REFUSED) };
    let (status, length, content_range) = match reply.status {
        206 if range.is_some() => {
            let Some((start, total)) = reply.content_range.as_deref().and_then(parse_range) else { return stream.write_all(REFUSED) };
            let Some(length) = reply.content_length.or(total.map(|t| t.saturating_sub(start))) else { return stream.write_all(REFUSED) };
            // A range with an end stops there.
            let length = length.min(to.saturating_sub(start).saturating_add(1));
            if length == 0 {
                return stream.write_all(REFUSED);
            }
            let total = total.map_or("*".to_string(), |t| t.to_string());
            ("206 Partial Content", Some(length), Some(format!("bytes {start}-{}/{total}", start + length - 1)))
        }
        200 | 206 => ("200 OK", reply.content_length, None),
        _ => return stream.write_all(REFUSED),
    };
    stream.write_all(song_head(status, mime, length, content_range).as_bytes())?;
    if !is_head {
        std::io::copy(&mut reply.body.take(length.unwrap_or(u64::MAX)), &mut stream)?;
    }
    Ok(())
}

/// Connections open now and when the last one closed: what the idle watch looks at.
struct Busy {
    open: AtomicUsize,
    last: Mutex<Instant>,
}

impl Busy {
    fn done(&self) {
        *self.last.lock().unwrap() = Instant::now();
        self.open.fetch_sub(1, Ordering::Relaxed);
    }

    fn idle_for(&self) -> Option<Duration> {
        (self.open.load(Ordering::Relaxed) == 0).then(|| self.last.lock().unwrap().elapsed())
    }
}

/// Serves `served` on `listener` until `stop`: private peers only, the token in the path.
fn serve(listener: TcpListener, served: Served, mime: &'static str, token: String, stop: Arc<AtomicBool>, busy: Arc<Busy>) {
    for conn in listener.incoming() {
        if stop.load(Ordering::Relaxed) {
            break;
        }
        let Ok(stream) = conn else { continue };
        if busy.open.load(Ordering::Relaxed) >= MAX_OPEN || !stream.peer_addr().is_ok_and(|a| remote::private(a.ip())) {
            continue;
        }
        let (served, token, busy) = (served.clone(), token.clone(), busy.clone());
        busy.open.fetch_add(1, Ordering::Relaxed);
        let spawned = std::thread::Builder::new().name("cast-file".into()).spawn({
            let busy = busy.clone();
            move || {
                let _ = answer(stream, &served, mime, &token);
                busy.done();
            }
        });
        if spawned.is_err() {
            busy.done();
        }
    }
}

fn stop_serving() {
    let taken = SERVING.lock().unwrap().take();
    close(taken);
}

/// Closes the server unless it is for another device: one picked while the device at `control` was told to stop.
fn stop_serving_to(control: &Url) {
    let taken = SERVING.lock().unwrap().take_if(|s| s.to.as_ref().is_none_or(|to| to == control));
    close(taken);
}

fn close(serving: Option<Serving>) {
    let Some(s) = serving else { return };
    s.stop.store(true, Ordering::Relaxed);
    // Wakes the waiting accept, which then sees the flag (on the address it is bound to: 127.0.0.1 is not it).
    let _ = TcpStream::connect_timeout(&s.at, Duration::from_millis(300));
}

/// Whether a renderer doing `state` may still come for the file: a pause can last, and a seek after it opens a new
/// connection. Stopped, empty or out of reach (None): it will not.
fn still_wanted(state: Option<&str>) -> bool {
    matches!(state, Some("PLAYING" | "PAUSED_PLAYBACK" | "TRANSITIONING"))
}

/// Starts serving `served` on `ip`; its address for the renderer. Once nothing has been connected for `idle`, the server
/// closes unless `renderer` (the one it was handed to) still plays or holds it paused.
fn serve_song(ip: Ipv4Addr, served: Served, mime: &'static str, idle: Duration, renderer: Option<Renderer>) -> Result<Url, String> {
    stop_serving();
    let listener = TcpListener::bind((ip, 0)).map_err(err)?;
    let at = listener.local_addr().map_err(err)?;
    let port = at.port();
    let token = remote::new_token();
    let stop = Arc::new(AtomicBool::new(false));
    let (stop_in, token_in) = (stop.clone(), token.clone());
    let busy = Arc::new(Busy { open: AtomicUsize::new(0), last: Mutex::new(Instant::now()) });
    let busy_in = busy.clone();
    std::thread::Builder::new().name("cast".into()).spawn(move || serve(listener, served, mime, token_in, stop_in, busy_in)).map_err(err)?;
    *SERVING.lock().unwrap() = Some(Serving { at, stop: stop.clone(), to: renderer.as_ref().map(|r| r.control.clone()) });
    // The idle watch: closes this server (and only this one) once nothing has been connected to it for `idle`.
    let tick = (idle / 4).clamp(Duration::from_millis(50), Duration::from_secs(15));
    std::thread::Builder::new()
        .name("cast-idle".into())
        .spawn(move || {
            loop {
                std::thread::sleep(tick);
                if stop.load(Ordering::Relaxed) {
                    break;
                }
                if busy.idle_for().is_some_and(|d| d >= idle) {
                    if let Some(r) = &renderer
                        && still_wanted(tauri::async_runtime::block_on(r.transport_state()).ok().as_deref())
                    {
                        continue;
                    }
                    let taken = SERVING.lock().unwrap().take_if(|s| Arc::ptr_eq(&s.stop, &stop));
                    close(taken);
                    break;
                }
            }
        })
        .map_err(err)?;
    Url::parse(&format!("http://{ip}:{port}/{token}/file")).map_err(err)
}

/// Speakers and TVs on this network that can play from an address.
#[tauri::command]
pub async fn cast_scan() -> CmdResult<Vec<CastDevice>> {
    let found = dlna::discover(dlna::SSDP, SEARCH).await.map_err(err)?;
    // Their descriptions are opened together (a few at a time) under one limit, not one after the other.
    let gate = Arc::new(tokio::sync::Semaphore::new(PARALLEL));
    let mut set = tokio::task::JoinSet::new();
    for f in found {
        let gate = gate.clone();
        set.spawn(async move {
            let _slot = gate.acquire().await.ok()?;
            let r = Renderer::open(&f.location).await.ok()?;
            Some(CastDevice { id: f.location.to_string(), name: r.name })
        });
    }
    let mut out = Vec::new();
    let _ = tokio::time::timeout(SCAN_LIMIT, async {
        while let Some(done) = set.join_next().await {
            if let Ok(Some(d)) = done {
                out.push(d);
            }
        }
    })
    .await;
    // Past the limit the ones still waiting are dropped with the set.
    out.sort_by(|a, b| a.name.cmp(&b.name));
    Ok(out)
}

async fn open(id: &str) -> Result<Renderer, String> {
    let url = Url::parse(id).map_err(err)?;
    Renderer::open(&url).await.map_err(err)
}

/// The device cast to when `id` names it, else read from its description.
async fn device(id: &str) -> Result<Renderer, String> {
    let kept = CASTING.lock().unwrap().as_ref().filter(|(at, _)| at == id).map(|(_, renderer)| renderer.clone());
    match kept {
        Some(renderer) => Ok(renderer),
        None => open(id).await,
    }
}

/// Plays a song of this PC's library (your file, or your music server's) on a device found by `cast_scan`, from
/// `position_ms`.
#[tauri::command]
pub async fn cast_play(state: State<'_, AppState>, device_id: String, track_id: i64, title: String, position_ms: u64) -> CmdResult<()> {
    let (local, server) = {
        let lib = state.lib();
        (lib.local_path(track_id).map_err(err)?, lib.server_item(track_id).map_err(err)?)
    };
    let origin = origin(local, server).ok_or(ONLY_SONGS)?;
    let ip = match crate::remote::lan_ip() {
        Some(std::net::IpAddr::V4(ip)) => ip,
        _ => return Err("This PC has no address on a local network".into()),
    };
    let (served, mime) = match origin {
        Origin::File(path) => {
            let mime = mime_of(&path).ok_or("This kind of file cannot be cast")?;
            (Served::File(path), mime)
        }
        Origin::Server(key) => server_song(key, crate::servers::fetcher()).await?,
    };
    // Read anew: a device restarted since the last cast answers elsewhere.
    let renderer = open(&device_id).await?;
    let url = serve_song(ip, served, mime, IDLE, Some(renderer.clone()))?;
    renderer.play_uri(url.as_str(), &title.chars().take(200).collect::<String>(), mime).await.map_err(err)?;
    *CASTING.lock().unwrap() = Some((device_id, renderer.clone()));
    if position_ms > 0 {
        // Some devices need a moment before they take a seek.
        tokio::time::sleep(Duration::from_millis(800)).await;
        let _ = renderer.seek(position_ms).await;
    }
    Ok(())
}

/// `pause`, `play`, `stop` or `seek` (with `ms`) on a device.
#[tauri::command]
pub async fn cast_control(device_id: String, action: String, ms: u64) -> CmdResult<()> {
    let renderer = device(&device_id).await?;
    match action.as_str() {
        "pause" => renderer.pause().await,
        "play" => renderer.play().await,
        "seek" => renderer.seek(ms).await,
        "stop" => {
            let r = renderer.stop().await;
            stop_serving_to(&renderer.control);
            CASTING.lock().unwrap().take_if(|(at, _)| *at == device_id);
            r
        }
        _ => return Err("Not an action".into()),
    }
    .map_err(err)
}

/// Asked by the interface while it casts, never on its own. An error: the device doesn't answer.
#[tauri::command]
pub async fn cast_status(device_id: String) -> CmdResult<CastStatus> {
    let renderer = device(&device_id).await?;
    let state = renderer.transport_state().await.map_err(err)?;
    let (position_ms, duration_ms) = renderer.position().await.unwrap_or_default();
    Ok(CastStatus { state, position_ms, duration_ms, volume: renderer.volume().await.ok() })
}

/// The device's own volume, 0 to 100.
#[tauri::command]
pub async fn cast_volume(device_id: String, level: u8) -> CmdResult<()> {
    device(&device_id).await?.set_volume(level).await.map_err(err)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_the_file_under_the_token_is_asked_for() {
        assert_eq!(asked("GET /tok/file HTTP/1.1\r\nHost: x\r\nRange: bytes=5-\r\n\r\n", "tok"), Some((false, Some("bytes=5-".into()))));
        assert_eq!(asked("HEAD /tok/file HTTP/1.1\r\n\r\n", "tok"), Some((true, None)));
        for bad in ["GET /other/file HTTP/1.1\r\n\r\n", "GET /tok/file/../x HTTP/1.1\r\n\r\n", "POST /tok/file HTTP/1.1\r\n\r\n", "GET / HTTP/1.1\r\n\r\n", ""] {
            assert!(asked(bad, "tok").is_none(), "{bad}");
        }
        assert_eq!(mime_of(Path::new("a/b.FLAC")), Some("audio/flac"));
        assert_eq!(mime_of(Path::new("a/b.exe")), None);
    }

    // 127.0.0.1: the only loopback address every system has (macOS has no 127.0.0.2 unless aliased). That the stop
    // reaches the address the server listens on, not 127.0.0.1, is its own test below, where 127.0.0.2 exists.
    const AT: Ipv4Addr = Ipv4Addr::LOCALHOST;
    /// One server at a time exists (a new one stops the other): the tests that start one take turns.
    static TURN: Mutex<()> = Mutex::new(());

    fn get(port: u16, request: &str) -> Vec<u8> {
        let mut s = TcpStream::connect((AT, port)).unwrap();
        s.write_all(request.as_bytes()).unwrap();
        let mut out = Vec::new();
        s.read_to_end(&mut out).unwrap();
        out
    }

    #[test]
    fn a_file_is_served_whole_or_by_range_and_nothing_else() {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.mp3");
        std::fs::write(&path, b"0123456789").unwrap();
        let url = serve_song(AT, Served::File(path), "audio/mpeg", Duration::from_secs(300), None).unwrap();
        let (port, token) = (url.port().unwrap(), url.path().split('/').nth(1).unwrap().to_string());
        let whole = String::from_utf8(get(port, &format!("GET /{token}/file HTTP/1.1\r\n\r\n"))).unwrap();
        assert!(whole.starts_with("HTTP/1.1 200 OK") && whole.contains("Content-Length: 10") && whole.ends_with("0123456789"), "{whole}");
        let part = String::from_utf8(get(port, &format!("GET /{token}/file HTTP/1.1\r\nRange: bytes=2-4\r\n\r\n"))).unwrap();
        assert!(part.starts_with("HTTP/1.1 206") && part.contains("Content-Range: bytes 2-4/10") && part.ends_with("234"), "{part}");
        let head = String::from_utf8(get(port, &format!("HEAD /{token}/file HTTP/1.1\r\n\r\n"))).unwrap();
        assert!(head.contains("Content-Length: 10") && !head.contains("0123"), "{head}");
        let beyond = String::from_utf8(get(port, &format!("GET /{token}/file HTTP/1.1\r\nRange: bytes=50-60\r\n\r\n"))).unwrap();
        assert!(beyond.starts_with("HTTP/1.1 416"), "{beyond}");
        assert!(String::from_utf8(get(port, "GET /wrong/file HTTP/1.1\r\n\r\n")).unwrap().starts_with("HTTP/1.1 404"));
        stop_serving();
        std::thread::sleep(Duration::from_millis(1000));
        assert!(TcpStream::connect_timeout(&SocketAddr::from((AT, port)), Duration::from_millis(500)).is_err(), "stopped");
    }

    #[test]
    fn connections_past_the_most_are_closed_at_once() {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let port = serve_song(AT, Served::File(PathBuf::from("a.mp3")), "audio/mpeg", Duration::from_secs(300), None).unwrap().port().unwrap();
        let mut crowd: Vec<_> = (0..MAX_OPEN + 4).map(|_| TcpStream::connect((AT, port)).unwrap()).collect();
        let last = crowd.last_mut().unwrap();
        last.set_read_timeout(Some(Duration::from_secs(3))).unwrap();
        // 0 bytes or a reset, not the wait a silent one is given.
        let closed = match last.read(&mut [0u8; 1]) {
            Ok(read) => read == 0,
            Err(error) => error.kind() == std::io::ErrorKind::ConnectionReset,
        };
        stop_serving();
        assert!(closed);
    }

    #[test]
    fn a_server_nobody_uses_closes_itself_and_a_used_one_stays() {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.mp3");
        std::fs::write(&path, b"0123456789").unwrap();
        let url = serve_song(AT, Served::File(path), "audio/mpeg", Duration::from_millis(1500), None).unwrap();
        let (port, token) = (url.port().unwrap(), url.path().split('/').nth(1).unwrap().to_string());
        std::thread::sleep(Duration::from_millis(900));
        assert!(get(port, &format!("GET /{token}/file HTTP/1.1\r\n\r\n")).starts_with(b"HTTP/1.1 200"), "a request keeps it open");
        std::thread::sleep(Duration::from_millis(900));
        assert!(get(port, &format!("GET /{token}/file HTTP/1.1\r\n\r\n")).starts_with(b"HTTP/1.1 200"), "its idle time counts from the last request");
        std::thread::sleep(Duration::from_millis(4000));
        assert!(TcpStream::connect_timeout(&SocketAddr::from((AT, port)), Duration::from_millis(500)).is_err(), "closed when idle");
        assert!(SERVING.lock().unwrap().is_none());
    }

    #[test]
    fn a_paused_renderer_keeps_its_server_and_a_stopped_one_lets_it_close() {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let mut s = mockito::Server::new();
        let answer = |state: &str| format!("<s:Envelope><s:Body><CurrentTransportState>{state}</CurrentTransportState></s:Body></s:Envelope>");
        let paused = s.mock("POST", "/ctl").with_body(answer("PAUSED_PLAYBACK")).create();
        let renderer = Renderer { name: "TV".into(), control: Url::parse(&format!("{}/ctl", s.url())).unwrap(), volume: None };
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.mp3");
        std::fs::write(&path, b"0123456789").unwrap();
        let url = serve_song(AT, Served::File(path), "audio/mpeg", Duration::from_millis(200), Some(renderer)).unwrap();
        let port = url.port().unwrap();
        std::thread::sleep(Duration::from_millis(900));
        assert!(TcpStream::connect_timeout(&SocketAddr::from((AT, port)), Duration::from_millis(500)).is_ok(), "a long pause keeps it open");
        paused.remove();
        s.mock("POST", "/ctl").with_body(answer("STOPPED")).create();
        std::thread::sleep(Duration::from_millis(2000));
        assert!(TcpStream::connect_timeout(&SocketAddr::from((AT, port)), Duration::from_millis(500)).is_err(), "closed once it stopped");
    }

    #[test]
    fn the_stop_reaches_the_address_the_server_listens_on() {
        // The app binds the LAN's address, not 127.0.0.1: a second loopback address stands in for it, where there is one.
        let other = Ipv4Addr::new(127, 0, 0, 2);
        if std::net::TcpListener::bind((other, 0)).is_err() {
            eprintln!("no 127.0.0.2 on this system (macOS): skipped");
            return;
        }
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.mp3");
        std::fs::write(&path, b"0123456789").unwrap();
        let port = serve_song(other, Served::File(path), "audio/mpeg", Duration::from_secs(300), None).unwrap().port().unwrap();
        stop_serving();
        std::thread::sleep(Duration::from_millis(1000));
        assert!(TcpStream::connect_timeout(&SocketAddr::from((other, port)), Duration::from_millis(500)).is_err(), "stopped");
    }

    #[test]
    fn the_cast_device_is_asked_without_its_description_until_the_stop() {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let mut s = mockito::Server::new();
        let control = Url::parse(&format!("{}/ctl", s.url())).unwrap();
        // No description is served at the id: only the kept session can answer.
        let id = format!("{}/desc.xml", s.url());
        let soap = |s: &mut mockito::Server, action: &str, body: &str| s.mock("POST", "/ctl").match_header("soapaction", mockito::Matcher::Regex(format!("#{action}\""))).with_body(body).create();
        soap(&mut s, "GetTransportInfo", "<CurrentTransportState>PLAYING</CurrentTransportState>");
        soap(&mut s, "GetPositionInfo", "<TrackDuration>0:03:00</TrackDuration><RelTime>0:00:09</RelTime>");
        let stop = soap(&mut s, "Stop", "<ok/>");
        // What a play leaves behind.
        *CASTING.lock().unwrap() = Some((id.clone(), Renderer { name: "TV".into(), control, volume: None }));
        let status = tauri::async_runtime::block_on(cast_status(id.clone())).unwrap();
        assert_eq!(status, CastStatus { state: "PLAYING".into(), position_ms: Some(9_000), duration_ms: Some(180_000), volume: None });
        assert!(tauri::async_runtime::block_on(cast_volume(id.clone(), 10)).is_err(), "no volume control there");
        tauri::async_runtime::block_on(cast_control(id.clone(), "stop".into(), 0)).unwrap();
        stop.assert();
        assert!(CASTING.lock().unwrap().is_none());
        assert!(tauri::async_runtime::block_on(cast_status(id)).is_err(), "forgotten: its description is asked, and there is none");
    }

    #[test]
    fn a_stop_for_one_device_leaves_what_another_is_served() {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let at = |control: &str| Url::parse(control).unwrap();
        let second = Renderer { name: "Second".into(), control: at("http://127.0.0.1:2/ctl"), volume: None };
        serve_song(AT, Served::File(PathBuf::from("a.mp3")), "audio/mpeg", Duration::from_secs(300), Some(second)).unwrap();
        stop_serving_to(&at("http://127.0.0.1:1/ctl"));
        assert!(SERVING.lock().unwrap().is_some(), "the first's stop, come late");
        stop_serving_to(&at("http://127.0.0.1:2/ctl"));
        assert!(SERVING.lock().unwrap().is_none());
    }

    #[test]
    fn only_playing_or_paused_wants_the_file() {
        for s in ["PLAYING", "PAUSED_PLAYBACK", "TRANSITIONING"] {
            assert!(still_wanted(Some(s)), "{s}");
        }
        for s in [Some("STOPPED"), Some("NO_MEDIA_PRESENT"), None] {
            assert!(!still_wanted(s), "{s:?}");
        }
    }

    /// A music server of ten bytes: where each fetch started, and what it answers.
    struct Server {
        fetched: Mutex<Vec<u64>>,
        status: u16,
    }

    impl Fetch for Server {
        fn get(&self, _: &str, from: u64, _: bool) -> std::io::Result<music_player::http::Reply> {
            self.fetched.lock().unwrap().push(from);
            if self.status == 0 {
                return Err(std::io::Error::other("Your music server doesn't answer"));
            }
            let from = if self.status == 206 { from } else { 0 };
            Ok(music_player::http::Reply {
                status: self.status,
                content_length: Some(10 - from),
                content_range: (self.status == 206).then(|| format!("bytes {from}-9/10")),
                content_type: Some("audio/mpeg".into()),
                body: Box::new(std::io::Cursor::new(b"0123456789"[from as usize..].to_vec())),
            })
        }
    }

    /// Serves a song of `server` and gives the way to ask for it: the request's first line and headers → the answer.
    fn relayed(server: &Arc<Server>) -> impl Fn(&str, &str) -> String {
        let served = Served::Server { key: "home:item-7".into(), transcode: false, fetch: server.clone() };
        let url = serve_song(AT, served, "audio/mpeg", Duration::from_secs(300), None).unwrap();
        let (port, token) = (url.port().unwrap(), url.path().split('/').nth(1).unwrap().to_string());
        assert!(!url.as_str().contains("item-7"), "{url}");
        move |request, headers| {
            let request = request.replace("TOKEN", &token);
            let answer = String::from_utf8(get(port, &format!("{request} HTTP/1.1\r\n{headers}\r\n"))).unwrap();
            assert!(!answer.contains("item-7") && !answer.contains("home"), "{answer}");
            answer
        }
    }

    #[test]
    fn a_server_song_is_fetched_when_asked_and_passed_on_by_range() {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let server = Arc::new(Server { fetched: Mutex::new(Vec::new()), status: 206 });
        let ask = relayed(&server);
        assert!(server.fetched.lock().unwrap().is_empty(), "nothing fetched before the device asks");
        let whole = ask("GET /TOKEN/file", "");
        assert!(whole.starts_with("HTTP/1.1 200 OK") && whole.contains("Content-Length: 10") && !whole.contains("Content-Range") && whole.ends_with("\r\n\r\n0123456789"), "{whole}");
        let from = ask("GET /TOKEN/file", "Range: bytes=4-\r\n");
        assert!(from.starts_with("HTTP/1.1 206") && from.contains("Content-Range: bytes 4-9/10") && from.contains("Content-Length: 6") && from.ends_with("\r\n\r\n456789"), "{from}");
        let closed = ask("GET /TOKEN/file", "Range: bytes=2-5\r\n");
        assert!(closed.starts_with("HTTP/1.1 206") && closed.contains("Content-Range: bytes 2-5/10") && closed.contains("Content-Length: 4") && closed.ends_with("\r\n\r\n2345"), "{closed}");
        let head = ask("HEAD /TOKEN/file", "");
        assert!(head.starts_with("HTTP/1.1 200 OK") && head.contains("Content-Length: 10") && head.ends_with("\r\n\r\n"), "{head}");
        assert_eq!(*server.fetched.lock().unwrap(), [0, 4, 2, 0]);
        assert!(ask("GET /other/file", "").starts_with("HTTP/1.1 404"));
        assert_eq!(server.fetched.lock().unwrap().len(), 4, "a wrong token fetches nothing");
        stop_serving();
    }

    #[test]
    fn a_song_to_cast_is_your_file_first_else_your_servers_never_a_station() {
        let some = |text: &str| Some(text.to_string());
        assert_eq!(origin(some("a.mp3"), some("home:1")), Some(Origin::File("a.mp3".into())));
        assert_eq!(origin(None, some("home:1")), Some(Origin::Server("home:1".into())));
        for none in [some("radio:http://x/stream"), some("podcast:http://x/a.mp3"), None] {
            assert_eq!(origin(None, none), None);
        }
        assert_eq!(server_type(Some("audio/FLAC; charset=binary")), ("audio/flac", false));
        assert_eq!(server_type(Some("audio/x-ms-wma")), ("audio/mpeg", true));
        assert_eq!(server_type(None), ("audio/mpeg", true));
    }

    #[test]
    fn a_server_song_is_asked_for_its_type_once_off_the_async_thread() {
        let server = Arc::new(Server { fetched: Mutex::new(Vec::new()), status: 206 });
        let (served, mime) = tauri::async_runtime::block_on(server_song("home:1".into(), server.clone())).unwrap();
        assert!(matches!(served, Served::Server { transcode: false, .. }) && mime == "audio/mpeg");
        assert_eq!(*server.fetched.lock().unwrap(), [0]);
        let refusing = Arc::new(Server { fetched: Mutex::new(Vec::new()), status: 401 });
        let said = tauri::async_runtime::block_on(server_song("home:1".into(), refusing)).err().unwrap();
        assert!(said.contains("refused the sign-in"), "{said}");
    }

    #[test]
    fn a_server_that_ignores_the_range_or_refuses_is_said_so() {
        let _turn = TURN.lock().unwrap_or_else(|e| e.into_inner());
        let whole = relayed(&Arc::new(Server { fetched: Mutex::new(Vec::new()), status: 200 }))("GET /TOKEN/file", "Range: bytes=4-\r\n");
        assert!(whole.starts_with("HTTP/1.1 200 OK") && whole.ends_with("\r\n\r\n0123456789"), "{whole}");
        for status in [0, 401] {
            let said = relayed(&Arc::new(Server { fetched: Mutex::new(Vec::new()), status }))("GET /TOKEN/file", "");
            assert!(said.starts_with("HTTP/1.1 502") && said.ends_with("\r\n\r\n"), "{status}: {said}");
        }
        stop_serving();
    }
}
