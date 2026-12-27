//! Playlists: listed, each one's songs, local and server ones replaced, edits, removals, likes kept.

use super::tracks::Scan;
use super::*;
use std::path::{Path, PathBuf};

const READ_ONLY: &str = "Imported playlist: edit it in its service, or duplicate it";
/// Said in the user's language by `ui/src/shared/errors.ts`.
const ROWS_MOVED: &str = "This playlist has just changed: nothing was removed";

/// Refusals after which a song is no longer sent (it stays in the playlist here).
const PUSH_TRIES: i64 = 10;

/// The name the list of your likes is made with, as YouTube Music calls its own.
const LIKED: &str = "Liked Music";

/// Library settings row, this device's own: which of your lists holds your likes, by its `source_id`. Null: none yet.
const OWN_LIKES: &str = "own_likes";

/// What `remove_from_imported` took out: each place the song held, and its "added here" mark as (when, sent).
#[derive(Debug)]
pub struct Removed {
    playlist_id: i64,
    track_id: i64,
    positions: Vec<usize>,
    mark: Option<(i64, i64)>,
}

impl Library {
    pub fn playlists(&self) -> Result<Vec<LibraryPlaylist>> {
        self.playlist_rows(None)
    }

    /// All playlists or `only` these ids (JSON array), in the sidebar's order.
    pub(super) fn playlist_rows(&self, only: Option<&str>) -> Result<Vec<LibraryPlaylist>> {
        let filter = if only.is_some() { "WHERE p.id IN (SELECT value FROM json_each(?1))" } else { "" };
        let mut stmt = self.db.prepare_cached(&format!(
            "SELECT p.id, p.source, p.source_id, p.name, COUNT(pt.track_id), p.custom, p.newest_first, p.order_manual,
               (SELECT group_concat(track_id) FROM (SELECT track_id FROM playlist_added WHERE playlist_id = p.id AND sent = 0 ORDER BY at, track_id)),
               p.custom = 1 AND p.name = '{LIKED}' AND p.source_id IS (SELECT json_extract(value, '$') FROM settings WHERE key = '{OWN_LIKES}')
             FROM playlists p LEFT JOIN playlist_tracks pt ON pt.playlist_id = p.id {filter}
             GROUP BY p.id ORDER BY p.name COLLATE NOCASE, p.id"
        ))?;
        let rows = stmt.query_map(rusqlite::params_from_iter(only), |r| {
            let source: String = r.get(1)?;
            let source: Source = serde_json::from_value(source.into()).map_err(|e| rusqlite::Error::ToSqlConversionFailure(e.into()))?;
            let source_id: String = r.get(2)?;
            Ok(LibraryPlaylist {
                id: r.get(0)?,
                source,
                newest_first: r.get::<_, Option<bool>>(6)?.unwrap_or_else(|| default_newest_first(source)),
                order_manual: r.get(7)?,
                source_id,
                name: r.get(3)?,
                track_count: r.get(4)?,
                custom: r.get(5)?,
                likes: r.get(9)?,
                added: r.get::<_, Option<String>>(8)?.map(|s| s.split(',').filter_map(|t| t.parse().ok()).collect()),
            })
        })?;
        Ok(rows.collect::<rusqlite::Result<_>>()?)
    }

    pub fn playlist_tracks(&self, playlist_id: i64) -> Result<Vec<LibraryTrack>> {
        let mut stmt = self.db.prepare_cached(&format!(
            "SELECT {TRACK_COLS}, (SELECT json_group_object(source, source_id) FROM track_ids WHERE track_id = t.id)
             FROM playlist_tracks pt JOIN tracks t ON t.id = pt.track_id
             WHERE pt.playlist_id = ?1 ORDER BY pt.position"
        ))?;
        let rows: Vec<LibraryTrack> = stmt.query_map([playlist_id], to_track)?.collect::<rusqlite::Result<_>>()?;
        // Judged among its channels only: a playlist opens in time with its own size, not the library's.
        let group = ids_json(self.channel_members(&rows.iter().map(|t| channel(&t.track.artist)).collect())?);
        self.judged(rows, Some(&group))
    }

    /// Takes one id off the song that has it; that song's row, if any.
    fn unlink_id(&self, source: Source, source_id: &str) -> Result<Option<i64>> {
        let row = self.db.prepare_cached("DELETE FROM track_ids WHERE source = ?1 AND source_id = ?2 RETURNING track_id")?.query_row(params![source.as_str(), source_id], |row| row.get(0)).optional()?;
        Ok(row)
    }

