//! The strict census of one watched folder: what the folder holds, and whether that is all of it. Nothing in the
//! library's `local::scan` may stand in for it: that one swallows every read error, so an unreadable folder looks like
//! an emptied one. Here the least error (a folder that will not list, a file that will not stat or read, a name that is
//! not text) makes the census incomplete, and nothing may be concluded from an incomplete census: not that a file is
//! gone, not that a folder is empty. The doubt never deletes, it only keeps.

use crate::local::is_audio;
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::fs::{self, Metadata};
use std::io::{self, Read};
use std::path::Path;
use std::time::UNIX_EPOCH;

/// A `.lrc` beside its song counts up to this size; a bigger one is not lyrics.
pub const MAX_LYRICS: u64 = 1 << 20;
/// Folders below the root: deeper is a loop or a mistake, the census says it did not see all.
const MAX_DEPTH: usize = 64;

/// One file the folder holds: audio, or a `.lrc` beside an audio file of the same name.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Entry {
    /// Under the folder, `/` between names, as on disk (the receiving side makes it safe: `names::safe_relative`).
    pub rel: String,
    pub size: u64,
    /// Nanoseconds since 1970 (negative before): any change of size or time is a change of the file.
    pub mtime: i64,
    /// `s2:` and the SHA-256 of the whole content. None for a file kept online by OneDrive (never opened).
    pub hash: Option<String>,
    /// In a subfolder the system says is on another volume (a mounted disk): where Unix says so; Windows doesn't, and
    /// its mount points and junctions are not followed at all.
    pub other_volume: bool,
    /// A cloud file not on this disk (Windows' recall attributes): listed by its name, never opened or hashed here.
    pub online_only: bool,
    /// For a `.lrc`: the audio file it sits beside. Its identity is the pair (song hash, lyrics hash), never alone.
    pub lyrics_of: Option<String>,
}

/// What one folder holds, and whether the census saw all of it.
#[derive(Debug, Default)]
pub struct Census {
    pub files: Vec<Entry>,
    pub complete: bool,
}

impl Census {
    /// The songs: lyrics files never count in the thresholds (20 files or 10 %).
    pub fn songs(&self) -> usize {
        self.files.iter().filter(|entry| entry.lyrics_of.is_none()).count()
    }
}

/// What the last census said of a file: the same size and time means the same content, no new read.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Known {
    pub size: u64,
    pub mtime: i64,
    pub hash: Option<String>,
}

/// The system's answers, replaceable so a test can refuse a folder, recall a file or move a volume.
pub struct Probe<'a> {
    pub list: &'a dyn Fn(&Path) -> io::Result<fs::ReadDir>,
    pub hash: &'a dyn Fn(&Path) -> io::Result<String>,
    pub online_only: &'a dyn Fn(&Path, &Metadata) -> bool,
    pub volume: &'a dyn Fn(&Path, &Metadata) -> Option<u64>,
}

/// `s2:` and the SHA-256 of a file's content, read in 256 KiB blocks. The prefix keeps a later hash (`b3:`) possible.
pub fn hash_file(path: &Path) -> io::Result<String> {
    let mut file = fs::File::open(path)?;
    let mut hasher = Sha256::new();
    let mut block = vec![0u8; 256 * 1024];
    loop {
        let read = file.read(&mut block)?;
        if read == 0 {
            break;
        }
        hasher.update(&block[..read]);
    }
    Ok(s2_name(&hasher.finalize()))
}

/// The name of a SHA-256 digest as the file sync says it: `s2:` and 64 lower case hex digits.
pub fn s2_name(digest: &[u8]) -> String {
    format!("s2:{}", digest.iter().map(|byte| format!("{byte:02x}")).collect::<String>())
}

/// Windows' attributes of a file that is not on the disk: recall on open, recall on data access, offline.
pub fn is_recall(attributes: u32) -> bool {
    attributes & (0x0004_0000 | 0x0040_0000 | 0x0000_1000) != 0
}

#[cfg(windows)]
pub(crate) fn recalled_online(_: &Path, meta: &Metadata) -> bool {
    use std::os::windows::fs::MetadataExt;
    is_recall(meta.file_attributes())
}

#[cfg(not(windows))]
pub(crate) fn recalled_online(_: &Path, _: &Metadata) -> bool {
    false
}

#[cfg(unix)]
fn volume_of(_: &Path, meta: &Metadata) -> Option<u64> {
    use std::os::unix::fs::MetadataExt;
    Some(meta.dev())
}

#[cfg(not(unix))]
fn volume_of(_: &Path, _: &Metadata) -> Option<u64> {
    None
}

