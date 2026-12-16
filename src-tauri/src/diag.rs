//! Local diagnostics log (plan: Diagnostics). The file, its lines and the report are `music_core::diag`; here: the thread
//! that writes it (a caller only queues a line, so a slow disk never holds up the window), the panic hook and the two
//! commands. A log that fails to start or write never takes the app down. Nothing is sent anywhere: Settings › About ›
//! Copy diagnostics builds a text the user pastes where they choose.

use crate::AppState;
use music_core::diag::{self as log, Level, Log, Who};
use std::fs::File;
use std::io::{BufWriter, Write};
use std::path::{Path, PathBuf};
use std::sync::OnceLock;
use std::sync::mpsc::{Sender, channel};
use std::time::{Duration, SystemTime};
use tauri::State;

enum Job {
    Line(String),
    /// Answered once every line queued before it is written.
    Flush(Sender<()>),
    /// Every file gone (it holds the open one); answered with the bytes freed.
    Clear(Sender<u64>),
}

static QUEUE: OnceLock<Sender<Job>> = OnceLock::new();
const WRITER: &str = "diag";

/// First thing in setup (`dir` = the app data folder): later steps log, and a panic from here on lands in the file.
/// Nothing is opened here, the writer thread opens the file at its first line.
pub fn init(dir: &Path, version: &str) {
    let (tx, rx) = channel::<Job>();
    let folder = dir.to_path_buf();
    let spawned = std::thread::Builder::new().name(WRITER.into()).spawn(move || {
        let mut file = Log::new(folder);
        for job in rx {
            match job {
                Job::Line(line) => {
                    let _ = file.append(&line);
                }
                Job::Flush(done) => {
                    let _ = done.send(());
                }
                Job::Clear(done) => {
                    let _ = done.send(file.clear());
                }
            }
        }
    });
    if spawned.is_err() || QUEUE.set(tx).is_err() {
        return;
    }
    keep_panics();
    info("app", &format!("started {version}"), "");
    // Desktop only: Android ends a backgrounded app itself, every time.
    #[cfg(desktop)]
    if let Some(was) = log::mark_running(DIR.get_or_init(|| dir.to_path_buf()), version) {
        UNCLOSED.store(true, std::sync::atomic::Ordering::Relaxed);
        warn("app", "the last run ended without closing (a crash, a kill or Windows shutting down)", &was);
    }
}

static DIR: OnceLock<std::path::PathBuf> = OnceLock::new();
#[cfg(desktop)]
static UNCLOSED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// The run before this one ended without closing (`init` found it): a crash maybe. For theme code only.
#[cfg(all(desktop, not(feature = "lite")))]
pub fn last_run_unclosed() -> bool {
    UNCLOSED.load(std::sync::atomic::Ordering::Relaxed)
}

/// Every clean exit (quit, restart, update) calls it before the process ends.
pub fn closing() {
    if let Some(dir) = DIR.get() {
        log::mark_closed(dir);
    }
}

/// A panic anywhere lands in the log (thread, place, message), then the default hook goes on as before.
fn keep_panics() {
    let previous = std::panic::take_hook();
    std::panic::set_hook(Box::new(move |info| {
        let thread = std::thread::current();
        let name = thread.name().unwrap_or("unnamed");
        let place = info.location().map(|l| format!(" at {}:{}", l.file(), l.line())).unwrap_or_default();
        let payload = info.payload();
        let said = payload.downcast_ref::<&str>().map(|s| (*s).to_string()).or_else(|| payload.downcast_ref::<String>().cloned()).unwrap_or_default();
        error("panic", &format!("thread '{name}' panicked{place}"), &said);
        // The process may end right after: the line is on disk first. The writer can't wait for itself.
        if name != WRITER {
            flush();
        }
        previous(info);
    }));
}

fn write(level: Level, area: &str, message: &str, detail: &str) {
    let line = log::format_line(&log::timestamp(SystemTime::now()), level, area, message, detail);
    // Dev builds (pnpm dev) print it too, the terminal is where the developer looks; so does a log that never started.
    if cfg!(debug_assertions) || QUEUE.get().is_none() {
        let _ = writeln!(std::io::stderr(), "{line}");
    }
    if let Some(queue) = QUEUE.get() {
        let _ = queue.send(Job::Line(line));
    }
}

/// `message` = our own words (no song titles, account names, paths); `detail` = what an error said, shown in a copied
/// report only when the user ticks "Include details".
pub fn info(area: &str, message: &str, detail: &str) {
    write(Level::Info, area, message, detail);
}

/// An update's file is in: its version and size.
pub fn downloaded(version: &str, bytes: u64) {
    info("update", "downloaded", &format!("{version}, {} MB", bytes.div_ceil(1_000_000)));
}

pub fn warn(area: &str, message: &str, detail: &str) {
    write(Level::Warn, area, message, detail);
}

pub fn error(area: &str, message: &str, detail: &str) {
    write(Level::Error, area, message, detail);
}

/// Waits (1.5 s at most) until every queued line is in the file: before a report reads it, before the process ends.
pub fn flush() {
    let Some(queue) = QUEUE.get() else { return };
    let (done, wait) = channel();
    if queue.send(Job::Flush(done)).is_ok() {
        let _ = wait.recv_timeout(Duration::from_millis(1500));
    }
}

/// Settings › General › Storage: the log emptied by its writer, lines queued before it written first. Bytes freed.
pub fn clear() -> u64 {
    let Some(queue) = QUEUE.get() else { return 0 };
    let (done, wait) = channel();
    if queue.send(Job::Clear(done)).is_err() {
        return 0;
    }
    wait.recv_timeout(Duration::from_secs(5)).unwrap_or(0)
}

