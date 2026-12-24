use crate::library::Library;
use crate::model::{Connector, Source};
use crate::searchpace::refused;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::BTreeMap;
use std::sync::Mutex;

/// Library settings row: each account's direction.
pub const DIRECTIONS: &str = "sync_directions";

/// Which way songs travel between one account and the library (user's choice 2026-10-29). Pull = the account's
/// playlists and likes come in; push = likes, adds and removals made here go out.
#[derive(Debug, Default, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub enum Direction {
    #[default]
    Both,
    Pull,
    Push,
    Off,
}

impl Direction {
    pub fn pulls(self) -> bool {
        matches!(self, Direction::Both | Direction::Pull)
    }
    pub fn pushes(self) -> bool {
        matches!(self, Direction::Both | Direction::Push)
    }
}

/// Account key ("spotify", "youtube:0", "youtube:1:pageid") → its direction. Missing or unknown = both ways.
pub fn direction(saved: Option<&Value>, key: &str) -> Direction {
    saved.and_then(|v| v.get(key)).and_then(|d| serde_json::from_value(d.clone()).ok()).unwrap_or_default()
}

/// Saved map with `key` set. Both = no entry; junk dropped; bounded (row travels between PCs).
pub fn with_direction(saved: Option<&Value>, key: &str, d: Direction) -> Value {
    let mut map: BTreeMap<String, Direction> = saved.and_then(Value::as_object).into_iter().flatten().filter_map(|(k, v)| Some((k.clone(), serde_json::from_value(v.clone()).ok()?))).collect();
    map.remove(key);
    if d != Direction::Both {
        map.insert(key.to_string(), d);
    }
    serde_json::json!(map.into_iter().filter(|(k, _)| k.len() <= 80).take(50).collect::<BTreeMap<_, _>>())
}

#[derive(Debug, Default, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SyncReport {
    pub playlists: usize,
    pub errors: Vec<String>,
    /// Google refused an account's requests: an automatic sync waits longer before the next one.
    pub refused: bool,
    /// Likes YouTube Music refused once too often: not sent any more, said at that sync only.
    pub likes_given_up: usize,
}

/// Google refused this address (`searchpace::refused`): one line for the account, in words, not its HTML page.
fn refused_line(source: Source) -> String {
    format!("{}: Google is refusing this PC's requests for now (too many in a short time). Its lists come in at a later sync, in a few minutes.", source.as_str())
}

