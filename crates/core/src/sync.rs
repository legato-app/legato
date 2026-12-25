use crate::library::{Library, now_ms};
use crate::model::{Connector, PlaylistRead, PlaylistRef, Source, Track};
use crate::searchpace::{PERSON_PACE, refused};
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::{BTreeMap, HashSet};
use std::sync::Mutex;
use std::time::Duration;

/// Library settings row: each account's direction.
pub const DIRECTIONS: &str = "sync_directions";

/// Library settings row, this device's own: when a sync last read each playlist (unix ms), by `list_key`.
const READ_AT: &str = "playlists_read";

/// Library settings row, this device's own: the playlists last read whole, by `list_key`. A row of its own: an older
/// version writes `READ_AT` alone, and a date that is no longer the same there says this is out of date.
const READ_WHOLE: &str = "playlists_read_whole";

/// An automatic sync reads a list again after this long, changed or not: a count doesn't show a song put in another's
/// place, nor a new order.
const READ_AGAIN_MS: i64 = 24 * 60 * 60_000;

/// Between two lists.
const PACE: Duration = if cfg!(test) { Duration::from_millis(1) } else { PERSON_PACE };

/// A playlist read whole: when (as in `READ_AT`), how many songs its service said it holds, and how many it gave (those
/// no longer available are only counted).
#[derive(Clone, Copy, Serialize, Deserialize)]
struct ReadWhole {
    at: i64,
    songs: u32,
    given: u32,
    /// The two agree, or didn't the last time either: else the count may be ahead of the songs, and it is read once more.
    sure: bool,
}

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
    /// Up to date here: read, or known not to have changed.
    pub playlists: usize,
    pub errors: Vec<String>,
    /// Google refused an account's requests: an automatic sync waits longer before the next one.
    pub refused: bool,
    /// Likes YouTube Music refused once too often: not sent any more, said at that sync only.
    pub likes_given_up: usize,
    /// The lists that couldn't be read, by name, `OTHER_LISTS` for those the account didn't even show.
    #[serde(skip)]
    #[ts(skip)]
    pub missed: Vec<String>,
    /// The lists that came in without all their songs, by name.
    #[serde(skip)]
    #[ts(skip)]
    pub partial: Vec<String>,
}

/// In `SyncReport::missed`: the account's own list of lists was cut short. The interface has its words for it.
pub const OTHER_LISTS: &str = "Its other playlists";

/// A list `sync` just brought in.
pub struct ListRead<'a> {
    /// Its row in the library.
    pub id: i64,
    /// Its place among all the accounts' lists, from 1.
    pub list: usize,
    pub lists: usize,
    pub name: &'a str,
    pub tracks: &'a [Track],
}

/// Google refused this address (`searchpace::refused`): one line for the account, in words, not its HTML page.
fn refused_line(source: Source) -> String {
    format!("{}: Google is refusing this PC's requests for now (too many in a short time). Its lists come in at a later sync, in a few minutes.", source.as_str())
}

fn list_key(source: Source, id: &str) -> String {
    format!("{}:{id}", source.as_str())
}

/// Never brought in first, then the ones read longest ago: when Google cuts each sync short, the next one starts with
/// what it left out. The account's own order between equals. Returns the read dates of the playlists still here.
fn oldest_read_first(lib: &Library, source: Source, lists: &mut [PlaylistRef]) -> Result<BTreeMap<String, i64>> {
    let here: HashSet<String> = lib.playlists()?.into_iter().map(|list| list_key(list.source, &list.source_id)).collect();
    let mut read_at: BTreeMap<String, i64> = lib.setting_as(READ_AT).unwrap_or_default();
    read_at.retain(|key, _| here.contains(key));
    lists.sort_by_cached_key(|list| {
        let key = list_key(source, &list.id);
        here.contains(&key).then(|| read_at.get(&key).copied().unwrap_or(0))
    });
    Ok(read_at)
}

