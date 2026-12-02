//! What the file sync remembers, in a SQLite file of its own (`filesync.db`), not in the library: a restored old library
//! would make files "that were there" look gone, the state is per machine where the library is per profile, and a
//! migration would stop a return to an older Legato for a feature that is off by default.
//!
//! A file that is unreadable or foreign is set aside (renamed with its journal files, never deleted) and a new one started
//! with no base: no pair has a base, so no deletion can follow. A file a newer Legato wrote stays where it is, untouched
//! (`Opened::Newer`), and the file sync stays off here. The doubt never deletes.

use super::census::{Census, Known};
use anyhow::{Context, Result};
use rusqlite::{Connection, OptionalExtension, params};
use std::collections::{HashMap, HashSet};
use std::io::Read;
use std::path::{Path, PathBuf};

/// The layout this code writes and reads (`PRAGMA user_version`). The library's `SCHEMA_VERSION` is not involved.
pub const VERSION: i64 = 1;

const TABLES: [&str; 7] = ["folder", "file", "gone", "base", "kept", "readded", "part"];

const SCHEMA: &str = "
CREATE TABLE folder (id INTEGER PRIMARY KEY, path TEXT NOT NULL UNIQUE, token TEXT NOT NULL, volume TEXT);
CREATE TABLE file (folder INTEGER NOT NULL, rel TEXT NOT NULL, size INTEGER NOT NULL, mtime INTEGER NOT NULL, hash TEXT, other_volume INTEGER NOT NULL DEFAULT 0, PRIMARY KEY (folder, rel));
CREATE TABLE gone (hash TEXT PRIMARY KEY, at INTEGER NOT NULL, name TEXT);
CREATE TABLE base (peer TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (peer, hash));
CREATE TABLE kept (peer TEXT NOT NULL, hash TEXT NOT NULL, PRIMARY KEY (peer, hash));
CREATE TABLE readded (hash TEXT PRIMARY KEY);
CREATE TABLE part (hash TEXT NOT NULL, peer TEXT NOT NULL, path TEXT NOT NULL, PRIMARY KEY (hash, peer));
PRAGMA user_version = 1;
";

/// A watched folder as the state knows it. The token is renewed each time a base is validated (a later slice) and says
/// whether this folder is the one the state saw last: a restored or swapped folder carries another.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Folder {
    pub id: i64,
    pub token: String,
}

pub struct State {
    db: Connection,
    /// Where the file found at `open` was set aside, when it could not be used.
    pub set_aside: Option<PathBuf>,
}

/// What is at `path`: a state this code can use, one a newer Legato wrote, or anything else.
enum Found {
    Ready(Connection),
    Newer(i64),
    Unusable,
}

/// The first bytes of every SQLite database; `user_version` is the big-endian integer at bytes 60 to 63.
const MAGIC: &[u8; 16] = b"SQLite format 3\0";

/// The first 64 bytes of the file, when they are a SQLite header, read with plain file reads: SQLite is not opened, so
/// nothing (not even an empty `-wal` or `-shm`, which a read-only open of a WAL file leaves behind) is created beside a
/// newer state. None when the file is shorter than that or is not SQLite's.
fn header_of(path: &Path) -> Option<Vec<u8>> {
    let mut header = Vec::with_capacity(64);
    std::fs::File::open(path).ok()?.take(64).read_to_end(&mut header).ok()?;
    (header.len() == 64 && header.starts_with(MAGIC)).then_some(header)
}

/// The `user_version` in the file's own header.
fn header_version(path: &Path) -> Option<i64> {
    let header = header_of(path)?;
    Some(i64::from(i32::from_be_bytes([header[60], header[61], header[62], header[63]])))
}

/// Bytes 18 and 19 of the header, the file format's write and read versions: 1 for a rollback journal, 2 for a WAL. A
/// higher one is a format this SQLite may not open, so a newer Legato wrote it, whatever its `user_version` says.
fn future_format(path: &Path) -> bool {
    header_of(path).is_some_and(|header| header[18] > 2 || header[19] > 2)
}

