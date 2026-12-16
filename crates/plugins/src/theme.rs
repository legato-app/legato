//! A theme's own code: its `script` block, read and checked here, then run like a plugin of its own kind
//! (`runtime::Running::start_theme`) with a table of methods of its own (`perms::THEME_METHODS`): it changes how the app
//! looks and hears about what plays. Never the network, the library, the history, files or secrets, whatever it asks.
//! The interface keeps the same block as it came (`ui/src/shared/theme/theme.ts`, `keptScript`).

use crate::manifest::{Manifest, id_ok};
use crate::perms::Permission;
use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::collections::BTreeMap;

/// The theme code API this app offers. A script asks for one; a newer one's code doesn't run (the theme's colours, CSS
/// and layout still apply).
pub const THEME_API: u32 = 1;
/// The limits of `theme.ts`, counted as it counts them (UTF-8 bytes): the code, and the whole block as JSON.
const MAX_CODE: usize = 65_536;
const MAX_SCRIPT: usize = 73_728;
const MAX_PERMISSIONS: usize = 8;
/// How a theme's code is told apart by id. No plugin's manifest may take one (`Manifest::parse`): it would share the
/// theme's storage and what the user approved for it.
pub const ID_PREFIX: &str = "theme.";

/// A theme's code that may be run, once the user approves what it asks for.
#[derive(Debug, Clone, PartialEq)]
pub struct ThemeScript {
    pub api: u32,
    pub code: String,
    /// What it asks for, each once: only what a theme may ask.
    pub permissions: Vec<Permission>,
}

impl ThemeScript {
    /// The theme's `script` block, checked: refused whole when anything in it isn't right. Keys this version doesn't
    /// know are passed over.
    pub fn parse(script: &Value) -> Result<Self> {
        let block = script.as_object().context("theme script: not an object")?;
        ensure!(script.to_string().len() <= MAX_SCRIPT, "theme script: over 72 KB");
        let api = block.get("api").and_then(Value::as_u64).filter(|api| *api >= 1).context("theme script: api must be 1 or more")?;
        if api > u64::from(THEME_API) {
            bail!("This theme's code needs a newer version of Legato (theme API {api}, this app has {THEME_API})");
        }
        let code = block.get("code").and_then(Value::as_str).context("theme script: no code")?;
        ensure!(code.len() <= MAX_CODE, "theme script: the code is over 64 KB");
        let asked: &[Value] = match block.get("permissions") {
            None => &[],
            Some(list) => list.as_array().context("theme script: permissions must be a list")?,
        };
        ensure!(asked.len() <= MAX_PERMISSIONS, "theme script: too many permissions");
        let mut permissions = Vec::new();
        for name in asked {
            let name = name.as_str().context("theme script: a permission is a text")?;
            let permission = Permission::parse(name)?;
            ensure!(permission.for_themes(), "A theme can't ask for {name}");
            if !permissions.contains(&permission) {
                permissions.push(permission);
            }
        }
        Ok(Self { api: api as u32, code: code.to_string(), permissions })
    }

    /// What the user approves, and nothing else: the API, the permissions sorted, the code. The JSON's own text (key
    /// order, spaces, keys this version passes over) changes nothing, so a sync or a round trip keeps the approval.
    pub fn fingerprint(&self) -> String {
        let mut permissions: Vec<String> = self.permissions.iter().map(Permission::as_string).collect();
        permissions.sort();
        let mut hash = Sha256::new();
        hash.update(format!("{}\n{}\n", self.api, permissions.join(" ")));
        hash.update(self.code.as_bytes());
        hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect()
    }

    /// What the runtime knows it as, in a plugin's place: its id, the theme's name, what it asks for.
    pub fn manifest(&self, theme_id: &str, name: &str) -> Manifest {
        Manifest {
            id: plugin_id(theme_id),
            name: name.chars().take(60).collect(),
            version: "1".into(),
            author: String::new(),
            description: String::new(),
            api: self.api,
            main: "main.js".into(),
            permissions: self.permissions.iter().map(Permission::as_string).collect(),
            tags: Vec::new(),
            homepage: None,
            repository: None,
            icon: None,
        }
    }
}