/// The playlists last read whole, those `read_at` has another date for (or none) left out.
fn read_whole(lib: &Library, read_at: &BTreeMap<String, i64>) -> BTreeMap<String, ReadWhole> {
    let mut whole: BTreeMap<String, ReadWhole> = lib.setting_as(READ_WHOLE).unwrap_or_default();
    whole.retain(|key, read| read_at.get(key) == Some(&read.at));
    whole
}

/// Nothing says `list`, named `name` here, changed since it was `read`. Liked Music never says: read at every sync.
fn unchanged(list: &PlaylistRef, name: Option<&String>, read: Option<&ReadWhole>, now: i64) -> bool {
    let liked = list.id.split('~').next() == Some("LM");
    // A clock set back: a date to come counts for nothing.
    !liked && name == Some(&list.name) && read.is_some_and(|read| read.sure && Some(read.songs) == list.songs && (0..READ_AGAIN_MS).contains(&(now - read.at)))
}

/// Songs put in (or taken out of) a service's playlist from here: its next count is known, not a change to read.
/// `since`: when they were here. Read after that, the list may have come as it was before them: it is read again.
pub fn count_changed_here(lib: &Library, source: Source, playlist: &str, by: i64, since: i64) -> Result<()> {
    let key = list_key(source, playlist);
    let mut whole = read_whole(lib, &lib.setting_as(READ_AT).unwrap_or_default());
    let Some(read) = whole.get_mut(&key) else { return Ok(()) };
    if read.at >= since {
        return read_again(lib, Some(&key));
    }
    let moved = |count: u32| u32::try_from(i64::from(count) + by).unwrap_or(0);
    (read.songs, read.given) = (moved(read.songs), moved(read.given));
    lib.set_setting_as(READ_WHOLE, &whole)
}

/// The next automatic sync reads this list ("source:id"), or all of them: what is here no longer is what was read.
pub(crate) fn read_again(lib: &Library, list: Option<&str>) -> Result<()> {
    let mut whole: BTreeMap<String, ReadWhole> = lib.setting_as(READ_WHOLE).unwrap_or_default();
    let known = whole.len();
    whole.retain(|key, _| list.is_some_and(|list| list != key));
    if whole.len() == known { Ok(()) } else { lib.set_setting_as(READ_WHOLE, &whole) }
}