fn inspect(path: &Path) -> Found {
    // A newer file is told by its header, before SQLite could touch it (a hot journal would be rolled back by a writer).
    if future_format(path) {
        // At least one above ours: the header's own number says nothing about what this one is.
        return Found::Newer(header_version(path).unwrap_or_default().max(VERSION + 1));
    }
    match header_version(path) {
        Some(version) if version > VERSION => return Found::Newer(version),
        Some(VERSION) => {}
        // Not SQLite's, too short, another version: set aside as it is. Opening it would let SQLite delete a stale
        // journal file beside it, which the set-aside keeps.
        _ => return Found::Unusable,
    }
    let ready = || -> Option<Found> {
        let db = Connection::open(path).ok()?;
        // Only a write-ahead log that was never merged can hold a newer version than the header says.
        let version: i64 = db.query_row("PRAGMA user_version", [], |row| row.get(0)).ok()?;
        if version > VERSION {
            return Some(Found::Newer(version));
        }
        let tables: i64 = db.query_row("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name IN ('folder', 'file', 'gone', 'base', 'kept', 'readded', 'part')", [], |row| row.get(0)).ok()?;
        let checked: String = db.query_row("PRAGMA quick_check", [], |row| row.get(0)).ok()?;
        (version == VERSION && tables == TABLES.len() as i64 && checked == "ok").then_some(Found::Ready(db))
    };
    ready().unwrap_or(Found::Unusable)
}

/// The files SQLite keeps beside the database: a hot journal left there would be applied to a new file of the same name.
const SIDECARS: [&str; 3] = ["-journal", "-wal", "-shm"];

/// `.aside-1`, `.aside-2`...: the first suffix free for the file and its sidecars, so an earlier set-aside file is never
/// replaced.
fn aside_suffix(path: &Path) -> String {
    let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    let taken = |n: usize| ["", "-journal", "-wal", "-shm"].iter().any(|sidecar| path.with_file_name(format!("{name}{sidecar}.aside-{n}")).exists());
    format!(".aside-{}", (1..).find(|n| !taken(*n)).unwrap_or_default())
}

/// The schema made in a new file, in one transaction: a stop half way leaves an empty file, not one with some tables and
/// no version. The next start sets either aside (there is nothing in it to lose), and `set_aside` says so.
fn create(db: &mut Connection, schema: &str) -> rusqlite::Result<()> {
    let transaction = db.transaction()?;
    transaction.execute_batch(schema)?;
    transaction.commit()
}

/// What `State::open` found.
pub enum Opened {
    Ready(State),
    /// A newer Legato wrote the file: it stays where it is, untouched, and the file sync stays off in this version.
    Newer { version: i64 },
}

impl State {
    /// The state at `path`: created when there is none, opened when it is a version-1 file that reads, left alone
    /// (`Opened::Newer`) when a newer Legato wrote it, else (corrupt, foreign) set aside with its journal files
    /// (`set_aside` says where) and a new one created with no base.
    pub fn open(path: &Path) -> Result<Opened> {
        let mut set_aside = None;
        let existing = if path.exists() {
            match inspect(path) {
                Found::Newer(version) => return Ok(Opened::Newer { version }),
                Found::Ready(db) => Some(db),
                Found::Unusable => {
                    let suffix = aside_suffix(path);
                    let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
                    for sidecar in SIDECARS {
                        let from = path.with_file_name(format!("{name}{sidecar}"));
                        if from.exists() {
                            std::fs::rename(&from, path.with_file_name(format!("{name}{sidecar}{suffix}"))).with_context(|| format!("setting aside {}", from.display()))?;
                        }
                    }
                    let aside = path.with_file_name(format!("{name}{suffix}"));
                    std::fs::rename(path, &aside).with_context(|| format!("setting aside {}", path.display()))?;
                    set_aside = Some(aside);
                    None
                }
            }
        } else {
            None
        };
        let db = match existing {
            Some(db) => db,
            None => {
                let mut db = Connection::open(path).context("creating the file sync state")?;
                create(&mut db, SCHEMA)?;
                db
            }
        };
        Ok(Opened::Ready(State { db, set_aside }))
    }

