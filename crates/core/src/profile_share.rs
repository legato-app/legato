//! What the profiles of one computer share (plan-v2 "Profiles"): the look and the sound, the local folders, the music
//! servers' accounts. The rest (library, likes, history, sign-ins) is each profile's own.
//!
//! `shared.json`, beside the first library, is laid over a profile's settings as it opens; a shared setting saved goes
//! there and into the profile's library, so each library stays complete: an older version opens the first one as usual.

use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::sync::Arc;

use crate::library::Library;
use crate::model::SecretStore;
use crate::syncmode::Snapshot;

/// The file's name, in the app's data folder.
pub const FILE: &str = "shared.json";

/// The interface settings every profile shares (`ui/src/shared/theme/theme.ts`, `Settings`): how the app looks and how
/// it sounds. `defaultsVersion` goes with them: without it a new profile would apply old defaults' moves over them.
pub const SHARED_KEYS: &[&str] = &[
    "defaultsVersion",
    // The look.
    "theme", "accent", "customThemes", "themeLayouts", "font", "textSize", "zoom", "density", "menuLayout", "motion",
    "glow", "tint", "appTint", "covers", "listCovers", "releaseCovers", "readout", "volume", "progressStyle",
    "immersive", "backdropBlur", "backdropDim", "backdropMotion", "backdropFlow", "coverClock", "coverPulse",
    "visualizer", "visualizerStyle", "visualizerWeighting", "visualizerColor", "visualizerGradient", "visualizerBands",
    "visualizerFloor", "visualizerFace", "visualizerColormap", "visualizerPlugin", "visualizerPreset",
    "visualizerPresetColors", "visualizerPresets", "visualizerBackdrop", "visualizerMini",
    // The sound and how songs play.
    "fade", "crossfade", "sweetFades", "gaplessAlbums", "skipSilence", "skipLong", "earlyEnds", "skipNonMusic",
    "levelling", "adaptiveSound", "adaptiveLevel", "liveYoutube", "eqPerDevice", "volumePerDevice", "volumePerSource",
    "pauseOnUnplug", "pauseOnCall", "keepScreenOn", "smartShuffle", "similarVariety", "djFresh", "djRated", "djGap",
    "youtubeControls", "youtubeChapters", "stage", "tempoScan",
];

/// The keychain entries every profile shares: the music servers' accounts (`src-tauri/src/servers.rs`).
const SHARED_SECRETS: &[&str] = &["servers"];

/// The library's row of local folders.
const FOLDERS: &str = "folders";

/// What `shared.json` holds. Keys this version doesn't share are kept as they came.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
pub struct Shared {
    #[serde(default)]
    ui: Map<String, Value>,
    /// The local folders, once some profile has said them.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    folders: Option<Value>,
    #[serde(flatten)]
    extra: Map<String, Value>,
}

impl Shared {
    /// The file's text. None for one that can't be read whole: it is then neither used nor written over.
    pub fn read(text: &str) -> Option<Self> {
        serde_json::from_str(text).ok()
    }

    pub fn to_json(&self) -> Result<String> {
        Ok(serde_json::to_string_pretty(self)?)
    }
}

impl Snapshot {
    /// Takes out the settings the profiles of one computer share: in Sync Mode only the first profile's travel, so
    /// another profile neither sends nor takes them.
    pub fn without_shared_settings(&mut self) {
        self.settings.retain(|key, _| !key.strip_prefix("ui.").is_some_and(|key| SHARED_KEYS.contains(&key)));
    }
}

impl Library {
    /// Lays what is shared over this profile's settings, and saves it here: only the keys this version shares, each
    /// stamped as a change (Sync Mode).
    pub fn take_shared(&self, shared: &Shared, now: i64) -> Result<()> {
        let held = self.setting("ui")?;
        let mut ui = held.as_ref().and_then(Value::as_object).cloned().unwrap_or_default();
        for key in SHARED_KEYS {
            if let Some(value) = shared.ui.get(*key) {
                ui.insert((*key).into(), value.clone());
            }
        }
        let ui = Value::Object(ui);
        if !shared.ui.is_empty() && held.as_ref() != Some(&ui) {
            self.save_ui_settings(&ui, now)?;
        }
        if let Some(folders) = &shared.folders
            && self.setting(FOLDERS)?.as_ref() != Some(folders)
        {
            self.set_setting(FOLDERS, folders)?;
        }
        Ok(())
    }

    /// Puts this profile's shared settings into `shared`. What it never set stays as `shared` had it.
    pub fn give_shared(&self, shared: &mut Shared) -> Result<()> {
        if let Some(Value::Object(ui)) = self.setting("ui")? {
            for key in SHARED_KEYS {
                if let Some(value) = ui.get(*key) {
                    shared.ui.insert((*key).into(), value.clone());
                }
            }
        }
        if let Some(folders) = self.setting(FOLDERS)? {
            shared.folders = Some(folders);
        }
        Ok(())
    }
}