/// The system's own answers.
pub fn real() -> Probe<'static> {
    Probe { list: &|dir| fs::read_dir(dir), hash: &hash_file, online_only: &recalled_online, volume: &volume_of }
}

/// What the system keeps in a folder that is not the user's music: bins, trash, partial files, a disk's `lost+found`, a
/// card's folders no app may read (they would leave the census incomplete for good) and every name that starts with a
/// dot (our own marker, what a Mac writes beside every file, `._Song.mp3`, and in a disk's root, a phone's trash). The
/// dot rule is the receiver's (`names::Refused::Dots`): both sides follow one rule, so the sender never lists a file the
/// receiver refuses at every exchange. `inside` is the folder's path under the root.
fn skipped(name: &str, inside: &str) -> bool {
    let name = name.to_lowercase();
    // Android's own folders, at the top of a card only: below another folder they are the user's.
    if inside.eq_ignore_ascii_case("android/") && matches!(name.as_str(), "data" | "obb") {
        return true;
    }
    name.starts_with('.') || matches!(name.as_str(), "$recycle.bin" | "system volume information" | "lost+found" | "lost.dir") || name.ends_with(".legato-part")
}

fn is_lyrics(name: &str) -> bool {
    Path::new(name).extension().is_some_and(|extension| extension.eq_ignore_ascii_case("lrc"))
}

fn stem(name: &str) -> String {
    name.rsplit_once('.').map_or(name, |(stem, _)| stem).to_lowercase()
}

/// The modification time as the census keeps it: nanoseconds since 1970. A file received is read back through this, never
/// by the sender's word (a FAT disk rounds it).
pub fn mtime_nanos(meta: &Metadata) -> Option<i64> {
    Some(match meta.modified().ok()?.duration_since(UNIX_EPOCH) {
        Ok(after) => i64::try_from(after.as_nanos()).ok()?,
        Err(before) => -i64::try_from(before.duration().as_nanos()).ok()?,
    })
}

struct Run<'a> {
    probe: &'a Probe<'a>,
    known: &'a HashMap<String, Known>,
    root_volume: Option<u64>,
    files: Vec<Entry>,
    complete: bool,
}

impl Run<'_> {
    /// One file, or None when it is no entry (a `.lrc` over `max_size`) or (the census incomplete) any of it can't be read.
    /// `meta` is the listing's own: on Windows it comes with the directory entry, no file is opened to tell it online only.
    fn entry(&mut self, path: &Path, rel: String, other_volume: bool, max_size: u64, meta: &Metadata) -> Option<Entry> {
        let Some(mtime) = mtime_nanos(meta) else { return self.doubt() };
        // Listed as a file, no file now (a folder or a link since): nothing may be concluded.
        if !meta.is_file() {
            return self.doubt();
        }
        if meta.len() > max_size {
            return None;
        }
        let online_only = (self.probe.online_only)(path, meta);
        let remembered = self.known.get(&rel).filter(|known| known.size == meta.len() && known.mtime == mtime).and_then(|known| known.hash.clone());
        let hash = match remembered {
            Some(hash) => Some(hash),
            None if online_only => None,
            None => match (self.probe.hash)(path) {
                Ok(hash) => Some(hash),
                Err(_) => return self.doubt(),
            },
        };
        Some(Entry { rel, size: meta.len(), mtime, hash, other_volume, online_only, lyrics_of: None })
    }

    fn doubt<T>(&mut self) -> Option<T> {
        self.complete = false;
        None
    }

    fn walk(&mut self, dir: &Path, prefix: &str, depth: usize, other_volume: bool) {
        if depth > MAX_DEPTH {
            self.complete = false;
            return;
        }
        let Ok(listing) = (self.probe.list)(dir) else {
            self.complete = false;
            return;
        };
        let (mut songs, mut lyrics, mut folders) = (Vec::new(), Vec::new(), Vec::new());
        for item in listing {
            let Ok(item) = item else {
                self.complete = false;
                continue;
            };
            let Ok(name) = item.file_name().into_string() else {
                self.complete = false;
                continue;
            };
            if skipped(&name, prefix) {
                continue;
            }
            let Ok(kind) = item.file_type() else {
                self.complete = false;
                continue;
            };
            // A link is no file of this folder: followed, it could lead out of it or round in a loop.
            if kind.is_symlink() {
                continue;
            }
            let rel = format!("{prefix}{name}");
            if kind.is_dir() {
                folders.push((item, rel));
            } else if kind.is_file() && (is_audio(&item.path()) || is_lyrics(&name)) {
                let Ok(meta) = item.metadata() else {
                    self.complete = false;
                    continue;
                };
                let found = (item.path(), name, rel, meta);
                if is_audio(&found.0) {
                    songs.push(found);
                } else {
                    lyrics.push(found);
                }
            }
        }
        songs.sort_by(|a, b| a.2.cmp(&b.2));
        let mut here: Vec<(String, String)> = Vec::new();
        for (path, name, rel, meta) in songs {
            if let Some(entry) = self.entry(&path, rel.clone(), other_volume, u64::MAX, &meta) {
                here.push((stem(&name), rel));
                self.files.push(entry);
            }
        }
        // A `.lrc` travels with the audio file of the same name beside it, and only then.
        for (path, name, rel, meta) in lyrics {
            let Some((_, song)) = here.iter().find(|(song_stem, _)| *song_stem == stem(&name)) else { continue };
            let song = song.clone();
            if let Some(mut entry) = self.entry(&path, rel, other_volume, MAX_LYRICS, &meta) {
                entry.lyrics_of = Some(song);
                self.files.push(entry);
            }
        }
        for (item, rel) in folders {
            let Ok(meta) = item.metadata() else {
                self.complete = false;
                continue;
            };
            let path = item.path();
            let elsewhere = other_volume || matches!((self.root_volume, (self.probe.volume)(&path, &meta)), (Some(root), Some(own)) if root != own);
            self.walk(&path, &format!("{rel}/"), depth + 1, elsewhere);
        }
    }
}

