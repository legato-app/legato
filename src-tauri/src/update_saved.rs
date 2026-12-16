//! What both updaters (the desktop's `update.rs`, the phone's `mobile/update.rs`) keep in the library's settings: the
//! update being installed, then the last one installed.

use crate::AppState;
use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager};

/// Settings key: the update being installed, then the last one installed.
pub const KEY: &str = "update";

/// One update installed: from which version, to which, when (unix s).
#[derive(Debug, Clone, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "UpdateInstalled")]
pub struct Installed {
    pub from: String,
    pub to: String,
    pub at: i64,
    /// Release notes of `to`, for "What's new" after the restart. Older saves: none.
    #[serde(default)]
    #[ts(optional = nullable)]
    pub notes: Option<String>,
}

/// Now, unix seconds.
pub fn now() -> i64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map_or(0, |d| d.as_secs() as i64)
}

/// The updater's saved state; the default before the library is there or when it can't be read.
pub fn saved<T: DeserializeOwned + Default>(app: &AppHandle) -> T {
    app.try_state::<AppState>().and_then(|s| s.lib().setting_as(KEY)).unwrap_or_default()
}

pub fn save<T: Serialize>(app: &AppHandle, value: &T) {
    if let (Some(state), Ok(v)) = (app.try_state::<AppState>(), serde_json::to_value(value)) {
        let _ = state.lib().set_setting(KEY, &v);
    }
}
