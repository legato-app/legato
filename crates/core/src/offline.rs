//! Songs of the user's own server kept on this device ("Keep offline"): where each copy lies, what to fetch and what
//! to remove, and a copy read from any byte. The shell asks the server and does the copying. A copy is
//! `<server key>/<name>.<type>` under the app's own offline folder, written as `<name>.part` until it is whole. The
//! folder's size: `storage::size`.

use crate::server;
use sha2::{Digest, Sha256};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::io::{self, Seek, SeekFrom};
use std::path::{Path, PathBuf};

/// The end of the name of a copy still being written: never a copy.
pub const PART: &str = ".part";

/// A copy's name, without its type: a hash, never a name from the server, so nothing lands outside the folder.
pub fn copy_name(server_key: &str, item: &str) -> String {
    Sha256::digest(format!("{server_key}\n{item}").as_bytes()).iter().take(16).map(|byte| format!("{byte:02x}")).collect()
}

/// The name of the copy a file is, none for a half-written one.
pub fn copy_of(file_name: &str) -> Option<&str> {
    if file_name.ends_with(PART) {
        return None;
    }
    file_name.split('.').next()
}

/// A server key is also its folder's name: only the shape `server::key` makes ("s" and eight hex digits).
pub fn is_folder(server_key: &str) -> bool {
    server_key.strip_prefix('s').is_some_and(|hex| hex.len() == 8 && hex.bytes().all(|byte| byte.is_ascii_hexdigit()))
}

/// A song's type by the file name's end, as the server names it. The first of an end is the one served back.
const TYPES: [(&str, &str); 10] = [("audio/flac", "flac"), ("audio/x-flac", "flac"), ("audio/mpeg", "mp3"), ("audio/mp4", "m4a"), ("audio/aac", "aac"), ("audio/ogg", "ogg"), ("application/ogg", "ogg"), ("audio/opus", "opus"), ("audio/wav", "wav"), ("audio/x-wav", "wav")];
/// A type not in the table: the player reads what is inside.
const OTHER: (&str, &str) = ("application/octet-stream", "audio");

/// `items` ("<server key>:<item>") of the servers in `keys`, each once, in their order.
pub fn of_servers<'a>(items: &'a [String], keys: &[String]) -> Vec<(&'a str, &'a str)> {
    let mut seen = HashSet::new();
    items.iter().filter_map(|id| server::split_item(id)).filter(|(key, item)| is_folder(key) && keys.iter().any(|k| k == key) && seen.insert((*key, *item))).collect()
}

/// Every file of the offline folder as (server folder, file name).
pub fn files(dir: &Path) -> Vec<(String, String)> {
    let names = |path: &Path| fs::read_dir(path).into_iter().flatten().flatten().filter_map(|entry| entry.file_name().into_string().ok()).collect::<Vec<_>>();
    names(dir).into_iter().filter(|folder| is_folder(folder)).flat_map(|folder| names(&dir.join(&folder)).into_iter().map(move |file| (folder.clone(), file))).collect()
}

/// Every whole copy by (server folder, copy name): the folder listed once, however many songs are asked about.
pub fn copies(dir: &Path) -> HashMap<(String, String), PathBuf> {
    files(dir).into_iter().filter_map(|(folder, file)| Some(((folder.clone(), copy_of(&file)?.to_string()), dir.join(folder).join(file)))).collect()
}

/// A song's whole copy, if there is one. `key`: a server folder (`is_folder`).
pub fn find(dir: &Path, key: &str, item: &str) -> Option<PathBuf> {
    if !is_folder(key) {
        return None;
    }
    let name = dir.join(key).join(copy_name(key, item));
    TYPES.iter().chain([&OTHER]).map(|(_, end)| name.with_extension(end)).find(|path| path.is_file())
}

/// Where a song's copy waits while it is written.
pub fn part_path(dir: &Path, key: &str, item: &str) -> PathBuf {
    dir.join(key).join(format!("{}{PART}", copy_name(key, item)))
}

/// A part that is whole takes its name: the copy. `content_type`: the server's.
pub fn finish(part: &Path, content_type: Option<&str>) -> io::Result<()> {
    let kind = content_type.and_then(|kind| kind.split(';').next()).unwrap_or("").trim().to_ascii_lowercase();
    let end = TYPES.iter().find(|(known, _)| *known == kind).map_or(OTHER.1, |(_, end)| end);
    fs::rename(part, part.with_extension(end))
}