/// Every audio file under `root` (and the `.lrc` beside them), with its hash: `known` spares the read of a file whose
/// size and time are those of the last census. A root that is not there, or not a folder, is an incomplete census of
/// nothing (an unplugged drive is no emptied one).
pub fn census(root: &Path, known: &HashMap<String, Known>, probe: &Probe) -> Census {
    let meta = match fs::metadata(root) {
        Ok(meta) if meta.is_dir() => meta,
        _ => return Census { files: Vec::new(), complete: false },
    };
    let mut run = Run { probe, known, root_volume: (probe.volume)(root, &meta), files: Vec::new(), complete: true };
    run.walk(root, "", 0, false);
    run.files.sort_by(|a, b| a.rel.cmp(&b.rel));
    Census { files: run.files, complete: run.complete }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::cell::Cell;

    fn write(root: &Path, rel: &str, bytes: &[u8]) {
        let path = root.join(rel);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    fn rels(census: &Census) -> Vec<&str> {
        census.files.iter().map(|entry| entry.rel.as_str()).collect()
    }

    fn known_of(census: &Census) -> HashMap<String, Known> {
        census.files.iter().map(|entry| (entry.rel.clone(), Known { size: entry.size, mtime: entry.mtime, hash: entry.hash.clone() })).collect()
    }

    #[test]
    fn a_folder_that_reads_is_listed_whole_with_the_hash_of_each_song() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "Album/01 a.mp3", b"one");
        write(dir.path(), "b.FLAC", b"two");
        write(dir.path(), "cover.jpg", b"not music");
        let found = census(dir.path(), &HashMap::new(), &real());
        assert!(found.complete);
        assert_eq!(rels(&found), ["Album/01 a.mp3", "b.FLAC"]);
        // SHA-256 of "one", under its prefix.
        assert_eq!(found.files[0].hash.as_deref(), Some("s2:7692c3ad3540bb803c020b3aee66cd8887123234ea0c6e7143c0add73ff431ed"));
        assert_eq!(hash_file(&dir.path().join("b.FLAC")).unwrap(), found.files[1].hash.clone().unwrap());
    }

    #[test]
    fn a_root_that_is_not_there_or_not_a_folder_is_incomplete_not_empty() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.mp3", b"x");
        let gone = census(&dir.path().join("Unplugged"), &HashMap::new(), &real());
        assert_eq!((gone.files.len(), gone.complete), (0, false));
        let file = census(&dir.path().join("a.mp3"), &HashMap::new(), &real());
        assert_eq!((file.files.len(), file.complete), (0, false));
        // A folder that reads and holds nothing is complete: that one may be an emptied folder.
        let empty = tempfile::tempdir().unwrap();
        assert!(census(empty.path(), &HashMap::new(), &real()).complete);
    }

    #[test]
    fn a_refused_subfolder_makes_the_whole_root_incomplete() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "Open/a.mp3", b"x");
        write(dir.path(), "Refused/b.mp3", b"y");
        let refuse = |path: &Path| {
            if path.ends_with("Refused") { Err(io::Error::from(io::ErrorKind::PermissionDenied)) } else { fs::read_dir(path) }
        };
        let found = census(dir.path(), &HashMap::new(), &Probe { list: &refuse, ..real() });
        assert!(!found.complete);
        assert_eq!(rels(&found), ["Open/a.mp3"], "what was read is kept, nothing more is said of the rest");
    }

    #[test]
    fn a_file_that_will_not_read_makes_the_root_incomplete() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.mp3", b"x");
        write(dir.path(), "b.mp3", b"y");
        let busy = |path: &Path| if path.ends_with("b.mp3") { Err(io::Error::from(io::ErrorKind::PermissionDenied)) } else { hash_file(path) };
        let found = census(dir.path(), &HashMap::new(), &Probe { hash: &busy, ..real() });
        assert_eq!((found.complete, rels(&found)), (false, vec!["a.mp3"]));
    }

    #[test]
    fn bins_trash_partial_files_and_the_marker_are_not_the_music() {
        let dir = tempfile::tempdir().unwrap();
        for rel in ["$RECYCLE.BIN/S-1-5/a.mp3", ".Trash-1000/files/b.mp3", "Album/.trashed-1700-c.mp3", ".pending-1700-d.mp3", "e.mp3.legato-part", ".legato.id", "System Volume Information/f.mp3"] {
            write(dir.path(), rel, b"x");
        }
        write(dir.path(), "Album/real.mp3", b"y");
        let found = census(dir.path(), &HashMap::new(), &real());
        assert_eq!((found.complete, rels(&found)), (true, vec!["Album/real.mp3"]));
    }

    #[test]
    fn a_name_that_starts_with_a_dot_is_never_listed_because_the_receiver_refuses_it() {
        let dir = tempfile::tempdir().unwrap();
        for rel in ["Album/.cache.mp3", ".hidden/a.mp3", "Album/.sub/b.mp3", ".cache.mp3"] {
            write(dir.path(), rel, b"x");
        }
        write(dir.path(), "Album/real.mp3", b"y");
        let found = census(dir.path(), &HashMap::new(), &real());
        assert_eq!((found.complete, rels(&found)), (true, vec!["Album/real.mp3"]));
        // The same rule as names.rs: nothing listed is a name the receiver would refuse for its dot.
        assert!(found.files.iter().all(|entry| super::super::names::safe_relative(&entry.rel).is_ok()));
    }

    #[test]
    fn what_a_mac_a_disk_or_a_card_keeps_in_its_folders_is_not_the_music() {
        let dir = tempfile::tempdir().unwrap();
        for rel in [
            "Album/._Song.mp3",
            "lost+found/a.mp3",
            ".Trashes/501/b.mp3",
            ".Spotlight-V100/c.mp3",
            ".fseventsd/d.mp3",
            ".TemporaryItems/e.mp3",
            "LOST.DIR/f.mp3",
            "Android/data/app/g.mp3",
            "Android/obb/h.mp3",
        ] {
            write(dir.path(), rel, b"x");
        }
        // Android's own folders only at the top: below another folder they are the user's.
        write(dir.path(), "Other/Android/data/i.mp3", b"y");
        write(dir.path(), "Android/Music/j.mp3", b"z");
        write(dir.path(), "Album/real.mp3", b"w");
        let found = census(dir.path(), &HashMap::new(), &real());
        assert_eq!((found.complete, rels(&found)), (true, vec!["Album/real.mp3", "Android/Music/j.mp3", "Other/Android/data/i.mp3"]));
    }

    #[test]
    fn a_file_that_turned_into_a_folder_before_it_was_read_is_a_doubt() {
        let dir = tempfile::tempdir().unwrap();
        fs::create_dir(dir.path().join("was-a-file.mp3")).unwrap();
        let probe = real();
        let mut run = Run { probe: &probe, known: &HashMap::new(), root_volume: None, files: Vec::new(), complete: true };
        let path = dir.path().join("was-a-file.mp3");
        let meta = fs::symlink_metadata(&path).unwrap();
        assert!(run.entry(&path, "was-a-file.mp3".into(), false, u64::MAX, &meta).is_none());
        assert!(!run.complete, "not a file any more: nothing may be concluded");
    }

    #[test]
    fn a_file_whose_size_and_time_are_unchanged_is_not_read_again() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.mp3", b"one");
        let first = census(dir.path(), &HashMap::new(), &real());
        let mut known = known_of(&first);
        known.get_mut("a.mp3").unwrap().hash = Some("s2:remembered".into());
        let reads = Cell::new(0);
        let counted = |path: &Path| {
            reads.set(reads.get() + 1);
            hash_file(path)
        };
        let again = census(dir.path(), &known, &Probe { hash: &counted, ..real() });
        assert_eq!((reads.get(), again.files[0].hash.as_deref()), (0, Some("s2:remembered")));
        // Another size (the tag editor rewrites a file): read again, whatever its time.
        write(dir.path(), "a.mp3", b"longer content");
        let changed = census(dir.path(), &known, &Probe { hash: &counted, ..real() });
        assert_eq!(reads.get(), 1);
        assert_eq!(changed.files[0].hash, Some(hash_file(&dir.path().join("a.mp3")).unwrap()));
        assert_ne!(changed.files[0].hash.as_deref(), Some("s2:remembered"));
    }

    #[test]
    fn a_file_kept_online_is_listed_and_never_opened() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "cloud.mp3", b"x");
        write(dir.path(), "here.mp3", b"y");
        let online = |path: &Path, _: &Metadata| path.ends_with("cloud.mp3");
        let opened = Cell::new(Vec::new());
        let counted = |path: &Path| {
            let mut seen = opened.take();
            seen.push(path.file_name().unwrap().to_string_lossy().into_owned());
            opened.set(seen);
            hash_file(path)
        };
        let found = census(dir.path(), &HashMap::new(), &Probe { hash: &counted, online_only: &online, ..real() });
        assert_eq!(opened.take(), ["here.mp3"]);
        assert!(found.complete);
        let cloud = &found.files[0];
        assert_eq!((cloud.rel.as_str(), cloud.online_only, cloud.hash.as_deref()), ("cloud.mp3", true, None));
        // Windows' own attributes: recall on open, recall on data access, offline.
        assert!(is_recall(0x0004_0000) && is_recall(0x0040_0000) && is_recall(0x0000_1000));
        assert!(!is_recall(0x0000_0020), "an ordinary archive file");
    }

    #[test]
    fn a_subfolder_the_system_puts_on_another_volume_says_so() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "a.mp3", b"x");
        write(dir.path(), "Nas/b.mp3", b"y");
        write(dir.path(), "Nas/Deeper/c.mp3", b"z");
        let volume = |path: &Path, _: &Metadata| Some(if path.components().any(|part| part.as_os_str() == "Nas") { 2 } else { 1 });
        let found = census(dir.path(), &HashMap::new(), &Probe { volume: &volume, ..real() });
        assert_eq!(found.files.iter().map(|entry| (entry.rel.as_str(), entry.other_volume)).collect::<Vec<_>>(), [("Nas/Deeper/c.mp3", true), ("Nas/b.mp3", true), ("a.mp3", false)]);
    }

    #[test]
    fn lyrics_travel_only_beside_their_song_and_never_count_as_one() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "song.mp3", b"x");
        write(dir.path(), "song.lrc", b"[00:01.00]hello");
        write(dir.path(), "Other.LRC", b"alone");
        write(dir.path(), "Album/long.flac", b"y");
        write(dir.path(), "Album/long.lrc", &vec![b'a'; (MAX_LYRICS + 1) as usize]);
        write(dir.path(), "Album/fits.flac", b"z");
        write(dir.path(), "Album/fits.lrc", &vec![b'a'; MAX_LYRICS as usize]);
        write(dir.path(), "Elsewhere/song.lrc", b"another folder");
        let found = census(dir.path(), &HashMap::new(), &real());
        assert!(found.complete);
        assert_eq!(rels(&found), ["Album/fits.flac", "Album/fits.lrc", "Album/long.flac", "song.lrc", "song.mp3"]);
        let lrc = found.files.iter().find(|entry| entry.rel == "song.lrc").unwrap();
        assert_eq!(lrc.lyrics_of.as_deref(), Some("song.mp3"));
        assert!(lrc.hash.is_some());
        assert_eq!(found.songs(), 3, "the lyrics files are not songs");
    }

    #[cfg(unix)]
    #[test]
    fn a_link_is_not_followed() {
        let dir = tempfile::tempdir().unwrap();
        let outside = tempfile::tempdir().unwrap();
        write(outside.path(), "secret.mp3", b"x");
        write(dir.path(), "a.mp3", b"y");
        std::os::unix::fs::symlink(outside.path(), dir.path().join("Out")).unwrap();
        std::os::unix::fs::symlink(outside.path().join("secret.mp3"), dir.path().join("link.mp3")).unwrap();
        let found = census(dir.path(), &HashMap::new(), &real());
        assert_eq!((found.complete, rels(&found)), (true, vec!["a.mp3"]));
    }
}
