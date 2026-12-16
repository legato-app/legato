//! A theme's own code, shell side: what this PC's user allowed to run (`theme-code.json` in the app's data folder, every
//! profile's, never synced) and the safe start, Shift held or the last run unclosed, when no theme runs code at all.
//! The review itself is the interface's (`features/settings/themeCode.ts`); the checks are `music_plugins::theme`. The
//! current theme's code runs only once allowed here, outside a safe start, beside the plugins (`plugins.rs`); its
//! storage is a file of its own at the root, like the approvals.

use crate::{CmdResult, err};
use music_plugins::theme::{self, APPROVALS_FILE, Approvals, Review};
use music_plugins::{SafeStart, ThemeScript, storage};
use serde_json::Value;
use std::sync::{Mutex, OnceLock};
use tauri::AppHandle;

static SAFE_START: OnceLock<Option<SafeStart>> = OnceLock::new();
/// One read-change-write of the file at a time.
static WRITING: Mutex<()> = Mutex::new(());
/// The same for the codes' storage files.
static STORING: Mutex<()> = Mutex::new(());
/// Each theme code's storage, `<code id>.json` (`theme::plugin_id`: a safe file name).
const STORAGE_DIR: &str = "theme-storage";

/// At launch, once the diagnostics log has said how the last run ended.
pub fn note_start() {
    let safe = SafeStart::of(shift_held(), crate::diag::last_run_unclosed());
    if let Some(reason) = safe {
        crate::diag::info("themes", "safe start: no theme code runs", &format!("{reason:?}"));
    }
    let _ = SAFE_START.set(safe);
}

#[cfg(windows)]
fn shift_held() -> bool {
    use windows::Win32::UI::Input::KeyboardAndMouse::{GetAsyncKeyState, VK_SHIFT};
    // The high bit: down now.
    unsafe { GetAsyncKeyState(i32::from(VK_SHIFT.0)) < 0 }
}

// Dec 2026: no way to read a key before a window on Linux and macOS; the unclosed last run still counts there.
#[cfg(not(windows))]
fn shift_held() -> bool {
    false
}

fn safe_start() -> Option<SafeStart> {
    SAFE_START.get().copied().flatten()
}

fn approvals(app: &AppHandle) -> CmdResult<(std::path::PathBuf, Approvals)> {
    let file = crate::profile::root(app).map_err(err)?.join(APPROVALS_FILE);
    let text = std::fs::read_to_string(&file).ok();
    Ok((file, Approvals::read(text.as_deref())))
}

fn save(file: &std::path::Path, text: &str) -> CmdResult<()> {
    // Whole file at once: a crash mid-write keeps the old one.
    let fresh = file.with_extension("json.new");
    std::fs::write(&fresh, text).map_err(err)?;
    std::fs::rename(&fresh, file).map_err(err)
}

/// Where the theme's code stands on this PC.
#[tauri::command]
pub async fn theme_code_review(app: AppHandle, theme_id: String, script: Value) -> CmdResult<Review> {
    let (_, approvals) = approvals(&app)?;
    Ok(theme::review(&theme_id, &script, &approvals, safe_start()))
}

/// The user allowed this code: this very code, with what it asks, for this theme.
#[tauri::command]
pub async fn theme_code_allow(app: AppHandle, theme_id: String, script: Value) -> CmdResult<()> {
    let read = ThemeScript::parse(&script).map_err(err)?;
    let _writing = WRITING.lock().unwrap();
    let (file, mut approvals) = approvals(&app)?;
    approvals.allow(&theme::plugin_id(&theme_id), read.fingerprint());
    save(&file, &approvals.text())
}

/// The user took the permission back: the theme asks again.
#[tauri::command]
pub async fn theme_code_forget(app: AppHandle, theme_id: String) -> CmdResult<()> {
    let _writing = WRITING.lock().unwrap();
    let (file, mut approvals) = approvals(&app)?;
    let id = theme::plugin_id(&theme_id);
    // Taken back: it stops now, not at the next launch.
    if crate::plugins::theme_code_running(&app).as_deref() == Some(id.as_str()) {
        crate::plugins::stop_theme_code(&app);
    }
    if approvals.forget(&id) { save(&file, &approvals.text()) } else { Ok(()) }
}

/// Runs the current theme's code, in place of any other theme's, when this PC allowed this very code and the launch
/// isn't a safe start. Its id when it runs; none otherwise (the interface asked for a review before).
#[tauri::command]
pub async fn theme_code_start(app: AppHandle, theme_id: String, name: String, script: Value) -> CmdResult<Option<String>> {
    crate::plugins::stop_theme_code(&app);
    let read = ThemeScript::parse(&script).map_err(err)?;
    let (_, approvals) = approvals(&app)?;
    if safe_start().is_some() || !approvals.allows(&theme::plugin_id(&theme_id), &read.fingerprint()) {
        return Ok(None);
    }
    crate::diag::info("themes", "theme code started", "");
    Ok(Some(crate::plugins::start_theme_code(&app, &theme_id, &name, read)))
}

/// No theme's code runs any more (another theme, the setting off).
#[tauri::command]
pub async fn theme_code_stop(app: AppHandle) {
    crate::plugins::stop_theme_code(&app);
}

/// The theme's code running now: its id. None once it stopped (an error, too slow, taken back).
#[tauri::command]
pub async fn theme_code_running(app: AppHandle) -> Option<String> {
    crate::plugins::theme_code_running(&app)
}

/// What the app tells the theme's code (what plays, the page, the window…). Visualizer frames go as a plugin's
/// (`plugin_frame`). Sync, like `plugin_event`: events keep the order the interface sent them in.
#[tauri::command]
pub fn theme_code_event(app: AppHandle, name: String, payload: Value) {
    if name != "visualizer" && music_plugins::perms::THEME_EVENTS.iter().any(|(event, _)| *event == name) {
        crate::plugins::theme_event(&app, &name, payload);
    }
}

/// A `storage.*` call of the theme's code `id`, on its own file.
pub fn storage(app: &AppHandle, id: &str, method: &str, args: &Value) -> Result<Value, String> {
    let folder = crate::profile::root(app).map_err(err)?.join(STORAGE_DIR);
    let file = folder.join(format!("{id}.json"));
    let _storing = STORING.lock().unwrap();
    let kept = std::fs::read_to_string(&file).ok().and_then(|text| serde_json::from_str(&text).ok());
    let answer = storage::answer(storage::store_of(kept), method, args, storage::MAX_THEME)?;
    if let Some(changed) = answer.changed {
        std::fs::create_dir_all(&folder).map_err(err)?;
        save(&file, &Value::Object(changed).to_string())?;
    }
    Ok(answer.value)
}
