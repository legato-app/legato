//! Songs of the user's own server kept on this device ("Keep offline"): where each copy lies, what to fetch and what
//! to remove. Pure: the shell lists the folder, asks, and does the work. A copy is `<server key>/<name>.<type>` under
//! the app's own offline folder, written as `<name>.part` until it is whole. The folder's size: `storage::size`.

use crate::server;
use sha2::{Digest, Sha256};
use std::collections::HashSet;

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

#[derive(Debug, Default, PartialEq, Eq)]
pub struct Plan {
    /// Songs without a copy, as given ("<server key>:<item>"), each once, in the order wanted.
    pub fetch: Vec<String>,
    /// Files no wanted song has, half-written ones included: (server folder, file name).
    pub remove: Vec<(String, String)>,
}

/// `wanted`: the songs of everything kept (playlists, albums), repeats allowed. `on_disk`: every file of the offline
/// folder as (server folder, file name). Not to be run while a copy is being written: its part would be removed.
pub fn plan(wanted: &[String], on_disk: &[(String, String)]) -> Plan {
    let have: HashSet<(&str, &str)> = on_disk.iter().filter_map(|(folder, file)| Some((folder.as_str(), copy_of(file)?))).collect();
    let mut seen = HashSet::new();
    let mut fetch = Vec::new();
    for id in wanted {
        let Some((key, item)) = server::split_item(id).filter(|(key, _)| is_folder(key)) else { continue };
        let name = copy_name(key, item);
        if seen.insert((key, name.clone())) && !have.contains(&(key, name.as_str())) {
            fetch.push(id.clone());
        }
    }
    let kept = |folder: &str, file: &str| copy_of(file).is_some_and(|name| seen.contains(&(folder, name.to_string())));
    let remove = on_disk.iter().filter(|(folder, file)| !kept(folder, file)).cloned().collect();
    Plan { fetch, remove }
}

#[cfg(test)]
mod tests {
    use super::*;

    const HOME: &str = "s0000000a";
    const WORK: &str = "s0000000b";

    fn id(key: &str, item: &str) -> String {
        server::item_id(key, item)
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
        assert_eq!(plan(&[id("s../x", "1")], &[]), Plan::default());
    }

    #[test]
    fn a_kept_song_is_fetched_once_and_then_kept() {
        // The same song in a playlist and an album.
        let wanted = [id(HOME, "1"), id(HOME, "2"), id(HOME, "1")];
        assert_eq!(plan(&wanted, &[]).fetch, [id(HOME, "1"), id(HOME, "2")]);
        let after = plan(&wanted, &[file(HOME, "1", ".flac")]);
        assert_eq!((after.fetch, after.remove), (vec![id(HOME, "2")], vec![]));
    }

    #[test]
    fn a_song_nothing_kept_holds_is_removed() {
        let disk = [file(HOME, "1", ".mp3"), file(HOME, "3", ".mp3"), file(WORK, "1", ".mp3")];
        // Another server's folder holding a name of this one is not a copy either.
        let strayed = (WORK.to_string(), format!("{}.mp3", copy_name(HOME, "1")));
        let after = plan(&[id(HOME, "1")], &[disk.as_slice(), std::slice::from_ref(&strayed)].concat());
        assert_eq!(after.fetch, Vec::<String>::new());
        assert_eq!(after.remove, [disk[1].clone(), disk[2].clone(), strayed]);
    }

    #[test]
    fn a_half_written_file_never_counts_as_a_copy() {
        let part = file(HOME, "1", PART);
        assert_eq!(copy_of(&part.1), None);
        let after = plan(&[id(HOME, "1")], std::slice::from_ref(&part));
        assert_eq!((after.fetch, after.remove), (vec![id(HOME, "1")], vec![part]));
    }
}
