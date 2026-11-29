//! What the profiles of one computer share (plan-v2 "Profiles"): the look and the sound, the local folders, the music
//! servers' accounts. The rest (library, likes, history, sign-ins) is each profile's own.
//!
//! `shared.json`, beside the first library, is laid over a profile's settings as it opens; a shared setting saved goes
//! there and into the profile's library, so each library stays complete: an older version opens the first one as usual.
//! Each value travels with the time it last changed, as in Sync Mode: both ways the newest wins, so neither a stale
//! file nor a profile that was away undoes a later choice (made through Sync Mode, or in an older version).

use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::sync::Arc;

use crate::library::Library;
use crate::model::SecretStore;
use crate::syncmode::{Snapshot, TIMES};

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
    /// When each value last changed, under the library's own names (`ui.<key>`, `folders`). None: time 0.
    #[serde(default)]
    times: Map<String, Value>,
    /// When the first profile last took others' settings (a sync joined): what another profile chose before then is
    /// stale, whatever its time says.
    #[serde(default, rename = "settingsSince", skip_serializing_if = "Option::is_none")]
    settings_since: Option<i64>,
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

    /// The first profile joins others' sync: as its library's (`take_others_settings`), the settings here count as never
    /// changed, so none is laid back over theirs as they arrive.
    pub fn forget_setting_times(&mut self, now: i64) {
        self.times.retain(|name, _| !name.starts_with("ui."));
        self.settings_since = Some(now);
    }

    /// Whether a profile other than the first holds this setting from before that: it takes the file's, and gives
    /// nothing back.
    fn stale(&self, name: &str, mine: i64, first: bool) -> bool {
        !first && name.starts_with("ui.") && self.settings_since.is_some_and(|since| mine < since)
    }

    fn time(&self, name: &str) -> i64 {
        time_in(&self.times, name)
    }

    /// Whether a library's value changed at `mine` replaces this file's: a later one does; at the same time, only the
    /// first profile's.
    fn gives_way(&self, name: &str, mine: i64, first: bool) -> bool {
        mine > self.time(name) || (first && mine == self.time(name))
    }
}

fn time_in(times: &Map<String, Value>, name: &str) -> i64 {
    times.get(name).and_then(Value::as_i64).unwrap_or(0)
}

impl Snapshot {
    /// Takes out the settings the profiles of one computer share: in Sync Mode only the first profile's travel, so
    /// another profile neither sends nor takes them.
    pub fn without_shared_settings(&mut self) {
        self.settings.retain(|key, _| !key.strip_prefix("ui.").is_some_and(|key| SHARED_KEYS.contains(&key)));
    }
}

impl Library {
    /// Lays what is shared over this profile's settings, and saves it here: each value this library lacks, or holds
    /// from an earlier time, with the time it changed. Only the keys this version shares.
    pub fn take_shared(&self, shared: &Shared, first: bool) -> Result<()> {
        let mut times = self.times()?;
        let mut ui = self.setting("ui")?.as_ref().and_then(Value::as_object).cloned().unwrap_or_default();
        let (mut ui_changed, mut times_changed) = (false, false);
        let mut stamp = |times: &mut Map<String, Value>, name: String| {
            let at = shared.time(&name);
            if at > 0 {
                times.insert(name, at.into());
                times_changed = true;
            }
        };
        for key in SHARED_KEYS {
            let Some(value) = shared.ui.get(*key) else { continue };
            let name = format!("ui.{key}");
            let mine = time_in(&times, &name);
            if ui.contains_key(*key) && !shared.stale(&name, mine, first) && shared.time(&name) <= mine {
                continue;
            }
            ui_changed |= ui.insert((*key).into(), value.clone()).as_ref() != Some(value);
            stamp(&mut times, name);
        }
        let folders = match &shared.folders {
            Some(folders) if self.setting(FOLDERS)?.is_none() || shared.time(FOLDERS) > time_in(&times, FOLDERS) => {
                stamp(&mut times, FOLDERS.into());
                Some(folders)
            }
            _ => None,
        };
        if ui_changed {
            self.set_setting("ui", &Value::Object(ui))?;
        }
        if let Some(folders) = folders {
            self.set_setting(FOLDERS, folders)?;
        }
        if times_changed {
            self.set_setting(TIMES, &Value::Object(times))?;
        }
        Ok(())
    }