    /// Among `rows` (the songs that just lost an id or a list), those left with no source go; one still in a playlist
    /// stays (FK), hidden from the library until a source returns. Only these: a row that came with no id at all (another
    /// PC's file song, synced with its listens) is not this scan's to take. Dec 2026: every phone scan took such rows and
    /// their listens, the next sync brought both back, told each time.
    fn drop_rows_left_sourceless(&self, rows: &[i64]) -> Result<()> {
        if rows.is_empty() {
            return Ok(());
        }
        self.db.execute(
            "DELETE FROM tracks WHERE id IN (SELECT value FROM json_each(?1)) AND id NOT IN (SELECT track_id FROM track_ids) AND id NOT IN (SELECT track_id FROM playlist_tracks)",
            [ids_json(rows.iter().copied())],
        )?;
        Ok(())
    }

    /// Local files mirror a fresh scan: upsert all (links to known tracks), drop vanished paths and orphan rows.
    pub fn replace_local(&self, songs: &[LocalSong]) -> Result<usize> {
        self.replace_local_keeping(songs, &[])
    }

    /// `replace_local`, but the files under `unread` folders (`local::Scanned`) stay: a folder the scan could not read
    /// (an unplugged drive, a refused subfolder) isn't empty, and its songs' plays, ratings and bookmarks would go with them.
    pub fn replace_local_keeping(&self, songs: &[LocalSong], unread: &[PathBuf]) -> Result<usize> {
        self.tx(|| {
            let songs: Vec<&LocalSong> = songs.iter().filter(|s| !self.is_removed(&s.track).unwrap_or(false)).collect();
            let keep: BTreeSet<&str> = songs.iter().filter_map(|s| s.track.ids.get(&Source::Local).map(String::as_str)).collect();
            let artists = self.credited_artist_keys()?;
            let scan = Scan { kept: keep.clone(), artists: &artists };
            for s in &songs {
                let id = self.upsert_file(&s.track, &scan)?;
                self.set_genre_year(id, s.genre.as_deref(), s.year)?;
                self.set_tempo_key(id, s.bpm, s.key.as_deref())?;
                self.set_chapters(id, s.chapters)?;
            }
            let old: Vec<String> = {
                let mut stmt = self.db.prepare("SELECT source_id FROM track_ids WHERE source = 'local'")?;
                stmt.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?
            };
            // By path components: `C:/Music2` is not under `C:/Music`.
            let unread_here = |path: &String| unread.iter().any(|folder| Path::new(path).starts_with(folder));
            let mut losing = Vec::new();
            for p in old.iter().filter(|p| !keep.contains(p.as_str()) && !unread_here(p)) {
                losing.extend(self.unlink_id(Source::Local, p)?);
            }
            self.drop_rows_left_sourceless(&losing)?;
            Ok(keep.len())
        })
    }

    /// The songs kept because their folder is `empty` (`local::mirror`) that have a file elsewhere too: moved there, the old
    /// path goes. Back with its drive, a second copy is found again.
    pub(crate) fn forget_moved_files(&self, empty: &HashSet<PathBuf>) -> Result<()> {
        if empty.is_empty() {
            return Ok(());
        }
        let (kept, elsewhere): (Vec<_>, Vec<_>) = self.local_files()?.into_iter().partition(|(_, file, _)| Path::new(file).ancestors().any(|folder| empty.contains(folder)));
        let elsewhere: HashSet<i64> = elsewhere.into_iter().map(|(song, ..)| song).collect();
        for (_, file, _) in kept.iter().filter(|(song, ..)| elsewhere.contains(song)) {
            self.unlink_id(Source::Local, file)?;
        }
        Ok(())
    }

    /// This server's songs are here, whichever PC's sync brought them.
    pub fn has_server_songs(&self, key: &str) -> Result<bool> {
        let prefix = format!("{key}:");
        Ok(self.db.query_row("SELECT EXISTS (SELECT 1 FROM track_ids WHERE source = 'server' AND substr(source_id, 1, ?2) = ?1)", params![prefix, prefix.len() as i64], |row| row.get(0))?)
    }