/// The id a theme's code goes by, safe as a folder's name like a plugin's: `theme.<theme id>`, or `theme.h.` and a hash
/// of an id that couldn't be one as it is (capitals, `_`, too long). Two themes never share one: no theme id has a dot.
pub fn plugin_id(theme_id: &str) -> String {
    let plain = format!("{ID_PREFIX}{theme_id}");
    if !theme_id.contains('.') && id_ok(&plain) {
        return plain;
    }
    let hash: String = Sha256::digest(theme_id.as_bytes()).iter().take(16).map(|byte| format!("{byte:02x}")).collect();
    format!("{ID_PREFIX}h.{hash}")
}

/// The file of what this PC's user allowed to run, in the app's data folder, beside the profiles: every profile shares
/// it, and it never syncs or travels in a backup (a theme arriving from another PC is reviewed here again).
pub const APPROVALS_FILE: &str = "theme-code.json";

/// The theme code this PC's user allowed: per code id (`plugin_id`), the fingerprint they approved. A theme whose code
/// changed since asks again.
#[derive(Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct Approvals(BTreeMap<String, String>);

impl Approvals {
    /// The file's text; none, or one that can't be read, allows nothing (the user is asked again).
    pub fn read(text: Option<&str>) -> Self {
        text.and_then(|text| serde_json::from_str(text).ok()).unwrap_or_default()
    }

    pub fn text(&self) -> String {
        serde_json::to_string_pretty(self).expect("a map of texts")
    }

    pub fn allows(&self, id: &str, fingerprint: &str) -> bool {
        self.0.get(id).is_some_and(|approved| approved == fingerprint)
    }

    pub fn allow(&mut self, id: &str, fingerprint: String) {
        self.0.insert(id.to_string(), fingerprint);
    }

    /// True when there was something to forget.
    pub fn forget(&mut self, id: &str) -> bool {
        self.0.remove(id).is_some()
    }
}

/// Why no theme runs code for this whole launch.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum SafeStart {
    /// Shift was held as the app started.
    ShiftHeld,
    /// The last run ended without closing: a crash maybe, so nothing that could have caused it runs.
    LastRunUnclosed,
}

impl SafeStart {
    pub fn of(shift_held: bool, last_run_unclosed: bool) -> Option<Self> {
        if shift_held {
            Some(Self::ShiftHeld)
        } else if last_run_unclosed {
            Some(Self::LastRunUnclosed)
        } else {
            None
        }
    }
}

/// Where a theme's code stands on this PC.
#[derive(Debug, Clone, Copy, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ThemeCodeStatus")]
pub enum CodeStatus {
    /// The user allowed this very code: it may run.
    Allowed,
    /// Not reviewed here yet, or changed since: the user is asked.
    Pending,
    /// It needs a newer Legato: it never runs here, nothing to ask.
    Newer,
    /// Something in it isn't right (a permission no theme may have): it never runs.
    Refused,
}

/// A theme's code as the review shows it.
#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "ThemeCodeReview")]
pub struct Review {
    pub status: CodeStatus,
    /// What it asks for, as the plugins' permissions are written.
    pub permissions: Vec<String>,
    /// Why it is refused or needs a newer Legato.
    pub problem: Option<String>,
    /// Allowed or not, none runs during this launch.
    pub safe_start: Option<SafeStart>,
}

