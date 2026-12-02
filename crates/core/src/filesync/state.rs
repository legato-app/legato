//! What the file sync remembers, in a SQLite file of its own (`filesync.db`), not in the library: a restored old library
//! would make files "that were there" look gone, the state is per machine where the library is per profile, and a
//! migration would stop a return to an older Legato for a feature that is off by default.
//!
//! A file that is lost, unreadable, foreign or newer than this version is set aside (renamed, never deleted) and a new
//! one started with no base: no pair has a base, so no deletion can follow. The doubt never deletes.

use super::census::{Census, Known};
use anyhow::{Context, Result};
use rusqlite::{Connection, OptionalExtension, params};
use std::collections::HashMap;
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

/// The connection when the file at `path` is a version-1 state that reads; None when it is anything else.
fn usable(path: &Path) -> Option<Connection> {
    let db = Connection::open(path).ok()?;
    let version: i64 = db.query_row("PRAGMA user_version", [], |row| row.get(0)).ok()?;
    let tables: i64 = db.query_row("SELECT count(*) FROM sqlite_master WHERE type = 'table' AND name IN ('folder', 'file', 'gone', 'base', 'kept', 'readded', 'part')", [], |row| row.get(0)).ok()?;
    let checked: String = db.query_row("PRAGMA quick_check", [], |row| row.get(0)).ok()?;
    (version == VERSION && tables == TABLES.len() as i64 && checked == "ok").then_some(db)
}

/// `name.aside-1`, `name.aside-2`...: the first that is free, so an earlier set-aside file is never replaced.
fn aside_path(path: &Path) -> PathBuf {
    let name = path.file_name().map(|name| name.to_string_lossy().into_owned()).unwrap_or_default();
    (1..).map(|n| path.with_file_name(format!("{name}.aside-{n}"))).find(|candidate| !candidate.exists()).unwrap_or_default()
}

impl State {
    /// The state at `path`: created when there is none, opened when it is a version-1 file that reads, else set aside
    /// (`set_aside` says where) and a new one created with no base.
    pub fn open(path: &Path) -> Result<State> {
        let mut set_aside = None;
        let existing = if path.exists() {
            let db = usable(path);
            if db.is_none() {
                let aside = aside_path(path);
                std::fs::rename(path, &aside).with_context(|| format!("setting aside {}", path.display()))?;
                set_aside = Some(aside);
            }
            db
        } else {
            None
        };
        let db = match existing {
            Some(db) => db,
            None => {
                let db = Connection::open(path).context("creating the file sync state")?;
                db.execute_batch(SCHEMA)?;
                db
            }
        };
        Ok(State { db, set_aside })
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

    fn version_of(path: &Path) -> i64 {
        Connection::open(path).unwrap().query_row("PRAGMA user_version", [], |row| row.get(0)).unwrap()
    }

    #[test]
    fn a_new_state_is_version_1_with_its_seven_tables_and_no_base() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("filesync.db");
        let state = State::open(&path).unwrap();
        assert!(state.set_aside.is_none());
        drop(state);
        assert_eq!(version_of(&path), VERSION);
        let again = State::open(&path).unwrap();
        assert!(again.set_aside.is_none(), "reopened as it was");
        let bases: i64 = again.db.query_row("SELECT count(*) FROM base", [], |row| row.get(0)).unwrap();
        assert_eq!(bases, 0);
    }

    #[test]
    fn a_state_a_version_1_wrote_still_opens_and_reads() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("filesync.db");
        Connection::open(&path).unwrap().execute_batch(include_str!("fixture_v1.sql")).unwrap();
        let state = State::open(&path).unwrap();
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
    fn a_newer_state_is_set_aside_whole_and_a_new_one_starts_with_no_base() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("filesync.db");
        Connection::open(&path).unwrap().execute_batch(&format!("{} PRAGMA user_version = 2;", include_str!("fixture_v1.sql").replace("PRAGMA user_version = 1;", ""))).unwrap();
        let state = State::open(&path).unwrap();
        let aside = state.set_aside.clone().unwrap();
        assert_eq!(aside, dir.path().join("filesync.db.aside-1"));
        assert_eq!(version_of(&aside), 2, "the newer file is untouched, a newer Legato can have it back");
        assert!(state.known(1).unwrap().is_empty());
        let bases: i64 = state.db.query_row("SELECT count(*) FROM base", [], |row| row.get(0)).unwrap();
        assert_eq!(bases, 0, "no base: no deletion can follow");
    }

    #[test]
    fn a_corrupt_or_foreign_file_is_set_aside_and_never_replaced_twice() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("filesync.db");
        std::fs::write(&path, b"this is not a database, it is a long enough text to look like a corrupt page".repeat(100)).unwrap();
        let state = State::open(&path).unwrap();
        assert_eq!(state.set_aside, Some(dir.path().join("filesync.db.aside-1")));
        assert!(std::fs::read(dir.path().join("filesync.db.aside-1")).unwrap().starts_with(b"this is not"));
        drop(state);
        // A database of someone else's (user_version 0, other tables) is no state of ours either.
        std::fs::remove_file(&path).unwrap();
        Connection::open(&path).unwrap().execute_batch("CREATE TABLE notes (x TEXT);").unwrap();
        let again = State::open(&path).unwrap();
        assert_eq!(again.set_aside, Some(dir.path().join("filesync.db.aside-2")), "the first set-aside file stays");
        assert!(std::fs::read(dir.path().join("filesync.db.aside-1")).unwrap().starts_with(b"this is not"));
    }

    #[test]
    fn a_complete_census_replaces_the_files_an_incomplete_one_only_adds() {
        let dir = tempfile::tempdir().unwrap();
        let music = tempfile::tempdir().unwrap();
        std::fs::write(music.path().join("a.mp3"), b"one").unwrap();
        std::fs::write(music.path().join("b.mp3"), b"two").unwrap();
        let mut state = State::open(&dir.path().join("filesync.db")).unwrap();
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