/// A profile's secrets, the shared ones excepted: those are read and written with the first profile's, so every profile
/// reaches the same servers.
pub struct SharedSecrets {
    pub own: Arc<dyn SecretStore>,
    pub first: Arc<dyn SecretStore>,
}

impl SharedSecrets {
    fn store(&self, key: &str) -> &Arc<dyn SecretStore> {
        if SHARED_SECRETS.contains(&key) { &self.first } else { &self.own }
    }
}

impl SecretStore for SharedSecrets {
    fn get(&self, key: &str) -> Option<Value> {
        self.store(key).get(key)
    }

    fn set(&self, key: &str, value: Option<Value>) -> Result<()> {
        self.store(key).set(key, value)
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::MemoryStore;
    use serde_json::json;

    fn library(ui: Value) -> Library {
        let library = Library::in_memory().unwrap();
        library.set_setting("ui", &ui).unwrap();
        library
    }

    #[test]
    fn what_one_profile_shares_reaches_another_and_nothing_else() {
        let first = library(json!({ "theme": "dark", "fade": 4, "language": "fr", "pinnedPlaylists": [3], "defaultsVersion": 12 }));
        first.set_setting(FOLDERS, &json!(["/music"])).unwrap();
        let mut shared = Shared::default();
        first.give_shared(&mut shared).unwrap();
        let shared = Shared::read(&shared.to_json().unwrap()).unwrap();

        let other = library(json!({ "theme": "light", "language": "de", "welcomed": true }));
        other.take_shared(&shared, 1_000).unwrap();
        assert_eq!(other.setting("ui").unwrap().unwrap(), json!({ "theme": "dark", "fade": 4, "language": "de", "welcomed": true, "defaultsVersion": 12 }));
        assert_eq!(other.setting(FOLDERS).unwrap().unwrap(), json!(["/music"]));
        // A new profile, nothing saved yet: the shared settings alone, the interface's defaults for the rest.
        let new = Library::in_memory().unwrap();
        new.take_shared(&shared, 1_000).unwrap();
        assert_eq!(new.setting("ui").unwrap().unwrap(), json!({ "theme": "dark", "fade": 4, "defaultsVersion": 12 }));
    }

    #[test]
    fn nothing_shared_changes_nothing() {
        let library = library(json!({ "theme": "light" }));
        library.take_shared(&Shared::default(), 1_000).unwrap();
        assert_eq!((library.setting("ui").unwrap().unwrap(), library.setting(FOLDERS).unwrap()), (json!({ "theme": "light" }), None));
        let empty = Library::in_memory().unwrap();
        empty.take_shared(&Shared::default(), 1_000).unwrap();
        assert_eq!(empty.setting("ui").unwrap(), None);
    }

    #[test]
    fn a_newer_files_keys_stay_in_it_and_out_of_the_library() {
        let newer = json!({ "ui": { "theme": "dark", "aNewerKey": 1, "language": "ja" }, "eq": { "default": "Rock" } });
        let mut shared = Shared::read(&newer.to_string()).unwrap();
        let library = library(json!({ "theme": "light", "language": "de" }));
        library.take_shared(&shared, 1_000).unwrap();
        assert_eq!(library.setting("ui").unwrap().unwrap(), json!({ "theme": "dark", "language": "de" }));
        library.give_shared(&mut shared).unwrap();
        assert_eq!(serde_json::from_str::<Value>(&shared.to_json().unwrap()).unwrap(), newer);
        assert_eq!(Shared::read("{ torn"), None);
    }

    /// The names are the interface's: one it doesn't have would share nothing.
    #[test]
    fn every_shared_key_is_an_interface_setting() {
        let theme = include_str!("../../../ui/src/shared/theme/theme.ts");
        let start = theme.find("export interface Settings ").unwrap();
        let settings = &theme[start..start + theme[start..].find("\n}").unwrap()];
        for key in SHARED_KEYS {
            assert!(settings.contains(&format!("\n  {key}:")) || settings.contains(&format!("\n  {key}?:")), "{key}");
        }
    }

    #[test]
    fn the_servers_accounts_are_the_first_profiles() {
        let (own, first) = (Arc::new(MemoryStore::default()), Arc::new(MemoryStore::default()));
        let secrets = SharedSecrets { own: own.clone(), first: first.clone() };
        secrets.set("servers", Some(json!(["one"]))).unwrap();
        secrets.set("lastfm", Some(json!("mine"))).unwrap();
        assert_eq!((first.get("servers"), own.get("servers")), (Some(json!(["one"])), None));
        assert_eq!((own.get("lastfm"), first.get("lastfm")), (Some(json!("mine")), None));
        assert_eq!((secrets.get("servers"), secrets.get("lastfm")), (Some(json!(["one"])), Some(json!("mine"))));
        secrets.set("servers", None).unwrap();
        assert_eq!(first.get("servers"), None);
    }
}