    /// Puts into `shared` each of this profile's shared settings that is newer than the file's, or that it lacks;
    /// `first`: the first profile, whose values also win at the same time (an older version changes some without one).
    pub fn give_shared(&self, shared: &mut Shared, first: bool) -> Result<()> {
        let times = self.times()?;
        if let Some(Value::Object(ui)) = self.setting("ui")? {
            for key in SHARED_KEYS {
                let Some(value) = ui.get(*key) else { continue };
                let name = format!("ui.{key}");
                let mine = time_in(&times, &name);
                if shared.stale(&name, mine, first) {
                    continue;
                }
                if !shared.ui.contains_key(*key) || shared.gives_way(&name, mine, first) {
                    shared.ui.insert((*key).into(), value.clone());
                    shared.times.insert(name, mine.into());
                }
            }
        }
        if let Some(folders) = self.setting(FOLDERS)? {
            let mine = time_in(&times, FOLDERS);
            if shared.folders.is_none() || shared.gives_way(FOLDERS, mine, first) {
                shared.folders = Some(folders);
                shared.times.insert(FOLDERS.into(), mine.into());
            }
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

    /// A library whose settings were saved at `at`.
    fn saved(ui: Value, at: i64) -> Library {
        let library = Library::in_memory().unwrap();
        library.save_ui_settings(&ui, at).unwrap();
        library
    }

    /// The file as a profile's library gives it, read back.
    fn file_of(library: &Library) -> Shared {
        let mut shared = Shared::default();
        library.give_shared(&mut shared, true).unwrap();
        Shared::read(&shared.to_json().unwrap()).unwrap()
    }

    fn ui(library: &Library) -> Value {
        library.setting("ui").unwrap().unwrap()
    }

    #[test]
    fn what_one_profile_shares_reaches_another_and_nothing_else() {
        let first = saved(json!({ "theme": "dark", "fade": 4, "language": "fr", "pinnedPlaylists": [3], "defaultsVersion": 12 }), 500);
        first.save_shared_setting(FOLDERS, &json!(["/music"]), 500).unwrap();
        let shared = file_of(&first);

        let other = saved(json!({ "theme": "light", "language": "de", "welcomed": true }), 100);
        other.take_shared(&shared, false).unwrap();
        assert_eq!(ui(&other), json!({ "theme": "dark", "fade": 4, "language": "de", "welcomed": true, "defaultsVersion": 12 }));
        assert_eq!(other.setting(FOLDERS).unwrap().unwrap(), json!(["/music"]));
        // Stamped with the time of the choice, not of its arrival: an older one elsewhere loses, a later one wins.
        assert_eq!(other.times().unwrap()["ui.theme"], json!(500));
        // A new profile, nothing saved yet: the shared settings alone, the interface's defaults for the rest.
        let new = Library::in_memory().unwrap();
        new.take_shared(&shared, false).unwrap();
        assert_eq!(ui(&new), json!({ "theme": "dark", "fade": 4, "defaultsVersion": 12 }));
    }

    #[test]
    fn the_newest_value_wins_both_ways() {
        let first = saved(json!({ "theme": "dark", "fade": 4 }), 100);
        first.save_shared_setting(FOLDERS, &json!(["/old"]), 100).unwrap();
        let mut shared = file_of(&first);
        // Later on the first profile (a sync merge, or an older version that only edits its library): a new theme.
        first.save_ui_settings(&json!({ "theme": "sepia", "fade": 4 }), 200).unwrap();
        // The file, behind, doesn't undo it; it catches up.
        first.take_shared(&shared, true).unwrap();
        assert_eq!(ui(&first)["theme"], json!("sepia"));
        first.give_shared(&mut shared, true).unwrap();
        assert_eq!((&shared.ui["theme"], shared.time("ui.theme")), (&json!("sepia"), 200));

        // A profile that was away holds older values: it takes the file's, and gives nothing older back.
        let away = saved(json!({ "theme": "light", "fade": 9 }), 150);
        away.give_shared(&mut shared, false).unwrap();
        assert_eq!((&shared.ui["theme"], &shared.ui["fade"]), (&json!("sepia"), &json!(9)));
        away.take_shared(&shared, false).unwrap();
        assert_eq!(ui(&away), json!({ "theme": "sepia", "fade": 9 }));
        first.take_shared(&shared, true).unwrap();
        assert_eq!(ui(&first), json!({ "theme": "sepia", "fade": 9 }));
        // An older version changes the folders without a time: the first profile's stand at the same time.
        first.set_setting(FOLDERS, &json!(["/new"])).unwrap();
        first.take_shared(&shared, true).unwrap();
        first.give_shared(&mut shared, true).unwrap();
        assert_eq!((shared.folders.clone(), first.setting(FOLDERS).unwrap().unwrap()), (Some(json!(["/new"])), json!(["/new"])));
    }

    #[test]
    fn a_file_without_times_is_the_oldest() {
        // As the first version of `shared.json` wrote it.
        let old = Shared::read(&json!({ "ui": { "theme": "dark", "fade": 4 }, "folders": ["/old"] }).to_string()).unwrap();
        let first = saved(json!({ "theme": "light" }), 100);
        first.set_setting(FOLDERS, &json!(["/mine"])).unwrap();
        first.take_shared(&old, true).unwrap();
        // What it holds stays; what it lacks comes in, with no time to claim.
        assert_eq!(ui(&first), json!({ "theme": "light", "fade": 4 }));
        assert_eq!(first.setting(FOLDERS).unwrap().unwrap(), json!(["/mine"]));
        assert!(first.times().unwrap().get("ui.fade").is_none());
        let mut shared = old.clone();
        first.give_shared(&mut shared, true).unwrap();
        assert_eq!((&shared.ui["theme"], shared.folders.clone()), (&json!("light"), Some(json!(["/mine"]))));
        // Another profile's untimed values never replace the file's.
        let other = library(json!({ "theme": "sepia" }));
        other.give_shared(&mut shared, false).unwrap();
        assert_eq!(shared.ui["theme"], json!("light"));
    }

    #[test]
    fn joining_a_sync_lets_the_others_settings_stand() {
        let first = saved(json!({ "theme": "dark" }), 500);
        let mut shared = file_of(&first);
        // Joining: this library's settings count as never changed, and so must the file's.
        first.take_others_settings().unwrap();
        shared.forget_setting_times(1_000);
        // Theirs arrive, chosen before ours were.
        first.set_setting("ui", &json!({ "theme": "light" })).unwrap();
        first.set_setting(TIMES, &json!({ "ui.theme": 100 })).unwrap();
        first.take_shared(&shared, true).unwrap();
        assert_eq!(ui(&first), json!({ "theme": "light" }));
        first.give_shared(&mut shared, true).unwrap();
        assert_eq!((&shared.ui["theme"], shared.time("ui.theme")), (&json!("light"), 100));
    }

    #[test]
    fn another_profile_never_brings_back_what_a_joined_sync_replaced() {
        let first = saved(json!({ "theme": "dark", "fade": 4 }), 500);
        let mut shared = file_of(&first);
        let other = Library::in_memory().unwrap();
        other.take_shared(&shared, false).unwrap();
        // The first profile joins a sync; the others' choices, made earlier, arrive and go to the file.
        first.take_others_settings().unwrap();
        shared.forget_setting_times(1_000);
        first.set_setting("ui", &json!({ "theme": "light", "fade": 4 })).unwrap();
        first.set_setting(TIMES, &json!({ "ui.theme": 100 })).unwrap();
        first.give_shared(&mut shared, true).unwrap();
        // The other profile takes them over its own, older than the join whatever their times say.
        other.take_shared(&shared, false).unwrap();
        assert_eq!(ui(&other)["theme"], json!("light"));
        // What it changes from then on goes round; nothing it held before does.
        other.save_ui_settings(&json!({ "theme": "light", "fade": 9 }), 1_100).unwrap();
        other.give_shared(&mut shared, false).unwrap();
        first.take_shared(&shared, true).unwrap();
        assert_eq!(ui(&first), json!({ "theme": "light", "fade": 9 }));
        // Had it not opened first, saving would still give nothing from before the join.
        let late = saved(json!({ "theme": "dark" }), 500);
        late.give_shared(&mut shared, false).unwrap();
        assert_eq!(shared.ui["theme"], json!("light"));
        assert!(shared.to_json().unwrap().contains("\"settingsSince\": 1000"));
    }

    #[test]
    fn nothing_shared_changes_nothing() {
        let library = library(json!({ "theme": "light" }));
        library.take_shared(&Shared::default(), true).unwrap();
        assert_eq!((ui(&library), library.setting(FOLDERS).unwrap()), (json!({ "theme": "light" }), None));
        let empty = Library::in_memory().unwrap();
        empty.take_shared(&Shared::default(), true).unwrap();
        assert_eq!(empty.setting("ui").unwrap(), None);
    }

    #[test]
    fn a_newer_files_keys_stay_in_it_and_out_of_the_library() {
        let newer = json!({ "ui": { "theme": "dark", "aNewerKey": 1, "language": "ja" }, "times": { "ui.theme": 50, "ui.aNewerKey": 60 }, "eq": { "default": "Rock" } });
        let mut shared = Shared::read(&newer.to_string()).unwrap();
        let library = library(json!({ "theme": "light", "language": "de" }));
        library.take_shared(&shared, true).unwrap();
        assert_eq!(ui(&library), json!({ "theme": "dark", "language": "de" }));
        library.give_shared(&mut shared, true).unwrap();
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