/// A copy read from a byte, with what a server's ranged answer would say of it.
pub struct Copy {
    pub file: fs::File,
    pub length: u64,
    /// "bytes 100-999/1000".
    pub content_range: String,
    pub content_type: &'static str,
}

/// A song's copy from byte `from`. None: no whole copy, or nothing at that byte (the server answers instead).
pub fn open(dir: &Path, key: &str, item: &str, from: u64) -> Option<Copy> {
    let path = find(dir, key, item)?;
    let mut file = fs::File::open(&path).ok()?;
    let total = file.metadata().ok()?.len();
    if from >= total || file.seek(SeekFrom::Start(from)).is_err() {
        return None;
    }
    let end = path.extension()?.to_str()?;
    let content_type = TYPES.iter().find(|(_, known)| *known == end).map_or(OTHER.0, |(kind, _)| kind);
    Some(Copy { file, length: total - from, content_range: format!("bytes {from}-{}/{total}", total - 1), content_type })
}

/// `plan`'s files to remove.
pub fn remove(dir: &Path, files: &[(String, String)]) {
    for (folder, file) in files {
        let _ = fs::remove_file(dir.join(folder).join(file));
    }
}

/// Every copy of one server (signed out).
pub fn remove_server(dir: &Path, key: &str) {
    if is_folder(key) {
        let _ = fs::remove_dir_all(dir.join(key));
    }
}

/// Copying goes on while more than a tenth of the disk is free.
pub fn has_room(free: u64, total: u64) -> bool {
    free > total / 10
}

/// A phone on a metered connection (mobile data, a shared hotspot) copies only if its user allowed it.
pub fn waits_for_wifi(mobile_data_allowed: bool, metered: bool) -> bool {
    metered && !mobile_data_allowed
}

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Plan {
    /// Songs without a copy, as given ("<server key>:<item>"), each once, in the order wanted.
    pub fetch: Vec<String>,
    /// Files no wanted song has, half-written ones included: (server folder, file name).
    pub remove: Vec<(String, String)>,
}

