//! A plugin's or a theme's own storage: one JSON object of keys, read and changed here by the `storage.*` calls. Where it
//! is kept is the shell's: a plugin's in its profile's library, a theme's code beside `theme-code.json` (per PC).

use serde_json::{Map, Value, json};

/// A plugin's storage, at most.
pub const MAX_PLUGIN: usize = 1 << 20;
/// A theme's code's storage, at most: 24 themes stay small.
pub const MAX_THEME: usize = 256 << 10;

/// What a storage call answers, and the store to keep when it changed it.
#[derive(Debug, PartialEq)]
pub struct Answer {
    pub value: Value,
    pub changed: Option<Map<String, Value>>,
}

/// `storage.get`, `.set`, `.remove` or `.keys` on `store`. A change that would take it over `max` bytes (as JSON) is
/// refused, the store left as it was.
pub fn answer(mut store: Map<String, Value>, method: &str, args: &Value, max: usize) -> Result<Answer, String> {
    let key = || args["key"].as_str().filter(|key| !key.is_empty() && key.len() <= 100).map(String::from).ok_or_else(|| "storage: key must be 1-100 characters".to_string());
    let read = |value| Ok(Answer { value, changed: None });
    match method {
        "storage.get" => read(store.get(&key()?).cloned().unwrap_or(Value::Null)),
        "storage.keys" => read(json!(store.keys().collect::<Vec<_>>())),
        "storage.set" | "storage.remove" => {
            if method == "storage.set" {
                store.insert(key()?, args["value"].clone());
            } else {
                store.remove(&key()?);
            }
            if Value::Object(store.clone()).to_string().len() > max {
                return Err(format!("storage: over {} KB", max >> 10));
            }
            Ok(Answer { value: Value::Null, changed: Some(store) })
        }
        other => Err(format!("Unknown method: {other}")),
    }
}

/// A stored value read back as a store: anything but an object is an empty one.
pub fn store_of(value: Option<Value>) -> Map<String, Value> {
    value.and_then(|value| value.as_object().cloned()).unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn sets_reads_lists_and_removes() {
        let set = answer(Map::new(), "storage.set", &json!({ "key": "glow", "value": [1, 2] }), MAX_THEME).unwrap();
        let store = set.changed.unwrap();
        assert_eq!(answer(store.clone(), "storage.get", &json!({ "key": "glow" }), MAX_THEME).unwrap(), Answer { value: json!([1, 2]), changed: None });
        assert_eq!(answer(store.clone(), "storage.get", &json!({ "key": "other" }), MAX_THEME).unwrap().value, Value::Null);
        assert_eq!(answer(store.clone(), "storage.keys", &json!({}), MAX_THEME).unwrap().value, json!(["glow"]));
        assert!(answer(store, "storage.remove", &json!({ "key": "glow" }), MAX_THEME).unwrap().changed.unwrap().is_empty());
    }

    #[test]
    fn refuses_a_bad_key_and_a_store_over_its_size() {
        for key in [json!(""), json!(3), json!("k".repeat(101))] {
            assert!(answer(Map::new(), "storage.set", &json!({ "key": key, "value": 1 }), MAX_THEME).is_err(), "{key}");
        }
        let big = json!({ "key": "a", "value": "x".repeat(MAX_THEME) });
        assert!(answer(Map::new(), "storage.set", &big, MAX_THEME).unwrap_err().contains("over 256 KB"));
        assert!(answer(Map::new(), "storage.set", &big, MAX_PLUGIN).is_ok());
        assert!(answer(Map::new(), "net.fetch", &json!({}), MAX_THEME).is_err());
    }

    #[test]
    fn anything_but_an_object_reads_as_empty() {
        assert!(store_of(None).is_empty() && store_of(Some(json!([1]))).is_empty() && store_of(Some(Value::Null)).is_empty());
        assert_eq!(store_of(Some(json!({ "a": 1 }))).len(), 1);
    }
}