/// Import the playlists of connected services, all of them or, `changed_only`, those that may have changed (`unchanged`).
/// Every account's lists first, so their number is known from the start.
/// Library lock held only for writes, never across network await. Google refusing: nothing more is asked, for any account,
/// every request would be refused too and keep the block going (never around it: `searchpace`). A playlist the account's
/// list doesn't show stays here: only the songs of a list read whole are ever taken out.
/// `on_list`: told each list once it is saved.
pub async fn sync(lib: &Mutex<Library>, connectors: &[&dyn Connector], changed_only: bool, on_list: &(dyn Fn(ListRead) + Sync)) -> SyncReport {
    let mut report = SyncReport::default();
    let mut to_read: Vec<(&dyn Connector, PlaylistRef)> = Vec::new();
    let mut read_at = BTreeMap::new();
    for c in connectors.iter().filter(|c| c.is_connected()) {
        let source = c.source();
        let (mut playlists, failure) = match c.list_playlists().await {
            Ok(read) => (read.lists, read.cut),
            Err(e) => (Vec::new(), Some(e)),
        };
        if let Some(e) = failure {
            let said = format!("{e:#}");
            if refused(&said) {
                report.refused = true;
                report.errors.push(refused_line(source));
                report.missed.extend(to_read.into_iter().map(|(_, list)| list.name).chain(playlists.into_iter().map(|list| list.name)));
                report.missed.push(OTHER_LISTS.into());
                return report;
            }
            report.missed.push(OTHER_LISTS.into());
            // Cut short: said, and the lists that were read still come in.
            report.errors.push(format!("{}: {said}", source.as_str()));
        }
        // The dates only choose the order: unreadable, the account's own.
        read_at = oldest_read_first(&lib.lock().unwrap(), source, &mut playlists).unwrap_or_default();
        // A list two accounts saved: read once.
        playlists.retain(|list| !to_read.iter().any(|(_, known)| known.id == list.id));
        to_read.extend(playlists.into_iter().map(|list| (*c, list)));
    }
    if changed_only {
        let (whole, names) = {
            let lib = lib.lock().unwrap();
            let here = lib.playlists().unwrap_or_default();
            (read_whole(&lib, &read_at), here.into_iter().map(|list| (list_key(list.source, &list.source_id), list.name)).collect::<BTreeMap<_, _>>())
        };
        let lists = to_read.len();
        to_read.retain(|(c, list)| {
            let key = list_key(c.source(), &list.id);
            !unchanged(list, names.get(&key), whole.get(&key), now_ms())
        });
        report.playlists = lists - to_read.len();
    }
    for (place, (c, p)) in to_read.iter().enumerate() {
        let source = c.source();
        if place > 0 {
            tokio::time::sleep(PACE).await;
        }
        let saved = match c.read_playlist(&p.id).await {
            Ok(read) => {
                let lib = lib.lock().unwrap();
                save_read(&lib, source, p, &read, &mut read_at).map(|id| (id, read))
            }
            Err(e) => Err(e),
        };
        match saved {
            Ok((id, read)) => {
                report.playlists += 1;
                // Without any song it may just be empty: YouTube Music's page doesn't tell.
                if !read.complete && !read.tracks.is_empty() {
                    report.partial.push(p.name.clone());
                }
                on_list(ListRead { id, list: place + 1, lists: to_read.len(), name: &p.name, tracks: &read.tracks });
            }
            Err(e) if refused(&format!("{e:#}")) => {
                report.errors.push(refused_line(source));
                report.refused = true;
                report.missed.extend(to_read[place..].iter().map(|(_, list)| list.name.clone()));
                break;
            }
            Err(e) => {
                report.errors.push(format!("{} \"{}\": {e:#}", source.as_str(), p.name));
                report.missed.push(p.name.clone());
            }
        }
    }
    report
}

/// A list just read, into the library with its date. Returns its row.
fn save_read(lib: &Library, source: Source, list: &PlaylistRef, read: &PlaylistRead, read_at: &mut BTreeMap<String, i64>) -> Result<i64> {
    let id = lib.save_playlist_read(source, &list.id, &list.name, &read.tracks, read.complete)?;
    let (key, at) = (list_key(source, &list.id), now_ms());
    read_at.insert(key.clone(), at);
    let last = lib.setting_as::<BTreeMap<String, ReadWhole>>(READ_WHOLE).and_then(|whole| whole.get(&key).copied());
    let mut whole = read_whole(lib, read_at);
    // Cut short, it is read again at the next sync, and so is one that lacks a song sent from here (`settle_sent` waits
    // for a second read to let it go). An empty one never says it came whole: its count does.
    if let Some(songs) = list.songs
        && (read.complete || (songs == 0 && read.tracks.is_empty()))
        && !lib.lacks_sent(id)?
    {
        let given = u32::try_from(read.tracks.len()).unwrap_or(u32::MAX);
        let sure = given == songs || last.is_some_and(|last| (last.songs, last.given) == (songs, given));
        whole.insert(key, ReadWhole { at, songs, given, sure });
    }
    lib.set_setting_as(READ_AT, read_at)?;
    lib.set_setting_as(READ_WHOLE, &whole)?;
    Ok(id)
}

#[cfg(test)]
mod tests {
    use super::{sync as sync_told, *};
    use crate::model::PlaylistsRead;
    use anyhow::bail;
    use async_trait::async_trait;
    use std::collections::BTreeMap;