/// The interface's errors and playback switches (shared/diag.ts). Level: info, warn or error (anything else = info).
#[tauri::command]
pub async fn diag_log(level: String, area: String, message: String, detail: Option<String>) {
    write(Level::from_word(&level).unwrap_or(Level::Info), &area, &message, detail.as_deref().unwrap_or(""));
}

/// Windows 11 build 26300.1000 (24H2), x86_64. The registry's product name still says Windows 10 on 11: the build decides.
fn system() -> String {
    #[cfg(windows)]
    {
        if let Ok(key) = windows_registry::LOCAL_MACHINE.open(r"SOFTWARE\Microsoft\Windows NT\CurrentVersion") {
            let build = key.get_string("CurrentBuildNumber").unwrap_or_default();
            let name = if build.parse::<u32>().unwrap_or(0) >= 22000 { "11" } else { "10" };
            let revision = key.get_u32("UBR").map(|u| format!(".{u}")).unwrap_or_default();
            let release = key.get_string("DisplayVersion").map(|v| format!(" ({v})")).unwrap_or_default();
            return format!("Windows {name} build {build}{revision}{release}, {}", std::env::consts::ARCH);
        }
    }
    format!("{}, {}", std::env::consts::OS, std::env::consts::ARCH)
}

/// The report's labels for the system and the page engine: Windows and WebView2 on Windows, neutral words elsewhere (a phone is no Windows).
fn labels(os: &str) -> (&'static str, &'static str) {
    if os == "windows" { ("Windows", "WebView2") } else { ("System", "WebView") }
}

/// The text Settings › About › Copy diagnostics copies: versions, the settings that matter, who is signed in, the latest
/// warnings and errors, the latest lines. With `details` the errors' own text and the data folder come too; without it
/// no song title, account name or path holding the user's name does.
#[tauri::command]
pub async fn diag_report(state: State<'_, AppState>, details: bool) -> Result<String, String> {
    let (facts, dir) = facts(&state, details);
    tauri::async_runtime::spawn_blocking(move || {
        flush();
        let problems = log::recent(&dir, |e| e.level >= Level::Warn, 20);
        log::report(SystemTime::now(), &facts, &problems, &dir, details, &Who::from_env())
    })
    .await
    .map_err(|e| format!("The report failed: {e}"))
}

/// Settings › About › Save: the whole log to the file the user picked (`diag::write_all`).
#[tauri::command]
pub async fn diag_save(state: State<'_, AppState>, path: String, details: bool) -> Result<(), String> {
    let path = crate::picked::expected_file(&path, &["txt"])?;
    let (facts, dir) = facts(&state, details);
    tauri::async_runtime::spawn_blocking(move || {
        flush();
        let mut file = BufWriter::new(File::create(path)?);
        log::write_all(&mut file, SystemTime::now(), &facts, &dir, details, &Who::from_env())
    })
    .await
    .map_err(|e| e.to_string())
    .and_then(|written| written.map_err(|e| e.to_string()))
    .map_err(|e| format!("The log couldn't be saved: {e}"))
}

/// What the report says before the log: versions, the settings that matter, who is signed in. And where the log is.
fn facts(state: &AppState, details: bool) -> (Vec<(String, String)>, PathBuf) {
    let app = state.app.clone();
    let ui = state.lib().setting("ui").ok().flatten().unwrap_or_default();
    let mut signed_in = Vec::new();
    if crate::ytm::session(&app).is_some() {
        signed_in.push("YouTube Music");
    }
    let dir = crate::profile::root(&app).unwrap_or_default();
    let (system_label, webview_label) = labels(std::env::consts::OS);
    let mut facts = vec![
        ("Version".to_string(), format!("{}{}", app.package_info().version, if cfg!(debug_assertions) { " (dev build)" } else { "" })),
        (system_label.to_string(), system()),
        (webview_label.to_string(), tauri::webview_version().unwrap_or_else(|e| format!("not found ({e})"))),
        ("Signed in".to_string(), if signed_in.is_empty() { "nobody".to_string() } else { signed_in.join(", ") }),
        ("Settings".to_string(), log::settings_line(&ui)),
    ];
    if details {
        facts.push(("Data folder".to_string(), dir.display().to_string()));
    }
    (facts, dir)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_report_names_the_system_and_the_webview_neutrally_off_windows() {
        assert_eq!(labels("windows"), ("Windows", "WebView2"));
        for os in ["android", "macos", "linux", "ios"] {
            assert_eq!(labels(os), ("System", "WebView"), "{os}");
        }
    }

    #[test]
    fn errors_and_panics_land_in_the_file() {
        let dir = std::env::temp_dir().join(format!("legato-diag-test-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&dir);
        init(&dir, "9.9.9");
        error("test", "forced error", "its detail");
        let _ = std::thread::Builder::new().name("boom-thread".into()).spawn(|| panic!("kaboom")).unwrap().join();
        flush();
        let all = log::recent(&dir, |_| true, 50);
        assert!(all.iter().any(|e| e.area == "app" && e.message == "started 9.9.9"), "{all:?}");
        assert!(all.iter().any(|e| e.level == Level::Error && e.area == "test" && e.message == "forced error" && e.detail.as_deref() == Some("its detail")), "{all:?}");
        // Other tests panic on purpose in parallel (the log is the process's): this one's own, by its thread's name.
        let panic = all.iter().find(|e| e.area == "panic" && e.message.contains("boom-thread")).expect("the panic is in the log");
        assert!(panic.message.contains("diag.rs"), "{panic:?}");
        assert_eq!(panic.detail.as_deref(), Some("kaboom"));
        let _ = std::fs::remove_dir_all(&dir);
    }
}