/// `wanted`: the songs of everything kept (playlists, albums), repeats allowed. `on_disk`: every file of the offline
/// folder as (server folder, file name). `keys`: the servers signed in; another's songs are not fetched and its copies
/// stay (only `remove_server` takes them). Not to be run while a copy is being written: its part would be removed.
pub fn plan(wanted: &[String], on_disk: &[(String, String)], keys: &[String]) -> Plan {
    let have: HashSet<(&str, &str)> = on_disk.iter().filter_map(|(folder, file)| Some((folder.as_str(), copy_of(file)?))).collect();
    let mut names = HashSet::new();
    let mut fetch = Vec::new();
    for (key, item) in of_servers(wanted, keys) {
        let name = copy_name(key, item);
        if !have.contains(&(key, name.as_str())) {
            fetch.push(server::item_id(key, item));
        }
        names.insert((key, name));
    }
    let kept = |folder: &str, file: &str| copy_of(file).is_some_and(|name| names.contains(&(folder, name.to_string())));
    let remove = on_disk.iter().filter(|(folder, file)| keys.contains(folder) && !kept(folder, file)).cloned().collect();
    Plan { fetch, remove }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOME: &str = "s0000000a";
    const WORK: &str = "s0000000b";

    fn both() -> Vec<String> {
        vec![HOME.to_string(), WORK.to_string()]
    }

    fn id(key: &str, item: &str) -> String {
        server::item_id(key, item)
    }

    #[test]
    fn only_a_metered_connection_not_allowed_waits_for_wifi() {
        assert!(waits_for_wifi(false, true));
        for (allowed, metered) in [(false, false), (true, true), (true, false)] {
            assert!(!waits_for_wifi(allowed, metered), "{allowed} {metered}");
        }
    }

    fn file(key: &str, item: &str, end: &str) -> (String, String) {
        (key.to_string(), format!("{}{end}", copy_name(key, item)))
    }

    #[test]
    fn names_are_safe_and_distinct_per_server() {
        let name = copy_name(HOME, "../../library.db");
        assert!(name.len() == 32 && name.bytes().all(|byte| byte.is_ascii_hexdigit()));
        assert_ne!(copy_name(HOME, "1"), copy_name(WORK, "1"));
        assert!(is_folder(&server::key(server::Kind::Subsonic, "http://nas", "me")));
        assert!(!is_folder("s../../..") && !is_folder("s0000000a/..") && !is_folder(".."));
        // A key that is no folder name gets nothing fetched.
        assert_eq!(plan(&[id("s../x", "1")], &[], &["s../x".to_string()]), Plan::default());
    }

    #[test]
    fn a_kept_song_is_fetched_once_and_then_kept() {
        // The same song in a playlist and an album.
        let wanted = [id(HOME, "1"), id(HOME, "2"), id(HOME, "1")];
        assert_eq!(plan(&wanted, &[], &both()).fetch, [id(HOME, "1"), id(HOME, "2")]);
        let after = plan(&wanted, &[file(HOME, "1", ".flac")], &both());
        assert_eq!((after.fetch, after.remove), (vec![id(HOME, "2")], vec![]));
    }

    #[test]
    fn a_song_nothing_kept_holds_is_removed() {
        let disk = [file(HOME, "1", ".mp3"), file(HOME, "3", ".mp3"), file(WORK, "1", ".mp3")];
        // Another server's folder holding a name of this one is not a copy either.
        let strayed = (WORK.to_string(), format!("{}.mp3", copy_name(HOME, "1")));
        let all = [disk.as_slice(), std::slice::from_ref(&strayed)].concat();
        let after = plan(&[id(HOME, "1")], &all, &both());
        assert_eq!(after.fetch, Vec::<String>::new());
        assert_eq!(after.remove, [disk[1].clone(), disk[2].clone(), strayed]);
        // A server not signed in: nothing asked of it, nothing of its own removed.
        let home_only = plan(&[id(HOME, "1"), id(WORK, "2")], &all, &[HOME.to_string()]);
        assert_eq!((home_only.fetch, home_only.remove), (vec![], vec![disk[1].clone()]));
    }

    #[test]
    fn a_half_written_file_never_counts_as_a_copy() {
        let part = file(HOME, "1", PART);
        assert_eq!(copy_of(&part.1), None);
        let after = plan(&[id(HOME, "1")], std::slice::from_ref(&part), &both());
        assert_eq!((after.fetch, after.remove), (vec![id(HOME, "1")], vec![part]));
    }

    #[test]
    fn a_copy_is_served_from_any_byte_and_a_part_never() {
        let dir = tempfile::tempdir().unwrap();
        let part = part_path(dir.path(), HOME, "1");
        fs::create_dir_all(part.parent().unwrap()).unwrap();
        fs::write(&part, b"0123456789").unwrap();
        assert!(open(dir.path(), HOME, "1", 0).is_none() && find(dir.path(), HOME, "1").is_none());
        finish(&part, Some("Audio/FLAC; charset=x")).unwrap();
        assert!(!part.exists() && find(dir.path(), HOME, "1").is_some_and(|path| path.extension().is_some_and(|end| end == "flac")));
        let mut copy = open(dir.path(), HOME, "1", 4).unwrap();
        assert_eq!((copy.length, copy.content_range.as_str(), copy.content_type), (6, "bytes 4-9/10", "audio/flac"));
        let mut read = String::new();
        io::Read::read_to_string(&mut copy.file, &mut read).unwrap();
        assert_eq!(read, "456789");
        assert!(open(dir.path(), HOME, "1", 10).is_none() && open(dir.path(), "..", "1", 0).is_none());
        // A type nobody knows is kept all the same.
        let odd = part_path(dir.path(), HOME, "2");
        fs::write(&odd, b"x").unwrap();
        finish(&odd, None).unwrap();
        assert_eq!(open(dir.path(), HOME, "2", 0).unwrap().content_type, "application/octet-stream");
        assert_eq!(files(dir.path()).len(), 2);
        fs::write(part_path(dir.path(), HOME, "3"), b"x").unwrap();
        let all = copies(dir.path());
        assert!(all.len() == 2 && all.contains_key(&(HOME.to_string(), copy_name(HOME, "1"))), "a part is no copy");
        fs::remove_file(part_path(dir.path(), HOME, "3")).unwrap();
        remove(dir.path(), &[files(dir.path())[0].clone()]);
        assert_eq!(files(dir.path()).len(), 1);
        remove_server(dir.path(), HOME);
        assert!(files(dir.path()).is_empty());
        assert!(has_room(11, 100) && !has_room(10, 100));
    }
}
