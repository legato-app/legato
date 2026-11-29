//! How a playlist's cover is arranged from several songs (split, stack, strips, aura): a library settings row of its
//! own, `{ "<playlist key>": "<layout>" }`, synced like `ytm_accounts`. Its own row so that an older version, which
//! knows none of these, never rewrites them: there the playlist's cover mode stays `grid`. A value from a newer version
//! is kept as it is.

use anyhow::{Result, ensure};
use serde_json::{Map, Value};

/// The library settings row.
pub const ROW: &str = "cover_layouts";
const MAX_PLAYLISTS: usize = 500;
const MAX_KEY: usize = 200;
const MAX_LAYOUT: usize = 20;

/// The row with `key`'s layout set (None: taken off), every other entry as it was.
pub fn set_layout(row: Option<&Value>, key: &str, layout: Option<&str>) -> Result<Value> {
    ensure!(!key.is_empty() && key.len() <= MAX_KEY, "Not a playlist");
    let mut layouts: Map<String, Value> = row.and_then(Value::as_object).cloned().unwrap_or_default();
    match layout {
        None => drop(layouts.remove(key)),
        Some(layout) => {
            ensure!((1..=MAX_LAYOUT).contains(&layout.len()) && layout.bytes().all(|byte| byte.is_ascii_lowercase()), "Not a cover layout");
            ensure!(layouts.contains_key(key) || layouts.len() < MAX_PLAYLISTS, "Too many playlists with a cover layout");
            layouts.insert(key.into(), layout.into());
        }
    }
    Ok(Value::Object(layouts))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn one_playlist_changes_and_the_others_stay_a_newer_value_too() {
        let row = json!({ "youtube:a": "vinyl", "custom:2": "split" });
        let set = set_layout(Some(&row), "youtube:b", Some("stack")).unwrap();
        assert_eq!(set, json!({ "youtube:a": "vinyl", "custom:2": "split", "youtube:b": "stack" }));
        assert_eq!(set_layout(Some(&set), "custom:2", None).unwrap(), json!({ "youtube:a": "vinyl", "youtube:b": "stack" }));
        assert_eq!(set_layout(None, "custom:1", Some("aura")).unwrap(), json!({ "custom:1": "aura" }));
        assert_eq!(set_layout(Some(&json!("torn")), "custom:1", None).unwrap(), json!({}));
    }

    #[test]
    fn keeps_its_limits() {
        for (key, layout) in [("", "split"), (&"k".repeat(MAX_KEY + 1), "split"), ("custom:1", ""), ("custom:1", "Split"), ("custom:1", "two words"), ("custom:1", &"a".repeat(MAX_LAYOUT + 1))] {
            assert!(set_layout(None, key, Some(layout)).is_err(), "{key:?} {layout:?}");
        }
        let full = Value::Object((0..MAX_PLAYLISTS).map(|n| (format!("custom:{n}"), json!("split"))).collect());
        assert!(set_layout(Some(&full), "custom:new", Some("split")).is_err());
        assert!(set_layout(Some(&full), "custom:0", Some("stack")).is_ok());
    }
}