    /// The folder at `path`, new (with a token of its own) when the state has not seen it.
    pub fn folder(&self, path: &str) -> Result<Folder> {
        let found = self.db.query_row("SELECT id, token FROM folder WHERE path = ?1", [path], |row| Ok(Folder { id: row.get(0)?, token: row.get(1)? })).optional()?;
        if let Some(folder) = found {
            return Ok(folder);
        }
        let token = crate::random::hex(16);
        self.db.execute("INSERT INTO folder (path, token) VALUES (?1, ?2)", params![path, token])?;
        Ok(Folder { id: self.db.last_insert_rowid(), token })
    }

    /// What the last census of the folder said of each file, by its path under it.
    pub fn known(&self, folder: i64) -> Result<HashMap<String, Known>> {
        let mut statement = self.db.prepare("SELECT rel, size, mtime, hash FROM file WHERE folder = ?1")?;
        let rows = statement.query_map([folder], |row| Ok((row.get::<_, String>(0)?, Known { size: row.get::<_, i64>(1)? as u64, mtime: row.get(2)?, hash: row.get(3)? })))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// One file received and placed: it is the folder's file now, as the disk says it (never the sender's size or time).
    pub fn record_file(&self, folder: i64, rel: &str, size: u64, mtime: i64, hash: &str) -> Result<()> {
        self.db.execute("INSERT OR REPLACE INTO file (folder, rel, size, mtime, hash, other_volume) VALUES (?1, ?2, ?3, ?4, ?5, 0)", params![folder, rel, size as i64, mtime, hash])?;
        Ok(())
    }

    /// The hashes of the folder's files, as the last census and the files received say.
    pub fn hashes(&self, folder: i64) -> Result<HashSet<String>> {
        let mut statement = self.db.prepare("SELECT hash FROM file WHERE folder = ?1 AND hash IS NOT NULL")?;
        let rows = statement.query_map([folder], |row| row.get::<_, String>(0))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    /// Where the part of `hash` received from `peer` waits (under the folder, `/` between names), so that a restart goes
    /// on from it.
    pub fn part(&self, hash: &str, peer: &str) -> Result<Option<String>> {
        Ok(self.db.query_row("SELECT path FROM part WHERE hash = ?1 AND peer = ?2", [hash, peer], |row| row.get(0)).optional()?)
    }

    /// Every part waiting for `peer`: its hash and its name.
    pub fn parts_of(&self, peer: &str) -> Result<Vec<(String, String)>> {
        let mut statement = self.db.prepare("SELECT hash, path FROM part WHERE peer = ?1")?;
        let rows = statement.query_map([peer], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)))?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn set_part(&self, hash: &str, peer: &str, path: &str) -> Result<()> {
        self.db.execute("INSERT OR REPLACE INTO part (hash, peer, path) VALUES (?1, ?2, ?3)", [hash, peer, path])?;
        Ok(())
    }

    pub fn clear_part(&self, hash: &str, peer: &str) -> Result<()> {
        self.db.execute("DELETE FROM part WHERE hash = ?1 AND peer = ?2", [hash, peer])?;
        Ok(())
    }

    /// The census as the folder's files. Complete: they replace what was kept (a file it no longer lists is gone from
    /// the list). Incomplete: they are added to it and nothing is taken away, for nothing may be concluded from it.
    pub fn store(&mut self, folder: i64, census: &Census) -> Result<()> {
        let tx = self.db.transaction()?;
        if census.complete {
            tx.execute("DELETE FROM file WHERE folder = ?1", [folder])?;
        }
        for entry in &census.files {
            tx.execute(
                "INSERT OR REPLACE INTO file (folder, rel, size, mtime, hash, other_volume) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![folder, entry.rel, entry.size as i64, entry.mtime, entry.hash, entry.other_volume],
            )?;
        }
        Ok(tx.commit()?)
    }
}

#[cfg(test)]
mod tests {
    use super::super::census::{Entry, census, real};
    use super::*;
    use sha2::{Digest, Sha256};

    const FIXTURE: &str = include_str!("fixture_v1.sql");

    fn version_of(path: &Path) -> i64 {
        Connection::open(path).unwrap().query_row("PRAGMA user_version", [], |row| row.get(0)).unwrap()
    }

    /// The state at `path`, which must be usable.
    fn ready(path: &Path) -> State {
        match State::open(path).unwrap() {
            Opened::Ready(state) => state,
            Opened::Newer { .. } => panic!("a newer file"),
        }
    }