    struct Fake {
        source: Source,
        connected: bool,
        playlists: Vec<(&'static str, Vec<Track>)>,
        /// The lists read, in order.
        asked: Mutex<Vec<String>>,
    }

    fn account(playlists: Vec<(&'static str, Vec<Track>)>) -> Fake {
        Fake { source: Source::Youtube, connected: true, playlists, asked: Mutex::default() }
    }

    async fn sync(lib: &Mutex<Library>, connectors: &[&dyn Connector]) -> SyncReport {
        sync_told(lib, connectors, false, &|_| ()).await
    }

    /// A list's one song.
    fn one(id: &str) -> Vec<Track> {
        vec![track(id, "X", None, Source::Youtube, id)]
    }

    fn songs(lib: &Library, list: &str) -> Vec<String> {
        let list = lib.playlists().unwrap().into_iter().find(|p| p.source_id == list).expect("still here").id;
        lib.playlist_tracks(list).unwrap().into_iter().map(|t| t.track.title).collect()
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
            let lists: Vec<_> = read.map(|(id, songs)| PlaylistRef { id: id.to_string(), name: format!("{} {id}", self.source.as_str()), songs: (*id != "unsaid").then_some(songs.len() as u32) }).collect();
            let cut = (lists.len() < self.playlists.len()).then(|| anyhow::anyhow!("500 on the second page"));
            Ok(PlaylistsRead { lists, cut })
        }
        /// A list named "half…": cut short.
        async fn read_playlist(&self, id: &str) -> Result<PlaylistRead> {
            Ok(PlaylistRead { tracks: self.playlist_tracks(id).await?, complete: !id.starts_with("half") })
        }
        async fn playlist_tracks(&self, id: &str) -> Result<Vec<Track>> {
            self.asked.lock().unwrap().push(id.to_string());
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
        let yt = account(vec![("a", one("a1")), ("sorry", vec![]), ("b", one("b1"))]);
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
        let youtube = account(vec![("PL1", vec![track("Hello", "Adele", Some(367_000), Source::Youtube, "v1")]), ("broken", vec![])]);

        let report = sync(&lib, &[&youtube]).await;

        assert_eq!(report.playlists, 1);
        assert_eq!(report.errors, vec!["youtube \"youtube broken\": 403"]);
        assert_eq!(lib.lock().unwrap().tracks().unwrap().len(), 1);
    }

    #[tokio::test]
    async fn playlists_on_a_page_that_failed_are_not_removed_here() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        sync(&lib, &[&account(vec![("a", one("a1")), ("b", one("b1"))])]).await;
        // Next sync: "a" changed, then the page holding "b" fails.
        let report = sync(&lib, &[&account(vec![("a", one("a2")), ("cut", vec![]), ("b", one("b1"))])]).await;
        assert_eq!((report.playlists, report.errors), (1, vec!["youtube: 500 on the second page".to_string()]));
        let lib = lib.lock().unwrap();
        assert_eq!((songs(&lib, "a"), songs(&lib, "b")), (vec!["a2".to_string()], vec!["b1".to_string()]));
    }

    #[tokio::test]
    async fn a_playlist_the_account_no_longer_shows_stays_here_with_its_songs() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        sync(&lib, &[&account(vec![("a", one("a1")), ("b", one("b1"))])]).await;
        // Read whole, no failure: "b" isn't in it any more; then nothing is.
        for shown in [vec![("a", one("a1"))], vec![]] {
            assert_eq!(sync(&lib, &[&account(shown)]).await.errors, [""; 0]);
            let lists: Vec<String> = lib.lock().unwrap().playlists().unwrap().into_iter().map(|list| list.source_id).collect();
            assert!(["a", "b"].iter().all(|id| lists.contains(&id.to_string())), "removed here: only {lists:?} left");
            assert_eq!(songs(&lib.lock().unwrap(), "b"), ["b1"]);
        }
    }

