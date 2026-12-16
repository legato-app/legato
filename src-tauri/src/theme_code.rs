//! A theme's own code, shell side: what this PC's user allowed to run (`theme-code.json` in the app's data folder, every
//! profile's, never synced) and the safe start, Shift held or the last run unclosed, when no theme runs code at all.
//! The review itself is the interface's (`features/settings/themeCode.ts`); the checks are `music_plugins::theme`.

use crate::{CmdResult, err};
use music_plugins::theme::{self, APPROVALS_FILE, Approvals, Review};
use music_plugins::{SafeStart, ThemeScript};
use serde_json::Value;
use std::sync::{Mutex, OnceLock};
use tauri::AppHandle;

static SAFE_START: OnceLock<Option<SafeStart>> = OnceLock::new();
/// One read-change-write of the file at a time.
static WRITING: Mutex<()> = Mutex::new(());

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

fn save(file: &std::path::Path, approvals: &Approvals) -> CmdResult<()> {
    // Whole file at once: a crash mid-write keeps the old one.
    let fresh = file.with_extension("json.new");
    std::fs::write(&fresh, approvals.text()).map_err(err)?;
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
    save(&file, &approvals)
}

/// The user took the permission back: the theme asks again.
#[tauri::command]
pub async fn theme_code_forget(app: AppHandle, theme_id: String) -> CmdResult<()> {
    let _writing = WRITING.lock().unwrap();
    let (file, mut approvals) = approvals(&app)?;
    if approvals.forget(&theme::plugin_id(&theme_id)) { save(&file, &approvals) } else { Ok(()) }
}
