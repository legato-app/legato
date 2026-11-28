//! A theme's own code: its `script` block, read and checked here, then run like a plugin of its own kind
//! (`runtime::Running::start_theme`) with a table of methods of its own (`perms::THEME_METHODS`): it changes how the app
//! looks and hears about what plays. Never the network, the library, the history, files or secrets, whatever it asks.
//! The interface keeps the same block as it came (`ui/src/shared/theme/theme.ts`, `keptScript`).

use crate::manifest::{Manifest, id_ok};
use crate::perms::Permission;
use anyhow::{Context, Result, bail, ensure};
use serde_json::Value;
use sha2::{Digest, Sha256};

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
}