/// Import every playlist of connected services.
/// Library lock held only for writes, never across network await. Google refusing an account: its other lists aren't
/// asked for, every request would be refused too and keep the block going (never around it: `searchpace`). A playlist
/// the account's list doesn't show stays here: only the songs of a list read whole are ever taken out.
pub async fn sync(lib: &Mutex<Library>, connectors: &[&dyn Connector]) -> SyncReport {
    let mut report = SyncReport::default();
    for c in connectors.iter().filter(|c| c.is_connected()) {
        let source = c.source();
        let (playlists, failure) = match c.list_playlists().await {
            Ok(read) => (read.lists, read.cut),
            Err(e) => (Vec::new(), Some(e)),
        };
        if let Some(e) = failure {
            let said = format!("{e:#}");
            if refused(&said) {
                report.refused = true;
                report.errors.push(refused_line(source));
                continue;
            }
            // Cut short: said, and the lists that were read still come in.
            report.errors.push(format!("{}: {said}", source.as_str()));
        }
        for p in playlists {
            let saved = match c.read_playlist(&p.id).await {
                Ok(read) => lib.lock().unwrap().save_playlist_read(source, &p.id, &p.name, &read.tracks, read.complete),
                Err(e) => Err(e),
            };
            match saved {
                Ok(_) => report.playlists += 1,
                Err(e) if refused(&format!("{e:#}")) => {
                    report.errors.push(refused_line(source));
                    report.refused = true;
                    break;
                }
                Err(e) => report.errors.push(format!("{} \"{}\": {e:#}", source.as_str(), p.name)),
            }
        }
    }
    report
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::model::{PlaylistRef, PlaylistsRead, Source, Track};
    use anyhow::{Result, bail};
    use async_trait::async_trait;
    use std::collections::BTreeMap;

    struct Fake {
        source: Source,
        connected: bool,
        playlists: Vec<(&'static str, Vec<Track>)>,
    }

    #[async_trait]
    impl Connector for Fake {
        fn source(&self) -> Source {
            self.source
        }
        fn is_connected(&self) -> bool {
            self.connected
        }
        /// A list named "cut": the ones after it are on a page that failed.
        async fn list_playlists(&self) -> Result<PlaylistsRead> {
            let read = self.playlists.iter().take_while(|(id, _)| *id != "cut");
            let lists: Vec<_> = read.map(|(id, _)| PlaylistRef { id: id.to_string(), name: format!("{} {id}", self.source.as_str()) }).collect();
            let cut = (lists.len() < self.playlists.len()).then(|| anyhow::anyhow!("500 on the second page"));
            Ok(PlaylistsRead { lists, cut })
        }
        async fn playlist_tracks(&self, id: &str) -> Result<Vec<Track>> {
            if id == "broken" {
                bail!("403");
            }
            if id == "sorry" {
                bail!("YouTube Music browse → 403 Forbidden <html><head><title>Sorry...</title>");
            }
            Ok(self.playlists.iter().find(|(p, _)| *p == id).unwrap().1.clone())
        }
    }

    fn track(title: &str, artist: &str, ms: Option<u32>, source: Source, id: &str) -> Track {
        Track { title: title.into(), artist: artist.into(), duration_ms: ms, ids: BTreeMap::from([(source, id.into())]), ..Default::default() }
    }

    #[tokio::test]
    async fn google_refusing_stops_that_account_with_one_line() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        let a = track("A", "X", None, Source::Youtube, "a1");
        let yt = Fake { source: Source::Youtube, connected: true, playlists: vec![("a", vec![a.clone()]), ("sorry", vec![]), ("b", vec![a])] };
        let report = sync(&lib, &[&yt]).await;
        // "b" not asked for: the block would only go on.
        assert_eq!(report.playlists, 1);
        assert_eq!(report.errors.len(), 1);
        assert!(report.refused);
        assert!(report.errors[0].starts_with("youtube: Google is refusing") && !report.errors[0].contains("<html>"), "{:?}", report.errors);
    }

    #[tokio::test]
    async fn imports_every_list_and_says_which_one_failed() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        let youtube = Fake {
            source: Source::Youtube,
            connected: true,
            playlists: vec![("PL1", vec![track("Hello", "Adele", Some(367_000), Source::Youtube, "v1")]), ("broken", vec![])],
        };

        let report = sync(&lib, &[&youtube]).await;

        assert_eq!(report.playlists, 1);
        assert_eq!(report.errors, vec!["youtube \"youtube broken\": 403"]);
        assert_eq!(lib.lock().unwrap().tracks().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn playlists_on_a_page_that_failed_are_not_removed_here() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        let one = |id: &str| vec![track(id, "X", None, Source::Youtube, id)];
        let account = |playlists| Fake { source: Source::Youtube, connected: true, playlists };
        sync(&lib, &[&account(vec![("a", one("a1")), ("b", one("b1"))])]).await;
        // Next sync: "a" changed, then the page holding "b" fails.
        let report = sync(&lib, &[&account(vec![("a", one("a2")), ("cut", vec![]), ("b", one("b1"))])]).await;
        assert_eq!((report.playlists, report.errors), (1, vec!["youtube: 500 on the second page".to_string()]));
        let lib = lib.lock().unwrap();
        let songs = |id: &str| {
            let list = lib.playlists().unwrap().into_iter().find(|p| p.source_id == id).expect("still here").id;
            lib.playlist_tracks(list).unwrap().into_iter().map(|t| t.track.title).collect::<Vec<_>>()
        };
        assert_eq!((songs("a"), songs("b")), (vec!["a2".to_string()], vec!["b1".to_string()]));
    }

    #[test]
    fn directions_default_both_and_round_trip() {
        assert_eq!(direction(None, "spotify"), Direction::Both);
        let saved = with_direction(None, "youtube:0", Direction::Pull);
        let saved = with_direction(Some(&saved), "spotify", Direction::Off);
        assert_eq!(direction(Some(&saved), "youtube:0"), Direction::Pull);
        assert_eq!(direction(Some(&saved), "youtube:1"), Direction::Both);
        assert!(!direction(Some(&saved), "spotify").pulls());
        // Back to both: entry gone. Junk from another PC: ignored.
        let saved = with_direction(Some(&saved), "youtube:0", Direction::Both);
        assert_eq!(saved, serde_json::json!({ "spotify": "off" }));
        let junk = serde_json::json!({ "spotify": "sideways", "youtube:0": "push" });
        assert_eq!(direction(Some(&junk), "spotify"), Direction::Both);
        assert!(direction(Some(&junk), "youtube:0").pushes() && !direction(Some(&junk), "youtube:0").pulls());
    }

    #[tokio::test]
    async fn skips_disconnected() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        let off = Fake { source: Source::Youtube, connected: false, playlists: vec![("PL1", vec![])] };
        assert_eq!(sync(&lib, &[&off]).await, SyncReport::default());
    }
}