    #[test]
    fn the_v1_fixture_is_frozen() {
        // A later version adds its own fixture; this one never changes (line ends aside).
        let text: String = FIXTURE.chars().filter(|c| *c != '\r').collect();
        let hash: String = Sha256::digest(text.as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect();
        assert_eq!(hash, "b389e5db25879c2f9a3e6fcefecbeef0236e5b664deb2c390651a2f9294d6370");
    }

    #[test]
    fn a_new_state_is_version_1_with_its_seven_tables_and_no_base() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("filesync.db");
        let state = ready(&path);
        assert!(state.set_aside.is_none());
        drop(state);
        assert_eq!(version_of(&path), VERSION);
        let again = ready(&path);
        assert!(again.set_aside.is_none(), "reopened as it was");
        let bases: i64 = again.db.query_row("SELECT count(*) FROM base", [], |row| row.get(0)).unwrap();
        assert_eq!(bases, 0);
    }

    #[test]
    fn a_state_a_version_1_wrote_still_opens_and_reads() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("filesync.db");
        Connection::open(&path).unwrap().execute_batch(FIXTURE).unwrap();
        let state = ready(&path);
        assert!(state.set_aside.is_none(), "kept, not set aside");
        let folder = state.folder("C:/Music").unwrap();
        assert_eq!(folder, Folder { id: 1, token: "00112233445566778899aabbccddeeff".into() });
        let known = state.known(1).unwrap();
        assert_eq!(known.len(), 2);
        assert_eq!(known["Album/01 a.mp3"], Known { size: 3, mtime: 1_700_000_000_000_000_000, hash: Some("s2:7692c3ad3540bb803c020b3aee66cd8887123234ea0c6e7143c0add73ff431ed".into()) });
        assert_eq!(known["cloud.mp3"].hash, None);
        let kept: String = state.db.query_row("SELECT hash FROM kept WHERE peer = 'peer-1'", [], |row| row.get(0)).unwrap();
        assert_eq!(kept, "s2:bb");
    }