    /// A server's songs mirror its latest sync (`server.rs`): upsert all in one write (links to the same songs from other
    /// sources), drop this server's ids it no longer has, then rows left with no source and no playlist. Other servers'
    /// ids stay. `whole` false (some albums failed to come): upsert only, nothing dropped (a song missing from a partial
    /// read isn't gone, and its plays, ratings and bookmarks would go with its row). Returns this server's songs here.
    pub fn replace_server(&self, key: &str, tracks: &[Track], whole: bool) -> Result<usize> {
        let prefix = format!("{key}:");
        self.tx(|| {
            let tracks: Vec<&Track> = tracks.iter().filter(|t| !self.is_removed(t).unwrap_or(false)).collect();
            let keep: BTreeSet<&str> = tracks.iter().filter_map(|t| t.ids.get(&Source::Server).map(String::as_str)).filter(|id| id.starts_with(&prefix)).collect();
            for t in &tracks {
                self.upsert_track(t)?;
            }
            let old: Vec<String> = {
                let mut stmt = self.db.prepare("SELECT source_id FROM track_ids WHERE source = 'server' AND substr(source_id, 1, ?2) = ?1")?;
                stmt.query_map(params![prefix, prefix.len() as i64], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?
            };
            if !whole {
                return Ok(old.len());
            }
            let mut losing = Vec::new();
            for id in old.iter().filter(|id| !keep.contains(id.as_str())) {
                losing.extend(self.unlink_id(Source::Server, id)?);
            }
            self.drop_rows_left_sourceless(&losing)?;
            Ok(keep.len())
        })
    }

    /// A server's imported playlists that it no longer has (`keep` = its playlists' library ids now) go, rows left
    /// without a source with them. Signed out: `keep` empty, every one goes.
    pub fn drop_server_playlists(&self, key: &str, keep: &[String]) -> Result<()> {
        let prefix = format!("{key}:");
        self.tx(|| {
            let mine: Vec<(i64, String)> = {
                let mut stmt = self.db.prepare("SELECT id, source_id FROM playlists WHERE source = 'server' AND custom = 0 AND substr(source_id, 1, ?2) = ?1")?;
                stmt.query_map(params![prefix, prefix.len() as i64], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?
            };
            let mut released = Vec::new();
            for (id, sid) in mine.iter().filter(|(_, sid)| !keep.contains(sid)) {
                released.extend(self.db.prepare_cached("SELECT track_id FROM playlist_tracks WHERE playlist_id = ?1")?.query_map([id], |row| row.get::<_, i64>(0))?.collect::<rusqlite::Result<Vec<_>>>()?);
                self.db.execute("DELETE FROM playlists WHERE id = ?1", [id])?;
                self.gone("playlist", &format!("server:{sid}"))?;
            }
            self.drop_rows_left_sourceless(&released)?;
            Ok(())
        })
    }

    /// Apply edit; returns new playlist id for Create / Duplicate.
    pub fn edit_playlist(&self, edit: PlaylistEdit) -> Result<Option<i64>> {
        self.tx(|| {
            Ok(match edit {
                PlaylistEdit::Create { name } => Some(self.new_custom(&name)?),
                PlaylistEdit::Rename { id, name } => {
                    self.ensure_custom(id)?;
                    self.db.execute("UPDATE playlists SET name = ?1 WHERE id = ?2", params![clean_name(&name)?, id])?;
                    self.touch(id)?;
                    None
                }
                PlaylistEdit::Delete { id } => {
                    self.ensure_custom(id)?;
                    let key: String = self.db.query_row("SELECT source || ':' || source_id FROM playlists WHERE id = ?1", [id], |r| r.get(0))?;
                    self.db.execute("DELETE FROM playlists WHERE id = ?1", [id])?;
                    self.gone("playlist", &key)?;
                    None
                }
                PlaylistEdit::Add { id, track_ids } => {
                    if self.is_custom(id)? {
                        self.add_at_newest_end(id, &track_ids)?;
                    } else {
                        self.add_here(id, &track_ids)?;
                    }
                    None
                }
                PlaylistEdit::Like { track_ids } => Some(self.keep_in_own_likes(&track_ids)?),
                PlaylistEdit::RemoveMany { id, rows } => {
                    self.ensure_custom(id)?;
                    let now = self.playlist_track_ids(id)?;
                    anyhow::ensure!(rows.iter().all(|(position, track_id)| now.get(*position) == Some(track_id)), ROWS_MOVED);
                    for (_, track_id) in &rows {
                        self.clear_pending_push(id, *track_id)?;
                    }
                    let gone: BTreeSet<usize> = rows.into_iter().map(|(position, _)| position).collect();
                    self.rewrite(id, |ids| *ids = ids.iter().enumerate().filter(|(position, _)| !gone.contains(position)).map(|(_, track_id)| *track_id).collect())?;
                    None
                }
                PlaylistEdit::PutBack { id, rows } => {
                    self.ensure_custom(id)?;
                    // Since its Undo was offered, a song merged into another comes back as that one, unless the list has it
                    // (as `absorb` does); one that left the library is passed over. The next ones a row up for each missing.
                    let merged: std::collections::HashMap<i64, i64> = self.merged_ids()?.into_iter().collect();
                    let mut held: BTreeSet<i64> = self.playlist_track_ids(id)?.into_iter().collect();
                    held.extend(rows.iter().map(|(_, track_id)| *track_id));
                    let mut missing = 0;
                    let mut back = Vec::with_capacity(rows.len());
                    for (position, track_id) in rows {
                        let track_id = merged.get(&track_id).copied().filter(|kept| !held.contains(kept)).unwrap_or(track_id);
                        if self.db.prepare_cached("SELECT 1 FROM tracks WHERE id = ?1")?.exists([track_id])? {
                            back.push((position.saturating_sub(missing), track_id));
                        } else {
                            missing += 1;
                        }
                    }
                    self.rewrite(id, |ids| {
                        for (position, track_id) in back {
                            ids.insert(position.min(ids.len()), track_id);
                        }
                    })?;
                    None
                }
                PlaylistEdit::RemoveTrack { id, track_id } => {
                    if !self.is_custom(id)? {
                        self.drop_added(id, track_id)?;
                    }
                    self.clear_pending_push(id, track_id)?;
                    self.rewrite(id, |ids| ids.retain(|t| *t != track_id))?;
                    None
                }
                PlaylistEdit::Move { id, from, to } => {
                    self.ensure_custom(id)?;
                    self.rewrite(id, |ids| {
                        if from < ids.len() && to < ids.len() {
                            let t = ids.remove(from);
                            ids.insert(to, t);
                        }
                    })?;
                    None
                }
                PlaylistEdit::SetOrder { id, newest_first } => {
                    let before = self.order_of(id)?.0;
                    self.db.execute("UPDATE playlists SET newest_first = ?1, order_manual = ?2 WHERE id = ?3", params![newest_first, newest_first.is_some(), id])?;
                    self.touch(id)?;
                    if self.order_of(id)?.0 != before {
                        self.rerank(&[id])?;
                    }
                    None
                }
                PlaylistEdit::Duplicate { id, name } => {
                    let ids = self.playlist_track_ids(id)?;
                    let newest_first = self.order_of(id)?.0;
                    let copy = self.new_custom(&name)?;
                    // Dec 2026: the copy of a newest-first list sorted by date the wrong way round.
                    self.db.execute("UPDATE playlists SET newest_first = ?1 WHERE id = ?2", params![newest_first, copy])?;
                    self.rewrite(copy, |v| *v = ids)?;
                    Some(copy)
                }
            })
        })
    }

    /// A track's ids on one service (a song can have several uploads on YouTube).
    pub fn source_ids(&self, track_id: i64, source: Source) -> Result<Vec<String>> {
        let mut stmt = self.db.prepare_cached("SELECT source_id FROM track_ids WHERE track_id = ?1 AND source = ?2")?;
        Ok(stmt.query_map(params![track_id, source.as_str()], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?)
    }

    /// Imported playlist mirror after the service dropped a song (custom ones: `edit_playlist`).
    /// An imported playlist renamed here (a music server's that takes edits: the caller sends it there): its old name,
    /// to put back if the server refuses. Custom playlists go through `edit_playlist`.
    pub fn rename_imported(&self, id: i64, name: &str) -> Result<String> {
        let name = clean_name(name)?;
        self.tx(|| {
            anyhow::ensure!(!self.is_custom(id)?, "Not an imported playlist");
            let old: String = self.db.query_row("SELECT name FROM playlists WHERE id = ?1", [id], |r| r.get(0))?;
            self.db.execute("UPDATE playlists SET name = ?1 WHERE id = ?2", params![name, id])?;
            self.touch(id)?;
            Ok(old)
        })
    }

    /// A song out of an imported playlist here, with its marks: nothing brings it back but the service's own list, or
    /// `put_back_imported` with what this returns.
    pub fn remove_from_imported(&self, id: i64, track_id: i64) -> Result<Removed> {
        self.tx(|| {
            let positions = self.playlist_track_ids(id)?.iter().enumerate().filter(|(_, t)| **t == track_id).map(|(position, _)| position).collect();
            let mark = self
                .db
                .query_row("DELETE FROM playlist_added WHERE playlist_id = ?1 AND track_id = ?2 RETURNING at, sent", params![id, track_id], |row| Ok((row.get(0)?, row.get(1)?)))
                .optional()?;
            self.clear_pending_push(id, track_id)?;
            self.rewrite(id, |ids| ids.retain(|t| *t != track_id))?;
            Ok(Removed { playlist_id: id, track_id, positions, mark })
        })
    }

    /// The service refused the removal: the song where it was, marked as it was.
    pub fn put_back_imported(&self, removed: &Removed) -> Result<()> {
        let Removed { playlist_id, track_id, positions, mark } = removed;
        self.tx(|| {
            if let Some((at, sent)) = mark {
                self.db.execute("INSERT OR IGNORE INTO playlist_added (playlist_id, track_id, at, sent) VALUES (?1, ?2, ?3, ?4)", params![playlist_id, track_id, at, sent])?;
            }
            self.rewrite(*playlist_id, |ids| {
                // A sync may have brought it back meanwhile: the service's places hold.
                if !ids.contains(track_id) {
                    // Ascending: each lands where it was.
                    for position in positions {
                        ids.insert((*position).min(ids.len()), *track_id);
                    }
                }
            })
        })
    }

    /// Songs added here and sent to the playlist's service: in it here at once, at the newest end until the service
    /// holds them (`place_held`).
    pub fn add_sent_songs(&self, id: i64, track_ids: &[i64]) -> Result<()> {
        self.tx(|| {
            let at = now_ms();
            for track_id in track_ids {
                self.db.execute(
                    "INSERT INTO playlist_added (playlist_id, track_id, at, sent) VALUES (?1, ?2, ?3, 1) ON CONFLICT (playlist_id, track_id) DO UPDATE SET sent = 1",
                    params![id, track_id, at],
                )?;
            }
            self.append_to_imported(id, track_ids)
        })
    }

    /// A sync brought `synced`: sent songs it holds are marked seen (2). A seen one missing is marked so (3), as the
    /// list may have come cut short; missing a second sync in a row, it was removed in the service: its mark goes.
    pub(super) fn settle_sent(&self, id: i64, synced: &[i64]) -> Result<()> {
        let synced = ids_json(synced.iter().copied());
        self.db.execute("DELETE FROM playlist_added WHERE playlist_id = ?1 AND sent = 3 AND track_id NOT IN (SELECT value FROM json_each(?2))", params![id, synced])?;
        self.db.execute("UPDATE playlist_added SET sent = 3 WHERE playlist_id = ?1 AND sent = 2 AND track_id NOT IN (SELECT value FROM json_each(?2))", params![id, synced])?;
        self.db.execute("UPDATE playlist_added SET sent = 2 WHERE playlist_id = ?1 AND sent IN (1, 3) AND track_id IN (SELECT value FROM json_each(?2))", params![id, synced])?;
        Ok(())
    }

    /// A song sent to this playlist's service and seen there was missing from the last read (`settle_sent`).
    pub(crate) fn lacks_sent(&self, id: i64) -> Result<bool> {
        Ok(self.db.query_row("SELECT EXISTS (SELECT 1 FROM playlist_added WHERE playlist_id = ?1 AND sent = 3)", [id], |row| row.get(0))?)
    }

    /// Out of the library: out of every playlist here (custom ones, and imported mirrors: the services keep their own
    /// copies), history and marks gone, and remembered as removed so syncs and folder rescans leave it out.
    /// Files on disk are never touched.
    pub fn remove_track(&self, track_id: i64) -> Result<()> {
        self.tx(|| {
            self.db.execute("INSERT OR IGNORE INTO removed (source, source_id, at) SELECT source, source_id, ?2 FROM track_ids WHERE track_id = ?1", params![track_id, now_ms()])?;
            let lists: Vec<i64> = self.db.prepare("SELECT DISTINCT playlist_id FROM playlist_tracks WHERE track_id = ?1")?.query_map([track_id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
            for id in lists {
                self.rewrite(id, |ids| ids.retain(|t| *t != track_id))?;
            }
            self.db.execute("DELETE FROM tracks WHERE id = ?1", [track_id])?;
            Ok(())
        })
    }

    /// Removed by the user earlier (any of its ids).
    pub(crate) fn is_removed(&self, t: &Track) -> Result<bool> {
        let mut stmt = self.db.prepare_cached("SELECT 1 FROM removed WHERE source = ?1 AND source_id = ?2")?;
        for (s, id) in &t.ids {
            if stmt.exists(params![s.as_str(), id])? {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Added again by hand (search, link): the removed mark goes, and a Spotify disconnect's record.
    pub fn unremove(&self, t: &Track) -> Result<()> {
        self.bring_back_left(t)?;
        let mut stmt = self.db.prepare_cached("DELETE FROM removed WHERE source = ?1 AND source_id = ?2")?;
        for (s, id) in &t.ids {
            if stmt.execute(params![s.as_str(), id])? > 0 {
                self.gone("removed", &format!("{}:{id}", s.as_str()))?;
                // The imported playlists that hold it left it out.
                crate::sync::read_again(self, None)?;
            }
        }
        Ok(())
    }

    /// A song asked for by hand (search, link, an import) → its id: removed earlier, it comes back.
    pub fn add_by_hand(&self, t: &Track) -> Result<i64> {
        self.unremove(t)?;
        self.upsert_track(t)
    }

    /// A new playlist of yours holding `songs`, its id. Made before they are read: a refused name writes no song.
    pub fn playlist_with(&self, name: &str, songs: impl Iterator<Item = Result<i64>>) -> Result<i64> {
        let id = self.tx(|| self.new_custom(name))?;
        self.edit_playlist(PlaylistEdit::Add { id, track_ids: songs.collect::<Result<_>>()? })?;
        Ok(id)
    }

    /// Every playlist's track ids in playlist order (covers picked client-side from the library rows).
    pub fn playlist_orders(&self) -> Result<std::collections::HashMap<i64, Vec<i64>>> {
        let mut stmt = self.db.prepare_cached("SELECT playlist_id, track_id FROM playlist_tracks ORDER BY playlist_id, position")?;
        let mut out: std::collections::HashMap<i64, Vec<i64>> = std::collections::HashMap::new();
        for row in stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, i64>(1)?)))? {
            let (p, t) = row?;
            out.entry(p).or_default().push(t);
        }
        Ok(out)
    }

    /// Imported playlist mirror after the service accepted new tracks (custom ones: `edit_playlist`).
    pub fn append_to_imported(&self, id: i64, track_ids: &[i64]) -> Result<()> {
        self.tx(|| self.add_at_newest_end(id, track_ids))
    }

    /// Newest-first lists (Liked Music, most YouTube playlists, their copies): on top, like the service shows it.
    fn add_at_newest_end(&self, id: i64, track_ids: &[i64]) -> Result<()> {
        let top = self.order_of(id)?.0;
        self.rewrite(id, |ids| {
            if top {
                ids.splice(0..0, track_ids.iter().rev().copied());
            } else {
                ids.extend(track_ids)
            }
        })
    }

    /// A playlist made here that a service now holds too (`createPlaylist` on a music server): from now on it is that
    /// service's, mirrored, so the next sync finds it by its id instead of importing a second copy.
    pub fn adopt_playlist(&self, id: i64, source: Source, source_id: &str) -> Result<()> {
        let source = serde_json::to_value(source)?;
        let n = self.db.execute("UPDATE playlists SET source = ?1, source_id = ?2, custom = 0, updated = ?3 WHERE id = ?4 AND custom = 1", params![source.as_str(), source_id, now_ms(), id])?;
        anyhow::ensure!(n == 1, "Not a playlist made here");
        Ok(())
    }

    /// A like the service refused, from its list `id` into your own Liked Music (liked there at the next sync).
    pub fn move_to_own_likes(&self, id: i64, track_ids: &[i64]) -> Result<()> {
        self.keep_in_own_likes(track_ids)?;
        for track_id in track_ids {
            self.remove_from_imported(id, *track_id)?;
        }
        Ok(())
    }

    /// The list of yours that holds your likes: known by its id, so any other list keeps its own name and songs, "Liked
    /// Music" or not. Renamed, it is a list like the others from then on, as in every earlier version.
    pub fn own_likes(&self) -> Result<Option<i64>> {
        Ok(self.playlists()?.into_iter().find(|p| p.likes).map(|p| p.id))
    }

    /// The likes list's `source_id`, as another PC finds it.
    pub(crate) fn own_likes_key(&self) -> Result<Option<String>> {
        Ok(self.playlists()?.into_iter().find(|p| p.likes).map(|p| p.source_id))
    }

    pub(crate) fn set_own_likes(&self, source_id: Option<&str>) -> Result<()> {
        self.set_setting(OWN_LIKES, &source_id.into())
    }

    /// Once per library: versions before this row went by the name, always the oldest list that had it. Every like made
    /// here is in that one. None: written too, so that a list of this name coming later is never taken for it.
    pub(super) fn recognise_own_likes(&self) -> Result<()> {
        if self.db.prepare("SELECT 1 FROM settings WHERE key = ?1")?.exists([OWN_LIKES])? {
            return Ok(());
        }
        let oldest: Option<String> = self.db.query_row("SELECT source_id FROM playlists WHERE custom = 1 AND name = ?1 ORDER BY id LIMIT 1", [LIKED], |r| r.get(0)).optional()?;
        self.set_own_likes(oldest.as_deref())
    }

    /// Your own "Liked Music": what a like waits in, or all of them with no YouTube Music. Made when first needed.
    pub fn keep_in_own_likes(&self, ids: &[i64]) -> Result<i64> {
        self.tx(|| {
            let own = match self.own_likes()? {
                Some(id) => id,
                None => {
                    let id = self.new_custom(LIKED)?;
                    let source_id: String = self.db.query_row("SELECT source_id FROM playlists WHERE id = ?1", [id], |r| r.get(0))?;
                    self.set_own_likes(Some(&source_id))?;
                    id
                }
            };
            let there: BTreeSet<i64> = self.playlist_track_ids(own)?.into_iter().collect();
            let todo: Vec<i64> = ids.iter().copied().filter(|t| !there.contains(t)).collect();
            if !todo.is_empty() {
                self.edit_playlist(PlaylistEdit::Add { id: own, track_ids: todo })?;
            }
            Ok(own)
        })
    }

    /// A service's likes into the one Liked Music (user's choice 2026-10-31). Not there yet on YouTube Music's: into your own,
    /// and at the next sync the ones with a YouTube version are liked on the account and move over (`push_own_likes`).
    /// Returns the list to open. Songs removed from the library stay out.
    pub fn add_likes(&self, tracks: &[Track]) -> Result<i64> {
        let youtube = self.playlists()?.into_iter().find(|p| p.source == Source::Youtube && !p.custom && p.source_id == "LM").map(|p| p.id);
        let there: BTreeSet<i64> = youtube.map_or(Ok(Vec::new()), |id| self.playlist_track_ids(id))?.into_iter().collect();
        let kept: Vec<&Track> = tracks.iter().filter(|t| !self.is_removed(t).unwrap_or(false)).collect();
        let ids = self.tx(|| {
            kept.iter()
                .map(|t| {
                    // Spotify's own likes come this way.
                    self.bring_back_left(t)?;
                    self.upsert_track(t)
                })
                .collect::<Result<Vec<_>>>()
        })?;
        let mut seen = BTreeSet::new();
        let todo: Vec<i64> = ids.into_iter().filter(|id| !there.contains(id) && seen.insert(*id)).collect();
        match youtube {
            Some(id) if todo.is_empty() => Ok(id),
            Some(id) => self.keep_in_own_likes(&todo).map(|_| id),
            None => self.keep_in_own_likes(&todo),
        }
    }

    pub(super) fn new_custom(&self, name: &str) -> Result<i64> {
        let name = clean_name(name)?;
        // Random id: another PC's playlists (Sync Mode) never collide with this one's.
        self.db.execute(
            "INSERT INTO playlists (source, source_id, name, custom, updated) VALUES ('local', 'custom-' || lower(hex(randomblob(8))), ?1, 1, ?2)",
            params![name, now_ms()],
        )?;
        Ok(self.db.last_insert_rowid())
    }

    /// Changed now (Sync Mode: the newest change of a playlist wins).
    pub(crate) fn touch(&self, playlist_id: i64) -> Result<()> {
        self.db.execute("UPDATE playlists SET updated = ?2 WHERE id = ?1", params![playlist_id, now_ms()])?;
        Ok(())
    }

    /// Deleted now: remembered so other PCs delete it too instead of bringing it back.
    pub(crate) fn gone(&self, kind: &str, key: &str) -> Result<()> {
        self.gone_since(kind, key, now_ms())
    }

    /// The same at a time of the caller's: one that must come after another record.
    pub(crate) fn gone_since(&self, kind: &str, key: &str, at: i64) -> Result<()> {
        self.db.execute("INSERT OR REPLACE INTO sync_gone (kind, key, at) VALUES (?1, ?2, ?3)", params![kind, key, at])?;
        Ok(())
    }

    fn is_custom(&self, id: i64) -> Result<bool> {
        let custom: Option<bool> = self.db.query_row("SELECT custom FROM playlists WHERE id = ?1", [id], |r| r.get(0)).optional()?;
        custom.ok_or_else(|| anyhow::anyhow!("Playlist not found"))
    }

    pub(super) fn ensure_custom(&self, id: i64) -> Result<()> {
        anyhow::ensure!(self.is_custom(id)?, READ_ONLY);
        Ok(())
    }

    /// Songs added here to an imported playlist (the owner, 2026-11-18): in it beside the service's own, kept through its
    /// next imports (`save_playlist`), carried by Sync Mode. YouTube's likes are the heart's, never this.
    fn add_here(&self, id: i64, track_ids: &[i64]) -> Result<()> {
        let (source, source_id): (String, String) = self.db.query_row("SELECT source, source_id FROM playlists WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?)))?;
        anyhow::ensure!(!liked_music(serde_json::from_value(source.into())?, &source_id), READ_ONLY);
        // Only songs not in it yet: one the service already has stays the service's (else Remove took it out here and the
        // next import put it back, 2026-11-18).
        let have: BTreeSet<i64> = self.playlist_track_ids(id)?.into_iter().collect();
        let mut fresh: Vec<i64> = Vec::new();
        for t in track_ids.iter().filter(|t| !have.contains(t)) {
            if !fresh.contains(t) {
                fresh.push(*t);
            }
        }
        if fresh.is_empty() {
            return Ok(());
        }
        let at = now_ms();
        for t in &fresh {
            self.db.execute("INSERT OR IGNORE INTO playlist_added (playlist_id, track_id, at) VALUES (?1, ?2, ?3)", params![id, t, at])?;
        }
        self.touch(id)?;
        self.append_to_imported(id, &fresh)
    }

    /// A song added here leaves an imported playlist; the service's own songs never do (edit them in the service).
    fn drop_added(&self, id: i64, track_id: i64) -> Result<()> {
        let gone = self.db.execute("DELETE FROM playlist_added WHERE playlist_id = ?1 AND track_id = ?2", params![id, track_id])?;
        anyhow::ensure!(gone == 1, READ_ONLY);
        // Remembered for Sync Mode, under every name the song goes by: the other PCs take it out too, never back in.
        let key: String = self.db.query_row("SELECT source || ':' || source_id FROM playlists WHERE id = ?1", [id], |r| r.get(0))?;
        for k in self.added_keys_of(&key, track_id)? {
            self.gone("added", &k)?;
        }
        Ok(())
    }

    /// Songs the service refused to take into this playlist: they stay in it here, to be sent again.
    pub fn add_pending_push(&self, id: i64, track_ids: &[i64]) -> Result<()> {
        self.tx(|| {
            for track_id in track_ids {
                self.db.execute("INSERT OR IGNORE INTO pending_push (playlist_id, track_id) VALUES (?1, ?2)", params![id, track_id])?;
            }
            Ok(())
        })
    }

    /// Those still to be sent, as (playlist, song): refused fewer than `PUSH_TRIES` times.
    pub fn pending_pushes(&self) -> Result<Vec<(i64, i64)>> {
        let mut stmt = self.db.prepare_cached("SELECT playlist_id, track_id FROM pending_push WHERE tries < ?1 ORDER BY playlist_id, rowid")?;
        Ok(stmt.query_map([PUSH_TRIES], |row| Ok((row.get(0)?, row.get(1)?)))?.collect::<rusqlite::Result<_>>()?)
    }

    pub fn count_push_try(&self, id: i64, track_id: i64) -> Result<()> {
        self.db.execute("UPDATE pending_push SET tries = tries + 1 WHERE playlist_id = ?1 AND track_id = ?2", params![id, track_id])?;
        Ok(())
    }

    /// Taken by the service, or removed here by the user. True: it was waiting.
    pub fn clear_pending_push(&self, id: i64, track_id: i64) -> Result<bool> {
        Ok(self.db.execute("DELETE FROM pending_push WHERE playlist_id = ?1 AND track_id = ?2", params![id, track_id])? == 1)
    }

    /// A sync brought `synced`: the waiting songs it holds are sent, the others (given up on too) are returned, to stay.
    pub(super) fn still_pending(&self, id: i64, synced: &[i64]) -> Result<Vec<i64>> {
        let mut stmt = self.db.prepare_cached("SELECT track_id FROM pending_push WHERE playlist_id = ?1 ORDER BY rowid")?;
        let mut waiting: Vec<i64> = stmt.query_map([id], |row| row.get(0))?.collect::<rusqlite::Result<_>>()?;
        for track_id in waiting.iter().filter(|track_id| synced.contains(track_id)) {
            self.clear_pending_push(id, *track_id)?;
        }
        waiting.retain(|track_id| !synced.contains(track_id));
        Ok(waiting)
    }

    /// The songs added here to a playlist, oldest first.
    pub(crate) fn added_here(&self, id: i64) -> Result<Vec<i64>> {
        let mut stmt = self.db.prepare_cached("SELECT track_id FROM playlist_added WHERE playlist_id = ?1 ORDER BY at, track_id")?;
        Ok(stmt.query_map([id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?)
    }

    /// What `place_by_date` goes by. No song added here, nothing to place: none read.
    pub(super) fn join_dates(&self, id: i64) -> Result<JoinDates> {
        let mut added = self.db.prepare_cached("SELECT track_id, at FROM playlist_added WHERE playlist_id = ?1")?;
        let added: HashMap<i64, i64> = added.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        if added.is_empty() {
            return Ok(JoinDates { added, made: HashMap::new() });
        }
        let mut made = self.db.prepare_cached("SELECT id, added_at * 1000 FROM tracks WHERE added_at IS NOT NULL")?;
        let made = made.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?;
        Ok(JoinDates { added, made })
    }

    /// Those the service doesn't get from here, with when each was added (ms), for Sync Mode.
    pub(crate) fn added_rows(&self, id: i64) -> Result<Vec<(i64, i64)>> {
        let mut stmt = self.db.prepare_cached("SELECT track_id, at FROM playlist_added WHERE playlist_id = ?1 AND sent = 0 ORDER BY at, track_id")?;
        Ok(stmt.query_map([id], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?)
    }

    pub(crate) fn playlist_track_ids(&self, id: i64) -> Result<Vec<i64>> {
        let mut stmt = self.db.prepare_cached("SELECT track_id FROM playlist_tracks WHERE playlist_id = ?1 ORDER BY position")?;
        Ok(stmt.query_map([id], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?)
    }

    /// Read order, mutate, write back. Small lists: simpler than shifting positions under the PK.
    pub(super) fn rewrite(&self, id: i64, f: impl FnOnce(&mut Vec<i64>)) -> Result<()> {
        let old = self.playlist_track_ids(id)?;
        let mut ids = old.clone();
        f(&mut ids);
        if ids == old {
            return Ok(());
        }
        self.touch(id)?;
        self.db.execute("DELETE FROM playlist_tracks WHERE playlist_id = ?1", [id])?;
        let mut ins = self.db.prepare_cached("INSERT INTO playlist_tracks (playlist_id, position, track_id) VALUES (?1, ?2, ?3)")?;
        for (pos, t) in ids.iter().enumerate() {
            ins.execute(params![id, pos as i64, t])?;
        }
        Ok(())
    }
}