    #[tokio::test]
    async fn songs_a_cut_read_does_not_show_are_not_removed_here() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        sync(&lib, &[&account(vec![("half", [one("s1"), one("s2")].concat())])]).await;
        assert_eq!(sync(&lib, &[&account(vec![("half", one("s1"))])]).await.playlists, 1);
        assert_eq!(songs(&lib.lock().unwrap(), "half"), ["s1", "s2"]);
    }

    #[tokio::test]
    async fn what_a_refusal_left_out_is_read_first_at_the_next_sync() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        let read = async |playlists: &[&'static str]| {
            let account = account(playlists.iter().map(|id| (*id, one(id))).collect());
            sync(&lib, &[&account]).await;
            account.asked.into_inner().unwrap()
        };
        assert_eq!(read(&["a", "b", "sorry", "c", "d"]).await, ["a", "b", "sorry"]);
        // Never brought in first, in the account's order, then the oldest read.
        assert_eq!(read(&["b", "a", "c", "sorry", "d"]).await, ["c", "sorry"]);
        assert_eq!(read(&["c", "b", "a", "d"]).await, ["d", "a", "b", "c"]);
        // Imported by a version that kept no dates: before the dated ones. A list gone from here is forgotten.
        lib.lock().unwrap().set_setting_as(READ_AT, &BTreeMap::from([("youtube:a", 5), ("youtube:gone", 1)])).unwrap();
        assert_eq!(read(&["a", "b"]).await, ["b", "a"]);
        assert!(!lib.lock().unwrap().setting_as::<BTreeMap<String, i64>>(READ_AT).unwrap().contains_key("youtube:gone"));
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
        let off = Fake { connected: false, ..account(vec![("PL1", vec![])]) };
        assert_eq!(sync(&lib, &[&off]).await, SyncReport::default());
    }

    /// The lists told, in order; what the sync says.
    async fn told(accounts: &[&dyn Connector]) -> (Vec<String>, SyncReport) {
        let lib = Mutex::new(Library::in_memory().unwrap());
        let seen = Mutex::new(Vec::new());
        let on_list = |read: ListRead| {
            // Saved, and the library free: whoever watches may read it.
            let here = lib.try_lock().unwrap().playlist_tracks(read.id).unwrap().len();
            seen.lock().unwrap().push(format!("{}/{} {} {here}/{}", read.list, read.lists, read.name, read.tracks.len()));
        };
        let report = sync_told(&lib, accounts, false, &on_list).await;
        (seen.into_inner().unwrap(), report)
    }

    #[tokio::test]
    async fn each_list_is_told_once_saved_counted_over_every_account() {
        // "a" is saved in both.
        let (first, second) = (account(vec![("a", one("a1")), ("b", [one("b1"), one("b2")].concat())]), account(vec![("a", one("a1")), ("c", one("c1"))]));
        assert_eq!(told(&[&first, &second]).await.0, ["1/3 youtube a 1/1", "2/3 youtube b 2/2", "3/3 youtube c 1/1"]);
    }

    #[tokio::test]
    async fn google_refusing_one_account_is_not_asked_for_another() {
        let (first, second) = (account(vec![("a", one("a1")), ("sorry", vec![])]), account(vec![("c", one("c1"))]));
        let (_, report) = told(&[&first, &second]).await;
        assert_eq!((second.asked.into_inner().unwrap(), report.errors.len()), (vec![], 1));
        assert_eq!(report.missed, ["youtube sorry", "youtube c"]);
    }

    #[tokio::test]
    async fn the_lists_left_out_are_named() {
        let (seen, report) = told(&[&account(vec![("a", one("a1")), ("broken", vec![]), ("sorry", vec![]), ("d", one("d1"))])]).await;
        assert_eq!(seen, ["1/4 youtube a 1/1"], "what came before the refusal stays");
        assert_eq!(report.missed, ["youtube broken", "youtube sorry", "youtube d"]);
        let (seen, report) = told(&[&account(vec![("a", one("a1")), ("cut", vec![])])]).await;
        assert_eq!((seen.len(), report.missed), (1, vec![OTHER_LISTS.to_string()]), "cut short: said");
        let (_, report) = told(&[&account(vec![("a", one("a1")), ("half", one("h1")), ("half empty", vec![])])]).await;
        assert_eq!((report.playlists, report.partial), (3, vec!["youtube half".to_string()]), "read in part: said, an empty one isn't");
    }

    /// The lists an automatic sync asks for, over these accounts in turn, and how many it says are up to date.
    async fn asked_by_itself(lib: &Mutex<Library>, accounts: Vec<Vec<(&'static str, Vec<Track>)>>) -> (Vec<String>, usize) {
        let accounts: Vec<Fake> = accounts.into_iter().map(account).collect();
        let report = sync_told(lib, &accounts.iter().map(|a| a as &dyn Connector).collect::<Vec<_>>(), true, &|_| ()).await;
        (accounts.into_iter().flat_map(|a| a.asked.into_inner().unwrap()).collect(), report.playlists)
    }

    /// As if every read had happened `by_ms` sooner.
    fn age(lib: &Mutex<Library>, by_ms: i64) {
        let lib = lib.lock().unwrap();
        let mut read_at: BTreeMap<String, i64> = lib.setting_as(READ_AT).unwrap();
        let mut whole = read_whole(&lib, &read_at);
        read_at.values_mut().for_each(|at| *at -= by_ms);
        whole.values_mut().for_each(|read| read.at -= by_ms);
        lib.set_setting_as(READ_AT, &read_at).unwrap();
        lib.set_setting_as(READ_WHOLE, &whole).unwrap();
    }

    #[tokio::test]
    async fn an_automatic_sync_reads_liked_music_and_what_changed() {
        const LISTS: [&str; 30] = ["LM", "1", "2", "3", "4", "5", "6", "7", "8", "9", "10", "11", "12", "13", "14", "15", "16", "17", "18", "19", "20", "21", "22", "23", "24", "25", "26", "27", "28", "29"];
        let lists = || LISTS.iter().map(|id| (*id, one(id))).collect::<Vec<_>>();
        let lib = Mutex::new(Library::in_memory().unwrap());
        // Never read: all of them, as every sync did before, and as Sync now still does.
        assert_eq!(asked_by_itself(&lib, vec![lists()]).await.0.len(), 30);
        assert_eq!(asked_by_itself(&lib, vec![lists()]).await, (vec!["LM".into()], 30));
        let by_hand = account(lists());
        assert_eq!(sync(&lib, &[&by_hand]).await.playlists, 30);
        assert_eq!(by_hand.asked.into_inner().unwrap().len(), 30);
        let mut changed = lists();
        changed[7].1.extend(one("new"));
        assert_eq!(asked_by_itself(&lib, vec![changed.clone()]).await, (vec!["7".into(), "LM".into()], 30));
        assert_eq!(songs(&lib.lock().unwrap(), "7"), ["7", "new"]);
        assert_eq!(asked_by_itself(&lib, vec![changed.clone()]).await.0, ["LM"]);
        age(&lib, READ_AGAIN_MS);
        assert_eq!(asked_by_itself(&lib, vec![changed.clone()]).await.0.len(), 30, "a day later, all of them");
        age(&lib, -READ_AGAIN_MS);
        assert_eq!(asked_by_itself(&lib, vec![changed]).await.0.len(), 30, "dates to come: the clock was set back");
    }

    #[tokio::test]
    async fn a_list_not_read_whole_is_asked_for_again() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        let lists = || vec![("a", one("a")), ("half", one("h")), ("empty", vec![]), ("half empty", vec![]), ("unsaid", one("u")), ("broken", one("b")), ("sorry", one("s")), ("after", one("z"))];
        assert_eq!(asked_by_itself(&lib, vec![lists()]).await.0.len(), 7, "until the refusal");
        assert_eq!(asked_by_itself(&lib, vec![lists()]).await.0, ["broken", "sorry"], "never brought in comes first");
        // Empty and said to be: known, though its page never says it came whole.
        let calm = || lists().into_iter().filter(|(id, _)| !["sorry", "broken"].contains(id)).collect::<Vec<_>>();
        assert_eq!(asked_by_itself(&lib, vec![calm()]).await, (vec!["after".into(), "half".into(), "unsaid".into()], 6));
    }

    #[tokio::test]
    async fn each_accounts_lists_are_known_and_a_list_in_both_counts_once() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        let accounts = || vec![vec![("LM", one("l")), ("a", one("a"))], vec![("LM~1", one("m")), ("a", one("a")), ("b", one("b"))]];
        assert_eq!(asked_by_itself(&lib, accounts()).await.0.len(), 4);
        assert_eq!(asked_by_itself(&lib, accounts()).await, (vec!["LM".into(), "LM~1".into()], 4));
    }

    #[tokio::test]
    async fn a_list_changed_from_here_is_not_read_for_it() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        asked_by_itself(&lib, vec![vec![("a", one("a")), ("b", one("b"))]]).await;
        let later = now_ms() + 1;
        count_changed_here(&lib.lock().unwrap(), Source::Youtube, "a", 1, later).unwrap();
        count_changed_here(&lib.lock().unwrap(), Source::Youtube, "b", -1, later).unwrap();
        count_changed_here(&lib.lock().unwrap(), Source::Youtube, "never read", 1, later).unwrap();
        let now = || vec![("a", [one("a"), one("mine")].concat()), ("b", vec![])];
        assert_eq!(asked_by_itself(&lib, vec![now()]).await, (vec![], 2));
        // Someone else's song came with it.
        let more = vec![("a", [one("a"), one("mine"), one("theirs")].concat()), ("b", vec![])];
        assert_eq!(asked_by_itself(&lib, vec![more]).await.0, ["a"]);
    }

    #[tokio::test]
    async fn a_list_read_while_a_change_was_on_its_way_is_read_again() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        let two = [one("a"), one("gone")].concat();
        asked_by_itself(&lib, vec![vec![("a", two.clone()), ("b", one("b"))]]).await;
        // Taken out here, then the running sync brings the list as it still was, then the account takes it out.
        let id = lib.lock().unwrap().playlists().unwrap().iter().find(|list| list.source_id == "a").unwrap().id;
        let (since, gone) = (now_ms(), lib.lock().unwrap().find(&two[1]).unwrap().unwrap());
        lib.lock().unwrap().remove_from_imported(id, gone).unwrap();
        sync(&lib, &[&account(vec![("a", two)])]).await;
        assert_eq!(songs(&lib.lock().unwrap(), "a"), ["a", "gone"]);
        count_changed_here(&lib.lock().unwrap(), Source::Youtube, "a", -1, since).unwrap();
        assert_eq!(asked_by_itself(&lib, vec![vec![("a", one("a")), ("b", one("b"))]]).await.0, ["a"]);
        assert_eq!(songs(&lib.lock().unwrap(), "a"), ["a"]);
    }

    #[tokio::test]
    async fn a_song_sent_from_here_then_removed_there_leaves_at_the_second_sync() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        asked_by_itself(&lib, vec![vec![("a", one("a"))]]).await;
        {
            let lib = lib.lock().unwrap();
            let mine = lib.upsert_track(&one("mine")[0]).unwrap();
            lib.add_sent_songs(lib.playlists().unwrap()[0].id, &[mine]).unwrap();
        }
        asked_by_itself(&lib, vec![vec![("a", [one("a"), one("mine")].concat())]]).await;
        asked_by_itself(&lib, vec![vec![("a", one("a"))]]).await;
        assert_eq!(songs(&lib.lock().unwrap(), "a").len(), 2, "the list may have come cut short");
        asked_by_itself(&lib, vec![vec![("a", one("a"))]]).await;
        assert_eq!(songs(&lib.lock().unwrap(), "a"), ["a"]);
    }

    #[tokio::test]
    async fn a_list_renamed_there_takes_its_name_at_the_next_sync() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        let lists = || vec![vec![("a", one("a")), ("b", one("b"))]];
        asked_by_itself(&lib, lists()).await;
        let id = lib.lock().unwrap().playlists().unwrap().iter().find(|list| list.source_id == "a").unwrap().id;
        lib.lock().unwrap().rename_imported(id, "Its old name").unwrap();
        assert_eq!(asked_by_itself(&lib, lists()).await.0, ["a"]);
        assert_eq!(asked_by_itself(&lib, lists()).await.0.len(), 0);
    }

    #[test]
    fn a_count_ahead_of_the_songs_is_read_once_more_then_believed() {
        let lib = Library::in_memory().unwrap();
        let list = PlaylistRef { id: "a".into(), name: "a".into(), songs: Some(2) };
        let mut read_at = BTreeMap::new();
        let mut skipped = |tracks: Vec<Track>| {
            save_read(&lib, Source::Youtube, &list, &PlaylistRead { tracks, complete: true }, &mut read_at).unwrap();
            unchanged(&list, Some(&list.name), read_whole(&lib, &read_at).get("youtube:a"), now_ms())
        };
        // One of the two not there yet, or no longer available: only a second read tells.
        assert!(!skipped(one("a")));
        assert!(skipped(one("a")));
        assert!(skipped([one("a"), one("b")].concat()));
    }

    #[tokio::test]
    async fn a_song_let_back_in_brings_its_lists_to_the_next_sync() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        let lists = || vec![vec![("a", one("a")), ("b", one("b"))]];
        asked_by_itself(&lib, lists()).await;
        let song = lib.lock().unwrap().find(&one("a")[0]).unwrap().unwrap();
        lib.lock().unwrap().remove_track(song).unwrap();
        assert_eq!(asked_by_itself(&lib, lists()).await.0.len(), 0);
        lib.lock().unwrap().unremove(&one("a")[0]).unwrap();
        asked_by_itself(&lib, lists()).await;
        assert_eq!(songs(&lib.lock().unwrap(), "a"), ["a"]);
    }

    #[tokio::test]
    async fn a_list_taken_from_another_pc_is_read_again() {
        let (lib, other) = (Mutex::new(Library::in_memory().unwrap()), Library::in_memory().unwrap());
        let now = || vec![vec![("a", [one("a"), one("new")].concat()), ("b", one("b"))]];
        asked_by_itself(&lib, now()).await;
        // That PC didn't have the new song yet, and changed its copy after this one read the list.
        std::thread::sleep(Duration::from_millis(5));
        other.save_playlist(Source::Youtube, "a", "youtube a", &one("a")).unwrap();
        let theirs = other.snapshot("pc", "PC", Default::default(), None).unwrap();
        lib.lock().unwrap().merge(&theirs).unwrap();
        assert_eq!(songs(&lib.lock().unwrap(), "a"), ["a"]);
        assert_eq!(asked_by_itself(&lib, now()).await.0, ["a"]);
        assert_eq!(songs(&lib.lock().unwrap(), "a").len(), 2);
    }

    #[tokio::test]
    async fn a_list_read_since_by_an_older_version_is_read() {
        let lib = Mutex::new(Library::in_memory().unwrap());
        let lists = || vec![vec![("a", one("a")), ("b", one("b"))]];
        asked_by_itself(&lib, lists()).await;
        {
            let lib = lib.lock().unwrap();
            let mut read_at: BTreeMap<String, i64> = lib.setting_as(READ_AT).unwrap();
            *read_at.get_mut("youtube:a").unwrap() -= 1;
            lib.set_setting_as(READ_AT, &read_at).unwrap();
        }
        assert_eq!(asked_by_itself(&lib, lists()).await.0, ["a"]);
    }
}