/// Where the code of the theme `theme_id` stands against what this PC allowed.
pub fn review(theme_id: &str, script: &Value, approvals: &Approvals, safe_start: Option<SafeStart>) -> Review {
    match ThemeScript::parse(script) {
        Ok(read) => Review {
            status: if approvals.allows(&plugin_id(theme_id), &read.fingerprint()) { CodeStatus::Allowed } else { CodeStatus::Pending },
            permissions: read.permissions.iter().map(Permission::as_string).collect(),
            problem: None,
            safe_start,
        },
        Err(problem) => {
            let newer = script.get("api").and_then(Value::as_u64).is_some_and(|api| api > u64::from(THEME_API));
            Review { status: if newer { CodeStatus::Newer } else { CodeStatus::Refused }, permissions: Vec::new(), problem: Some(format!("{problem:#}")), safe_start }
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn script(changes: Value) -> Value {
        let mut block = json!({ "api": 1, "code": "theme.vars({ '--glow': '1' })" });
        for (key, value) in changes.as_object().unwrap() {
            block[key] = value.clone();
        }
        block
    }

    #[test]
    fn reads_a_script_and_passes_over_what_it_doesnt_know() {
        let read = ThemeScript::parse(&script(json!({ "permissions": ["player:read", "lyrics:read", "player:read"], "later": [1] }))).unwrap();
        assert_eq!((read.api, read.permissions), (1, vec![Permission::PlayerRead, Permission::LyricsRead]));
        assert!(ThemeScript::parse(&script(json!({}))).unwrap().permissions.is_empty());
    }

    #[test]
    fn a_theme_asks_only_for_what_a_theme_may() {
        for allowed in ["player:read", "player:queue", "player:control", "visualizer", "lyrics:read"] {
            assert!(ThemeScript::parse(&script(json!({ "permissions": [allowed] }))).is_ok(), "{allowed}");
        }
        for refused in ["network:api.example.com", "network:*", "library:read", "library:write", "history:read", "discord:presence", "editor", "ui", "ui:style", "files"] {
            assert!(ThemeScript::parse(&script(json!({ "permissions": [refused] }))).is_err(), "{refused}");
        }
    }

    #[test]
    fn refuses_a_block_that_isnt_right() {
        for bad in [json!("run()"), json!([]), json!({ "code": "x" }), json!({ "api": 0, "code": "x" }), json!({ "api": 1.5, "code": "x" }), json!({ "api": 1 }), script(json!({ "permissions": "player:read" })), script(json!({ "permissions": [1] }))] {
            assert!(ThemeScript::parse(&bad).is_err(), "{bad}");
        }
        let newer = ThemeScript::parse(&script(json!({ "api": 2 }))).unwrap_err().to_string();
        assert!(newer.contains("newer version of Legato"), "{newer}");
    }

    #[test]
    fn keeps_the_interfaces_limits_counted_its_way() {
        // Two bytes each in UTF-8.
        assert!(ThemeScript::parse(&script(json!({ "code": "é".repeat(MAX_CODE / 2) }))).is_ok());
        assert!(ThemeScript::parse(&script(json!({ "code": "é".repeat(MAX_CODE / 2 + 1) }))).is_err());
        assert!(ThemeScript::parse(&script(json!({ "code": "x".repeat(MAX_CODE + 1) }))).is_err());
        assert!(ThemeScript::parse(&script(json!({ "notes": "x".repeat(MAX_SCRIPT) }))).is_err());
        // The same numbers as the interface's.
        let theme = include_str!("../../../ui/src/shared/theme/theme.ts");
        assert!(theme.contains("MAX_THEME_SCRIPT_CODE = 65_536") && theme.contains("MAX_THEME_SCRIPT = 73_728"));
    }

    #[test]
    fn a_themes_id_is_a_safe_folder_name_of_its_own() {
        assert_eq!(plugin_id("custom-lq2x9k3a"), "theme.custom-lq2x9k3a");
        let hashed = ["custom-Night", "custom-night_2", &format!("custom-{}", "a".repeat(60)), "a.b"].map(plugin_id);
        for id in &hashed {
            assert!(id.starts_with("theme.h.") && id_ok(id), "{id}");
        }
        assert_ne!(plugin_id("custom-Night"), plugin_id("custom-night"));
        assert_ne!(hashed[0], hashed[1]);
    }

    #[test]
    fn the_manifest_asks_for_what_the_script_does() {
        let read = ThemeScript::parse(&script(json!({ "permissions": ["visualizer"] }))).unwrap();
        let manifest = read.manifest("custom-night", "Night");
        assert_eq!((manifest.id.as_str(), manifest.permissions()), ("theme.custom-night", vec![Permission::Visualizer]));
    }

    #[test]
    fn the_fingerprint_is_what_the_user_approves() {
        let base = ThemeScript::parse(&script(json!({ "permissions": ["player:read", "lyrics:read"] }))).unwrap().fingerprint();
        // The same code, its permissions in another order, an unknown key: the same.
        let same = ThemeScript::parse(&script(json!({ "permissions": ["lyrics:read", "player:read"], "notes": "hi" }))).unwrap();
        assert_eq!(same.fingerprint(), base);
        assert_eq!(base.len(), 64);
        for changed in [json!({ "permissions": ["player:read"] }), json!({ "permissions": ["player:read", "lyrics:read"], "code": "theme.vars({})" })] {
            assert_ne!(ThemeScript::parse(&script(changed)).unwrap().fingerprint(), base);
        }
    }

    #[test]
    fn approvals_are_kept_per_code_and_read_back() {
        let mut approvals = Approvals::read(None);
        assert!(!approvals.allows("theme.custom-a", "f1"));
        approvals.allow("theme.custom-a", "f1".into());
        let read = Approvals::read(Some(&approvals.text()));
        assert!(read.allows("theme.custom-a", "f1") && !read.allows("theme.custom-a", "f2") && !read.allows("theme.custom-b", "f1"));
        assert_eq!(read, approvals);
        // A damaged file allows nothing.
        for damaged in ["", "{", "[1]", "{\"theme.custom-a\": 3}"] {
            assert_eq!(Approvals::read(Some(damaged)), Approvals::default(), "{damaged}");
        }
        assert!(approvals.forget("theme.custom-a") && !approvals.forget("theme.custom-a"));
    }

    #[test]
    fn a_review_says_where_the_code_stands() {
        let block = script(json!({ "permissions": ["player:read"] }));
        let mut approvals = Approvals::default();
        let pending = review("custom-a", &block, &approvals, None);
        assert_eq!((pending.status, pending.permissions.as_slice(), pending.problem), (CodeStatus::Pending, ["player:read".to_string()].as_slice(), None));
        approvals.allow("theme.custom-a", ThemeScript::parse(&block).unwrap().fingerprint());
        assert_eq!(review("custom-a", &block, &approvals, None).status, CodeStatus::Allowed);
        // Another theme with the same code, or this one's code changed: asked again.
        assert_eq!(review("custom-b", &block, &approvals, None).status, CodeStatus::Pending);
        assert_eq!(review("custom-a", &script(json!({ "code": "x" })), &approvals, None).status, CodeStatus::Pending);
        assert_eq!(review("custom-a", &block, &approvals, Some(SafeStart::ShiftHeld)).safe_start, Some(SafeStart::ShiftHeld));
        let newer = review("custom-a", &script(json!({ "api": 2 })), &approvals, None);
        assert!(newer.status == CodeStatus::Newer && newer.problem.unwrap().contains("newer version"));
        assert_eq!(review("custom-a", &script(json!({ "permissions": ["network:*"] })), &approvals, None).status, CodeStatus::Refused);
    }

    #[test]
    fn a_safe_start_says_why() {
        assert_eq!(SafeStart::of(false, false), None);
        assert_eq!(SafeStart::of(true, true), Some(SafeStart::ShiftHeld));
        assert_eq!(SafeStart::of(false, true), Some(SafeStart::LastRunUnclosed));
    }
}