    #[test]
    fn a_state_a_newer_legato_wrote_stays_where_it_is_untouched_and_the_sync_stays_off() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("filesync.db");
        Connection::open(&path).unwrap().execute_batch(&format!("{} PRAGMA user_version = 2;", FIXTURE.replace("PRAGMA user_version = 1;", ""))).unwrap();
        let before = std::fs::read(&path).unwrap();
        assert!(matches!(State::open(&path).unwrap(), Opened::Newer { version: 2 }));
        assert_eq!(std::fs::read(&path).unwrap(), before, "not rewritten, not renamed: the newer Legato finds its own state");
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1, "nothing set aside, nothing created");
    }

    #[test]
    fn a_newer_state_in_wal_mode_is_not_even_opened_so_no_wal_or_shm_appears_beside_it() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("filesync.db");
        {
            let db = Connection::open(&path).unwrap();
            db.query_row("PRAGMA journal_mode = WAL", [], |row| row.get::<_, String>(0)).unwrap();
            db.execute_batch(&format!("{} PRAGMA user_version = 7;", FIXTURE.replace("PRAGMA user_version = 1;", ""))).unwrap();
        }
        // Closed cleanly, the last connection leaves the database alone in its folder.
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        let before = std::fs::read(&path).unwrap();
        assert!(matches!(State::open(&path).unwrap(), Opened::Newer { version: 7 }));
        assert_eq!(std::fs::read(&path).unwrap(), before);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1, "no -wal, no -shm: SQLite never opened it");
    }

    #[test]
    fn a_newer_version_that_only_an_unmerged_wal_holds_is_still_newer_and_keeps_its_data() {
        // A newer Legato in WAL mode moved the state to v2 and died before any checkpoint: the header still says 1.
        let live = tempfile::tempdir().unwrap();
        let held = Connection::open(live.path().join("filesync.db")).unwrap();
        held.query_row("PRAGMA journal_mode = WAL", [], |row| row.get::<_, String>(0)).unwrap();
        held.execute_batch(FIXTURE).unwrap();
        held.execute_batch("PRAGMA wal_checkpoint(TRUNCATE); PRAGMA wal_autocheckpoint = 0;").unwrap();
        held.execute_batch("PRAGMA user_version = 2; CREATE TABLE added_in_v2 (x);").unwrap();
        // The crash: the files copied as they are while the writer still holds them.
        let crashed = tempfile::tempdir().unwrap();
        for name in ["filesync.db", "filesync.db-wal"] {
            std::fs::copy(live.path().join(name), crashed.path().join(name)).unwrap();
        }
        drop(held);
        let copy = crashed.path().join("filesync.db");
        assert_eq!(header_version(&copy), Some(1), "the header does not know");
        assert!(std::fs::metadata(crashed.path().join("filesync.db-wal")).unwrap().len() > 0);
        assert!(matches!(State::open(&copy).unwrap(), Opened::Newer { version: 2 }), "told newer, not set aside");
        assert!(!crashed.path().join("filesync.db.aside-1").exists());
        // Nothing of the newer version is lost: it is all there when it comes back.
        let reopened = Connection::open(&copy).unwrap();
        let version: i64 = reopened.query_row("PRAGMA user_version", [], |row| row.get(0)).unwrap();
        let added: i64 = reopened.query_row("SELECT count(*) FROM sqlite_master WHERE name = 'added_in_v2'", [], |row| row.get(0)).unwrap();
        assert_eq!((version, added), (2, 1));
    }

    #[test]
    fn a_file_format_a_future_sqlite_wrote_is_newer_not_set_aside() {
        // Bytes 18 and 19 of the header: a write and a read version above 2 are a format this SQLite cannot open.
        for place in [18, 19] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("filesync.db");
            Connection::open(&path).unwrap().execute_batch(FIXTURE).unwrap();
            let mut bytes = std::fs::read(&path).unwrap();
            bytes[place] = 3;
            std::fs::write(&path, &bytes).unwrap();
            let Opened::Newer { version } = State::open(&path).unwrap() else { panic!("byte {place}: not told newer") };
            assert!(version > VERSION, "a version above ours, as the header's own number is not");
            assert_eq!(std::fs::read(&path).unwrap(), bytes, "left as it is");
            assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        }
    }

    #[test]
    fn the_schema_is_made_whole_or_not_at_all() {
        let mut db = Connection::open_in_memory().unwrap();
        // The last statement fails: nothing before it stays, not even the version.
        assert!(create(&mut db, "CREATE TABLE a (x); PRAGMA user_version = 1; CREATE TABLE a (x);").is_err());
        let tables: i64 = db.query_row("SELECT count(*) FROM sqlite_master", [], |row| row.get(0)).unwrap();
        let version: i64 = db.query_row("PRAGMA user_version", [], |row| row.get(0)).unwrap();
        assert_eq!((tables, version), (0, 0));
        create(&mut db, SCHEMA).unwrap();
        let tables: i64 = db.query_row("SELECT count(*) FROM sqlite_master WHERE type = 'table'", [], |row| row.get(0)).unwrap();
        assert_eq!(tables, TABLES.len() as i64);
    }

    #[test]
    fn a_received_file_and_its_part_are_remembered_for_a_restart() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("filesync.db");
        let state = ready(&path);
        let folder = state.folder("music").unwrap();
        state.record_file(folder.id, "Album/01.mp3", 5, 1_700_000_000_000_000_001, "s2:aa").unwrap();
        state.set_part("s2:bb", "peer", "Album/02.mp3.legato-part").unwrap();
        drop(state);
        // A restart: the same state file, opened again.
        let state = ready(&path);
        assert_eq!(state.known(folder.id).unwrap()["Album/01.mp3"], Known { size: 5, mtime: 1_700_000_000_000_000_001, hash: Some("s2:aa".into()) });
        assert_eq!(state.hashes(folder.id).unwrap(), HashSet::from(["s2:aa".to_string()]));
        assert_eq!(state.part("s2:bb", "peer").unwrap().as_deref(), Some("Album/02.mp3.legato-part"));
        assert_eq!(state.part("s2:bb", "other").unwrap(), None, "a part is of the device it comes from");
        state.clear_part("s2:bb", "peer").unwrap();
        assert_eq!(state.part("s2:bb", "peer").unwrap(), None);
    }

    #[test]
    fn a_header_too_short_or_not_sqlites_is_unusable_as_before() {
        for (label, bytes) in [("empty", Vec::new()), ("short", b"SQLite format 3\0".to_vec()), ("garbage", vec![0xAB; 4096])] {
            let dir = tempfile::tempdir().unwrap();
            let path = dir.path().join("filesync.db");
            std::fs::write(&path, &bytes).unwrap();
            let state = ready(&path);
            assert_eq!(state.set_aside, Some(dir.path().join("filesync.db.aside-1")), "{label}");
            assert_eq!(std::fs::read(dir.path().join("filesync.db.aside-1")).unwrap(), bytes, "{label}");
        }
    }

    #[test]
    fn a_corrupt_or_foreign_file_is_set_aside_and_never_replaced_twice() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("filesync.db");
        std::fs::write(&path, b"this is not a database, it is a long enough text to look like a corrupt page".repeat(100)).unwrap();
        let state = ready(&path);
        assert_eq!(state.set_aside, Some(dir.path().join("filesync.db.aside-1")));
        assert!(std::fs::read(dir.path().join("filesync.db.aside-1")).unwrap().starts_with(b"this is not"));
        assert!(state.known(1).unwrap().is_empty());
        drop(state);
        // A database of someone else's (user_version 0, other tables) is no state of ours either.
        std::fs::remove_file(&path).unwrap();
        Connection::open(&path).unwrap().execute_batch("CREATE TABLE notes (x TEXT);").unwrap();
        let again = ready(&path);
        assert_eq!(again.set_aside, Some(dir.path().join("filesync.db.aside-2")), "the first set-aside file stays");
        assert!(std::fs::read(dir.path().join("filesync.db.aside-1")).unwrap().starts_with(b"this is not"));
    }

    #[test]
    fn a_file_set_aside_takes_its_journal_with_it() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("filesync.db");
        std::fs::write(&path, b"not a database at all, just enough text".repeat(60)).unwrap();
        // A hot journal left beside it would be applied to the new file of the same name.
        for sidecar in ["-journal", "-wal", "-shm"] {
            std::fs::write(dir.path().join(format!("filesync.db{sidecar}")), sidecar).unwrap();
        }
        let state = ready(&path);
        assert!(state.set_aside.is_some());
        for sidecar in ["-journal", "-wal", "-shm"] {
            assert!(!dir.path().join(format!("filesync.db{sidecar}")).exists(), "{sidecar} left in place");
            assert_eq!(std::fs::read(dir.path().join(format!("filesync.db{sidecar}.aside-1"))).unwrap(), sidecar.as_bytes());
        }
    }

    #[test]
    fn a_complete_census_replaces_the_files_an_incomplete_one_only_adds() {
        let dir = tempfile::tempdir().unwrap();
        let music = tempfile::tempdir().unwrap();
        std::fs::write(music.path().join("a.mp3"), b"one").unwrap();
        std::fs::write(music.path().join("b.mp3"), b"two").unwrap();
        let mut state = ready(&dir.path().join("filesync.db"));
        let folder = state.folder("music").unwrap();
        assert_eq!(state.folder("music").unwrap(), folder, "the same folder keeps its token");
        assert_ne!(state.folder("other").unwrap().token, folder.token);
        state.store(folder.id, &census(music.path(), &state.known(folder.id).unwrap(), &real())).unwrap();
        assert_eq!(state.known(folder.id).unwrap().len(), 2);
        // b.mp3 leaves and the census is complete: the state forgets it. Its trace as gone is a later rule's.
        std::fs::remove_file(music.path().join("b.mp3")).unwrap();
        state.store(folder.id, &census(music.path(), &state.known(folder.id).unwrap(), &real())).unwrap();
        assert_eq!(state.known(folder.id).unwrap().keys().collect::<Vec<_>>(), ["a.mp3"]);
        // A census that saw only some of it takes nothing away.
        let partial = Census { files: vec![Entry { rel: "c.mp3".into(), size: 1, mtime: 2, hash: Some("s2:cc".into()), other_volume: false, online_only: false, lyrics_of: None }], complete: false };
        state.store(folder.id, &partial).unwrap();
        let mut names: Vec<_> = state.known(folder.id).unwrap().into_keys().collect();
        names.sort();
        assert_eq!(names, ["a.mp3", "c.mp3"]);
    }
}
