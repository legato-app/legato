//! Songs: found, added and merged, their versions, the rows the interface reads, the change log, a song's details.

use super::*;

/// The setting that keeps the folded songs (`Library::merged_ids`), and how many pairs it keeps.
const MERGED_IDS: &str = "mergedIds";
const MERGED_MAX: usize = 2_000;
/// The longest song whose title is turned: a longer video is a mix or a talk, its title in no known order.
const TURNED_MAX_MS: u32 = 10 * 60_000;

/// What a scan of local files knows once, for all of its files (`replace_local`).
pub(super) struct Scan<'a> {
    /// Every path of this scan.
    pub kept: BTreeSet<&'a str>,
    /// The artists the library knew when it began (`credited_artist_keys`).
    pub artists: &'a HashSet<String>,
}

/// A song nothing but a video named: its YouTube id alone, that video's frame, no album. What a pasted or shared link
/// and the video search save, title and artist read from the video's own title.
fn is_video_only(track: &Track) -> bool {
    track.ids.len() == 1 && track.ids.iter().all(|(source, id)| is_a_video_s_own(source.as_str(), id, track.album.as_deref(), track.art.as_deref()))
}

/// `is_video_only`'s question of one id, as the database holds it. A song with two ids or more always has one that
/// answers no (one frame, one video).
fn is_a_video_s_own(source: &str, id: &str, album: Option<&str>, art: Option<&str>) -> bool {
    album.is_none() && source == Source::Youtube.as_str() && art == Some(crate::model::youtube_art(id).as_str())
}

/// A video-only song read backwards, or with a tag in its artist's name, put right (`matching::read_credit`);
/// `artists`: the library's (`artist_keys`). An unknown channel posting "Doja Cat *slowed*" reads the same and turns too: only the video's raw title, not kept,
/// could tell. True: it did.
pub fn turn_video_only(track: &mut Track, artists: &HashSet<String>) -> bool {
    if !is_video_only(track) {
        return false;
    }
    let turnable = track.duration_ms.is_none_or(|length| length <= TURNED_MAX_MS);
    let known = |key: &str| turnable && artists.contains(key);
    let read = if has_tag(&track.artist) { Some(read_credit(&track.artist, &track.title, known)) } else { reversed_credit(&track.artist, &track.title, known) };
    let Some((artist, title)) = read.filter(|(artist, title)| (artist, title) != (&track.artist, &track.title)) else { return false };
    (track.artist, track.title) = (artist, title);
    true
}

impl Library {
    /// Insert or merge track (source id, then ISRC, then title+artist+duration). Return row id.
    /// Existing row for this track, without writing (search results: "already added").
    pub fn find(&self, t: &Track) -> Result<Option<i64>> {
        Ok(self.lookup(t)?.first().copied())
    }

    /// This song's YouTube version when the library has one: the same row `upsert_track` would pick, no search needed.
    pub fn known_youtube(&self, t: &Track) -> Result<Option<String>> {
        let mut video = self.db.prepare_cached("SELECT source_id FROM track_ids WHERE track_id = ?1 AND source = ?2")?;
        for row in self.lookup(t)? {
            if let Some(id) = video.query_row(params![row, Source::Youtube.as_str()], |r| r.get(0)).optional()? {
                return Ok(Some(id));
            }
        }
        Ok(None)
    }

    /// The library's song of this title, artist and length that plays from something: a file, the user's server or YouTube.
    /// The same version of it too: the title's key says nothing of a "(Official Live Video)". Several: the closest length.
    pub fn find_playable(&self, t: &Track) -> Result<Option<i64>> {
        let versions = crate::matching::bracketed_versions(&t.title);
        let mut named = self.db.prepare_cached(&format!(
            "SELECT {TRACK_COLS} FROM tracks t WHERE match_key = ?1 AND EXISTS (SELECT 1 FROM track_ids i WHERE i.track_id = t.id AND i.source IN ('local', 'server', 'youtube'))"
        ))?;
        let rows = named.query_map([match_key(&t.title, &t.artist)], to_track)?.collect::<rusqlite::Result<Vec<_>>>()?;
        let same = rows.into_iter().filter(|row| same_track(&row.track, t) && versions == crate::matching::bracketed_versions(&row.track.title));
        Ok(same.min_by_key(|row| row.track.duration_ms.zip(t.duration_ms).map_or(u32::MAX, |(a, b)| a.abs_diff(b))).map(|row| row.id))
    }

    /// A song's YouTube version found after its list was saved. Removed by the user: stays out.
    pub fn add_version(&self, t: &Track) -> Result<()> {
        if !self.is_removed(t)? {
            self.upsert_track(t)?;
        }
        Ok(())
    }

    /// Searched on YouTube, no version: on the list of songs not found, and left alone for a while.
    pub fn mark_not_found(&self, t: &Track) -> Result<()> {
        if let Some(row) = self.find(t)? {
            self.db.prepare_cached("INSERT OR REPLACE INTO not_found (track_id, searched) VALUES (?1, ?2)")?.execute(params![row, now_ms()])?;
        }
        Ok(())
    }

    /// Searched lately with nothing found: an import doesn't ask again. After `SEARCH_AGAIN`, it does: YouTube gets new songs.
    pub fn not_found_lately(&self, t: &Track) -> Result<bool> {
        let mut when = self.db.prepare_cached("SELECT searched FROM not_found WHERE track_id = ?1")?;
        for row in self.lookup(t)? {
            if when.query_row([row], |r| r.get::<_, i64>(0)).optional()?.is_some_and(|at| now_ms() - at < SEARCH_AGAIN) {
                return Ok(true);
            }
        }
        Ok(false)
    }

    /// Songs not found lately: the rows still with nothing to play them from, searched within `SEARCH_AGAIN`. An older miss
    /// leaves the list and counts as never searched (Find full versions and the player look it up again, like an import).
    pub fn not_found(&self) -> Result<Vec<i64>> {
        let mut stmt = self.db.prepare_cached(
            "SELECT n.track_id FROM not_found n WHERE n.searched > ?1 AND NOT EXISTS (SELECT 1 FROM track_ids i WHERE i.track_id = n.track_id AND i.source IN ('youtube', 'local'))",
        )?;
        Ok(stmt.query_map([now_ms() - SEARCH_AGAIN], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?)
    }

    /// Rows matching by source id, then ISRC, then title+artist+duration.
    pub(super) fn lookup(&self, t: &Track) -> Result<BTreeSet<i64>> {
        let mut found = BTreeSet::new();
        let mut by_id = self.db.prepare_cached("SELECT track_id FROM track_ids WHERE source = ?1 AND source_id = ?2")?;
        for (s, sid) in &t.ids {
            if let Some(id) = by_id.query_row(params![s.as_str(), sid], |r| r.get::<_, i64>(0)).optional()? {
                found.insert(id);
            }
        }
        if let Some(isrc) = &t.isrc {
            let id: Option<i64> = self.db.query_row("SELECT id FROM tracks WHERE isrc = ?1", [isrc], |r| r.get(0)).optional()?;
            found.extend(id);
        }
        if found.is_empty() {
            let mut stmt = self.db.prepare_cached(&format!("SELECT {TRACK_COLS} FROM tracks t WHERE match_key = ?1"))?;
            let probe = Track { ids: BTreeMap::new(), ..t.clone() };
            let hit = stmt.query_map([match_key(&t.title, &t.artist)], to_track)?.filter_map(Result::ok).find(|r| same_track(&r.track, &probe));
            found.extend(hit.map(|h| h.id));
        }
        Ok(found)
    }

    /// `t` would bring ids new to row `id` while naming another song (title, artist, length; ISRC when both have one).
    fn links_another_song(&self, id: i64, t: &Track) -> Result<bool> {
        let mut owner = self.db.prepare_cached("SELECT track_id FROM track_ids WHERE source = ?1 AND source_id = ?2")?;
        let mut brings_new_id = false;
        for (source, source_id) in &t.ids {
            brings_new_id |= owner.query_row(params![source.as_str(), source_id], |row| row.get::<_, i64>(0)).optional()? != Some(id);
        }
        if !brings_new_id {
            return Ok(false);
        }
        let row = self.db.prepare_cached(&format!("SELECT {TRACK_COLS} FROM tracks t WHERE t.id = ?1"))?.query_row([id], to_track)?.track;
        Ok(!same_track(&row, &Track { ids: BTreeMap::new(), ..t.clone() }))
    }

    /// Apple ids on rows that also play from YouTube.
    pub fn apple_ids_on_youtube_songs(&self) -> Result<Vec<u64>> {
        let mut stmt = self.db.prepare(
            "SELECT a.source_id FROM track_ids a WHERE a.source = 'apple' AND EXISTS (SELECT 1 FROM track_ids y WHERE y.track_id = a.track_id AND y.source = 'youtube') ORDER BY a.track_id",
        )?;
        let ids: Vec<String> = stmt.query_map([], |row| row.get(0))?.collect::<rusqlite::Result<_>>()?;
        Ok(ids.iter().filter_map(|id| id.parse().ok()).collect())
    }

    /// `apple`: what Apple's catalog says one of those ids is. Another song than its row, by title and artist (lengths
    /// differ between a video and an album): the id leaves the row, with the album and cover it brought. True: it did.
    pub fn drop_wrong_apple_link(&self, apple: &Track) -> Result<bool> {
        let Some(apple_id) = apple.ids.get(&Source::Apple) else { return Ok(false) };
        self.tx(|| {
            let row: Option<(i64, String, String, String)> = self
                .db
                .query_row(
                    "SELECT t.id, t.title, t.artist, y.source_id FROM track_ids a JOIN tracks t ON t.id = a.track_id JOIN track_ids y ON y.track_id = t.id AND y.source = 'youtube' WHERE a.source = 'apple' AND a.source_id = ?1 LIMIT 1",
                    [apple_id],
                    |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?, row.get(3)?)),
                )
                .optional()?;
            let Some((id, title, artist, video)) = row else { return Ok(false) };
            let names = |title: &str, artist: &str| Track { title: title.into(), artist: artist.into(), ..Default::default() };
            if same_track(&names(&title, &artist), &names(&apple.title, &apple.artist)) {
                return Ok(false);
            }
            self.db.execute("DELETE FROM track_ids WHERE source = 'apple' AND source_id = ?1", [apple_id])?;
            self.db.execute("UPDATE tracks SET album = NULL WHERE id = ?1 AND album = ?2", params![id, apple.album])?;
            self.db.execute("UPDATE tracks SET art = ?3 WHERE id = ?1 AND art = ?2", params![id, apple.art, crate::model::youtube_art(&video)])?;
            Ok(true)
        })
    }

    /// Once: the Spotify covers older versions kept leave. A song with a YouTube link takes its video's frame, the
    /// others none until a source gives one. Returns the addresses dropped, one per song changed.
    pub fn drop_spotify_art(&self) -> Result<Vec<String>> {
        const DONE: &str = "spotifyArt1";
        if self.setting(DONE)?.is_some() {
            return Ok(Vec::new());
        }
        self.tx(|| {
            let mut stmt = self.db.prepare(
                "SELECT t.id, t.art, (SELECT source_id FROM track_ids WHERE track_id = t.id AND source = 'youtube' LIMIT 1)
                 FROM tracks t WHERE t.art LIKE '%scdn.co/%' OR t.art LIKE '%.spotifycdn.com/%'",
            )?;
            let rows: Vec<(i64, String, Option<String>)> = stmt.query_map([], |row| Ok((row.get(0)?, row.get(1)?, row.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
            let mut dropped = Vec::new();
            for (id, art, video) in rows {
                if crate::model::spotify_art(&art) {
                    self.db.execute("UPDATE tracks SET art = ?1 WHERE id = ?2", params![video.as_deref().map(crate::model::youtube_art), id])?;
                    dropped.push(art);
                }
            }
            self.set_setting(DONE, &serde_json::json!(true))?;
            Ok(dropped)
        })
    }

    /// Once: the songs older versions saved backwards ("doja cat *slowed*" by "like that"), or with a tag in the
    /// artist's name, are put right (`turn_video_only`). A sync never renames a song a PC has: two versions don't undo each other. How many were.
    pub fn turn_backwards_titles(&self) -> Result<usize> {
        // 2: the first rule asked for a proof few libraries had. 3: a merge could bring such a song after the pass.
        // 4: bracketed tags leave the artist's name.
        const DONE: &str = "backwardsTitles4";
        if self.setting(DONE)?.is_some() {
            return Ok(0);
        }
        self.tx(|| {
            // After the third pass only a tagged name is new to this one: a song turned back by hand since stays.
            let tagged = if self.setting("backwardsTitles3")?.is_some() { Some(self.tagged_artist_songs()?) } else { None };
            let turned = self.turn_songs_backwards(tagged.as_deref())?;
            self.set_setting(DONE, &serde_json::json!(true))?;
            Ok(turned)
        })
    }

    /// The songs whose artist's name carries a bracketed tag.
    fn tagged_artist_songs(&self) -> Result<Vec<i64>> {
        let mut statement = self.db.prepare("SELECT id, artist FROM tracks")?;
        let songs = statement.query_map([], |row| Ok((row.get::<_, i64>(0)?, row.get::<_, String>(1)?)))?.collect::<rusqlite::Result<Vec<_>>>()?;
        Ok(songs.into_iter().filter(|(_, artist)| has_tag(artist)).map(|(id, _)| id).collect())
    }

    /// `turn_video_only` over these songs (None: the whole library), by the artists it names now. How many it renamed.
    pub(crate) fn turn_songs_backwards(&self, only: Option<&[i64]>) -> Result<usize> {
        // Reading every artist is the costly half: not for no song.
        if only.is_some_and(<[i64]>::is_empty) {
            return Ok(0);
        }
        let artists = self.artist_keys()?;
        let mut turned = 0;
        for mut row in self.track_rows(only.map(|ids| ids_json(ids.iter().copied())).as_deref())? {
            if turn_video_only(&mut row.track, &artists) {
                self.set_details(row.id, &row.track.title, &row.track.artist, None)?;
                turned += 1;
            }
        }
        Ok(turned)
    }

    pub fn upsert_track(&self, t: &Track) -> Result<i64> {
        self.tx(|| {
            let mut found = self.lookup(t)?;
            let isrc = t.isrc.as_ref().map(|s| s.to_uppercase());
            // Whoever sends it (an older PC's sync, a shared list), Spotify's cover isn't kept.
            let art = t.art.clone().filter(|url| !crate::model::spotify_art(url));
            let id = match found.pop_first() {
                None => {
                    self.db.prepare_cached(
                        "INSERT INTO tracks (title, artist, album, duration_ms, isrc, match_key, art, musicness, explicit, added, added_at)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, (SELECT coalesce(max(added), 0) + 1 FROM tracks), CAST(strftime('%s', 'now') AS INTEGER))",
                    )?
                    .execute(params![t.title, t.artist, t.album, t.duration_ms, isrc, match_key(&t.title, &t.artist), art, t.musicness.map(Musicness::as_str), t.explicit])?;
                    let new_id = self.db.last_insert_rowid();
                    // Now, not at the next read: this row may be gone by then, and the pair would look right again.
                    // shortcut: reads the whole journal per new song; check the new id alone if a big import drags.
                    self.merged_ids()?;
                    new_id
                }
                // Only an id in common, and another song by its names: a wrong link somewhere. The row stays as it is and
                // takes no id from elsewhere.
                Some(keep) if self.links_another_song(keep, t)? => return Ok(keep),
                Some(keep) => {
                    // Track may sit in several rows (seen on YouTube, then Spotify). Merge into lowest id.
                    for dupe in found {
                        self.absorb(keep, dupe)?;
                    }
                    self.fill(keep, t.album.clone(), t.duration_ms, isrc, art, t.musicness)?;
                    self.repair_artist(keep, &t.artist)?;
                    if t.explicit {
                        self.mark_explicit(keep)?;
                    }
                    keep
                }
            };

            self.link_ids(id, &t.ids)?;
            Ok(id)
        })
    }

    /// `ids` on row `id`. Not OR REPLACE: a known id stays unwritten (and out of the change log), a moved one is an update.
    fn link_ids(&self, id: i64, ids: &BTreeMap<Source, String>) -> Result<()> {
        let mut link = self.db.prepare_cached(
            "INSERT INTO track_ids (source, source_id, track_id) VALUES (?1, ?2, ?3)
             ON CONFLICT (source, source_id) DO UPDATE SET track_id = excluded.track_id WHERE track_id != excluded.track_id",
        )?;
        for (source, source_id) in ids {
            link.execute(params![source.as_str(), source_id, id])?;
        }
        Ok(())
    }

    /// `upsert_track` for a scanned file. One named after a song the library holds
    /// joins that song's row: a file called "Channel - Artist - Title" reads as the title "Artist - Title" by the
    /// channel, which no comparison of names takes for the song. Only when the file is nothing else yet: found as
    /// `upsert_track` finds it (its path, its ISRC, its names), it is that and nothing more but the song, or the row an
    /// earlier scan made of this file alone (every id of it a local one), which folds into the song with its plays, ratings
    /// and playlist places. Anything else, a service's id on that row, an ISRC another song holds, is the library's or the
    /// user's word: `upsert_track` as ever. The song keeps its own title and artist.
    pub(super) fn upsert_file(&self, file: &Track, scan: &Scan) -> Result<i64> {
        let Some(song) = self.song_named_in(file, scan)? else { return self.upsert_track(file) };
        let mut known = self.lookup(file)?;
        known.remove(&song);
        let own = match self.row_of_file(file)? {
            Some(own) if own != song && self.has_local_ids_only(own)? && self.named_as(own, file)? => Some(own),
            _ => None,
        };
        known.retain(|row| Some(*row) != own);
        if !known.is_empty() {
            return self.upsert_track(file);
        }
        if let Some(own) = own {
            self.absorb(song, own)?;
        }
        self.link_ids(song, &file.ids)?;
        // Its ISRC stays out: a link guessed from names must not make a wrong song answer to it.
        self.fill(song, file.album.clone(), file.duration_ms, None, None, file.musicness)?;
        Ok(song)
    }

    /// The row that holds this file's path.
    fn row_of_file(&self, file: &Track) -> Result<Option<i64>> {
        let Some(path) = file.ids.get(&Source::Local) else { return Ok(None) };
        Ok(self.db.prepare_cached("SELECT track_id FROM track_ids WHERE source = 'local' AND source_id = ?1")?.query_row([path], |row| row.get(0)).optional()?)
    }

    /// The row still has the names the file gave it: one the user renamed is theirs.
    fn named_as(&self, id: i64, file: &Track) -> Result<bool> {
        Ok(self.db.prepare_cached("SELECT match_key = ?2 FROM tracks WHERE id = ?1")?.query_row(params![id, match_key(&file.title, &file.artist)], |row| row.get(0))?)
    }

    /// Every id of the row is a local file's.
    fn has_local_ids_only(&self, id: i64) -> Result<bool> {
        Ok(self.db.prepare_cached("SELECT NOT EXISTS (SELECT 1 FROM track_ids WHERE track_id = ?1 AND source != 'local')")?.query_row([id], |row| row.get(0))?)
    }

    /// The artists the library knows by songs named as songs, as `matching::primary_artist` keys them: a title that
    /// reads "Artist - Title" is a file named after its channel, which makes that channel no artist.
    pub(super) fn credited_artist_keys(&self) -> Result<HashSet<String>> {
        let mut statement = self.db.prepare_cached("SELECT artist, title FROM tracks")?;
        let mut rows = statement.query([])?;
        let mut names: HashSet<String> = HashSet::new();
        while let Some(row) = rows.next()? {
            if crate::local::split_credit(row.get_ref(1)?.as_str()?).is_none() {
                names.insert(row.get_ref(0)?.as_str()?.to_string());
            }
        }
        Ok(names.iter().map(|name| crate::matching::primary_artist(name)).filter(|key| !key.is_empty() && key != "unknown artist").collect())
    }

    /// A song a synced PC still holds as a file's row of its own: no id, named "Artist - Title" by a channel, and no row here
    /// of those names. The song it was folded into here: one that has a file here, which is what a fold leaves. `artists`
    /// is read at the first need and kept for the rest of the merge: most songs never get that far.
    pub(crate) fn song_folded_from(&self, song: &Track, artists: &mut Option<HashSet<String>>) -> Result<Option<i64>> {
        if !song.ids.is_empty() || crate::local::split_credit(&song.title).is_none() || self.find(song)?.is_some() {
            return Ok(None);
        }
        if artists.is_none() {
            *artists = Some(self.credited_artist_keys()?);
        }
        let Some(artists) = artists.as_ref() else { return Ok(None) };
        self.song_named_in(song, &Scan { kept: BTreeSet::new(), artists })
    }

    /// The one song whose title and artist the file's title says ("Artist - Title"), both lengths known and within
    /// `same_track`'s tolerance, and that has no other file in this scan (a path that left is no file). None on any
    /// doubt: no such song, two of them, a length one side doesn't know, a version the song's title doesn't say
    /// ("Get Lucky (Official Live Video)"), a channel that is another artist already (a cover: "Boyce Avenue - Adele - Hello").
    fn song_named_in(&self, file: &Track, scan: &Scan) -> Result<Option<i64>> {
        let Some((artist, title)) = crate::local::split_credit(&file.title) else { return Ok(None) };
        let channel = crate::matching::primary_artist(&file.artist);
        let other_artist = channel != crate::matching::primary_artist(artist) && scan.artists.contains(&channel);
        let versions = crate::matching::bracketed_versions(title);
        let named = Track { title: title.into(), artist: artist.into(), duration_ms: file.duration_ms, isrc: file.isrc.clone(), ..Default::default() };
        let rows = self.db.prepare_cached(&format!("SELECT {TRACK_COLS} FROM tracks t WHERE match_key = ?1"))?.query_map([match_key(title, artist)], to_track)?.collect::<rusqlite::Result<Vec<_>>>()?;
        let own_path = file.ids.get(&Source::Local);
        let mut songs = Vec::new();
        for row in rows {
            if !same_track(&row.track, &named) || row.track.duration_ms.is_none() || named.duration_ms.is_none() {
                continue;
            }
            // The same versions on both sides (as sets: "Alive" holds no "live").
            if versions != crate::matching::bracketed_versions(&row.track.title) {
                continue;
            }
            let files = self.db.prepare_cached("SELECT source_id FROM track_ids WHERE track_id = ?1 AND source = 'local'")?.query_map([row.id], |path| path.get::<_, String>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
            // A song named by no file of this PC (a synced one's row) must be one this PC folded a file into: it has one.
            if own_path.is_none() && files.is_empty() {
                continue;
            }
            if !files.iter().any(|path| Some(path) != own_path && scan.kept.contains(path.as_str())) {
                // A channel that is another artist doubts a new file, not this one moved: its song holds the path already, or
                // lost a file of the same name (a move keeps it; a cover arriving as the original leaves does not).
                let same_name = |path: &String| own_path.is_some_and(|own| std::path::Path::new(path).file_name() == std::path::Path::new(own).file_name());
                if !other_artist || files.iter().any(|path| Some(path) == own_path || (!scan.kept.contains(path.as_str()) && same_name(path))) {
                    songs.push(row.id);
                }
            }
        }
        Ok(match songs[..] {
            [only] => Some(only),
            _ => None,
        })
    }

    /// The songs that were folded into another, as (old id, kept id), the oldest first, up to a few thousand: what the
    /// interface keeps by song id outside the library (the resume points and the books' speeds, `t:<id>`) moves to the kept
    /// id once. Each pair already points at the song that is kept now.
    /// A new row can take a folded song's id (no AUTOINCREMENT): a pair whose old id is a song is dropped for good,
    /// or it would move what that other song keeps.
    pub fn merged_ids(&self) -> Result<Vec<(i64, i64)>> {
        let mut pairs: Vec<(i64, i64)> = self.setting_as(MERGED_IDS).unwrap_or_default();
        let live = self
            .db
            .prepare_cached("SELECT id FROM tracks WHERE id IN (SELECT value FROM json_each(?1))")?
            .query_map([ids_json(pairs.iter().map(|pair| pair.0))], |row| row.get(0))?
            .collect::<rusqlite::Result<BTreeSet<i64>>>()?;
        if !live.is_empty() {
            pairs.retain(|pair| !live.contains(&pair.0));
            // A write that fails (a full disk) must not fail the library's read: the next read drops the pair again.
            let _ = self.set_setting_as(MERGED_IDS, &pairs);
        }
        Ok(pairs)
    }

    /// `dupe` became `keep`: noted for `merged_ids`, and the pairs that ended at `dupe` end at `keep` now.
    fn note_merge(&self, keep: i64, dupe: i64) -> Result<()> {
        let mut pairs = self.merged_ids()?;
        for pair in &mut pairs {
            if pair.1 == dupe {
                pair.1 = keep;
            }
        }
        pairs.push((dupe, keep));
        if pairs.len() > MERGED_MAX {
            pairs.drain(..pairs.len() - MERGED_MAX);
        }
        self.set_setting_as(MERGED_IDS, &pairs)
    }

    /// `dupe` folded into `keep`: its ids, playlist spots, plays and preference move over, its details fill gaps.
    pub(super) fn absorb(&self, keep: i64, dupe: i64) -> Result<()> {
        let (album, dur, dupe_isrc, art, music, explicit) = self.db.query_row(
            "SELECT album, duration_ms, isrc, art, musicness, explicit FROM tracks WHERE id = ?1",
            [dupe],
            |r| Ok((r.get::<_, Option<String>>(0)?, r.get::<_, Option<u32>>(1)?, r.get::<_, Option<String>>(2)?, r.get::<_, Option<String>>(3)?, r.get::<_, Option<String>>(4)?, r.get::<_, i64>(5)? == 1)),
        )?;
        self.db.execute("UPDATE track_ids SET track_id = ?1 WHERE track_id = ?2", [keep, dupe])?;
        // Each playlist that held it takes `keep` there, once if it held both. It says it changed by one tick only: that wins
        // over the same list on a synced PC, never over a real change made there since (`merge` keeps the newer).
        let playlists = self.db.prepare_cached("SELECT DISTINCT playlist_id FROM playlist_tracks WHERE track_id = ?1")?.query_map([dupe], |row| row.get::<_, i64>(0))?.collect::<rusqlite::Result<Vec<_>>>()?;
        for playlist in playlists {
            let before: i64 = self.db.query_row("SELECT updated FROM playlists WHERE id = ?1", [playlist], |row| row.get(0))?;
            self.rewrite(playlist, |ids| {
                // A list that has the song loses only the folded row; else each place of it becomes the song's (one put twice stays twice).
                if ids.contains(&keep) {
                    ids.retain(|id| *id != dupe);
                } else {
                    ids.iter_mut().filter(|id| **id == dupe).for_each(|id| *id = keep);
                }
            })?;
            self.db.execute("UPDATE playlists SET updated = ?2 WHERE id = ?1", params![playlist, before + 1])?;
        }
        // The Live Editor's versions follow the song, one tick newer, as above; a second active one steps back.
        self.db.execute(
            "UPDATE edits SET song = 't:' || ?1, updated = updated + 1,
               active = CASE WHEN active = 1 AND EXISTS (SELECT 1 FROM edits k WHERE k.song = 't:' || ?1 AND k.active = 1) THEN 0 ELSE active END
             WHERE song = 't:' || ?2",
            params![keep, dupe],
        )?;
        self.db.execute("UPDATE OR IGNORE playlist_added SET track_id = ?1 WHERE track_id = ?2", [keep, dupe])?;
        self.db.execute("UPDATE OR IGNORE pending_push SET track_id = ?1 WHERE track_id = ?2", [keep, dupe])?;
        // A listen both rows hold (two synced PCs folded the same file) stays one.
        self.db.execute("DELETE FROM plays WHERE track_id = ?2 AND started_at IN (SELECT started_at FROM plays WHERE track_id = ?1)", [keep, dupe])?;
        self.db.execute("UPDATE plays SET track_id = ?1 WHERE track_id = ?2", [keep, dupe])?;
        // Rated (or "Less of this") on both rows: the later word stays, but one taken off a copy never takes the other's
        // away. It gets the later time of the two, or a synced PC that still has both rows would send the empty one back.
        for (table, says) in [("track_prefs", "pref != 'normal'"), ("track_ratings", "stars > 0")] {
            let latest: Option<i64> = self.db.query_row(&format!("SELECT max(at) FROM {table} WHERE track_id IN (?1, ?2)"), [keep, dupe], |row| row.get(0))?;
            let Some(latest) = latest else { continue };
            self.db.execute(&format!("DELETE FROM {table} WHERE track_id = ?1 AND ({says}, at) < (SELECT {says}, at FROM {table} WHERE track_id = ?2)"), [keep, dupe])?;
            self.db.execute(&format!("UPDATE OR IGNORE {table} SET track_id = ?1 WHERE track_id = ?2"), [keep, dupe])?;
            self.db.execute(&format!("UPDATE {table} SET at = ?2 WHERE track_id = ?1"), [keep, latest])?;
        }
        self.db.execute("UPDATE OR IGNORE not_found SET track_id = ?1 WHERE track_id = ?2", [keep, dupe])?;
        self.db.execute("UPDATE bookmarks SET track_id = ?1 WHERE track_id = ?2", [keep, dupe])?;
        self.db.execute(
            "UPDATE tracks SET added = min(added, (SELECT added FROM tracks WHERE id = ?2)),
               added_at = coalesce(min(added_at, (SELECT added_at FROM tracks WHERE id = ?2)), added_at, (SELECT added_at FROM tracks WHERE id = ?2))
             WHERE id = ?1",
            [keep, dupe],
        )?;
        self.db.execute("DELETE FROM tracks WHERE id = ?1", [dupe])?;
        self.note_merge(keep, dupe)?;
        if explicit {
            self.mark_explicit(keep)?;
        }
        self.fill(keep, album, dur, dupe_isrc, art, music.as_deref().and_then(Musicness::parse))
    }

    /// Duplicates finder: `others` become `keep` (one song with every source, playlist spot and play).
    pub fn merge_tracks(&self, keep: i64, others: &[i64]) -> Result<()> {
        self.tx(|| {
            let exists = |id: i64| self.db.query_row("SELECT 1 FROM tracks WHERE id = ?1", [id], |_| Ok(())).optional().map(|r| r.is_some());
            anyhow::ensure!(exists(keep)?, "Song not found");
            for &dupe in others {
                if dupe != keep && exists(dupe)? {
                    self.absorb(keep, dupe)?;
                }
            }
            Ok(())
        })
    }

    /// A version picked by hand for `keep` (Songs not found): the picked song's ids join that row, a row of its own folded
    /// in, so the playlists holding `keep` play it and it leaves the list. Its names stay the imported ones.
    pub fn set_version(&self, keep: i64, picked: &Track) -> Result<()> {
        self.tx(|| {
            anyhow::ensure!(self.db.query_row("SELECT 1 FROM tracks WHERE id = ?1", [keep], |_| Ok(())).optional()?.is_some(), "Song not found");
            let other = self.upsert_track(picked)?;
            if other != keep {
                self.absorb(keep, other)?;
            }
            self.db.execute("DELETE FROM not_found WHERE track_id = ?1", [keep])?;
            Ok(())
        })
    }

    /// Replace imported playlist content. A re-sync also learns which end new songs land on ("date added" order),
    /// unless the user set it by hand.
    pub fn save_playlist(&self, source: Source, source_id: &str, name: &str, tracks: &[Track]) -> Result<i64> {
        self.save_playlist_read(source, source_id, name, tracks, true)
    }

    /// The same from a read that may have come cut short (`complete` false): songs it didn't return stay, after the
    /// ones read. A sync never removes songs by mistake.
    pub fn save_playlist_read(&self, source: Source, source_id: &str, name: &str, tracks: &[Track], complete: bool) -> Result<i64> {
        self.tx(|| {
            let before: Option<String> = self.db.query_row("SELECT name FROM playlists WHERE source = ?1 AND source_id = ?2", params![source.as_str(), source_id], |r| r.get(0)).optional()?;
            let id: i64 = self.db.query_row(
                "INSERT INTO playlists (source, source_id, name) VALUES (?1, ?2, ?3)
                 ON CONFLICT (source, source_id) DO UPDATE SET name = excluded.name RETURNING id",
                params![source.as_str(), source_id, name],
                |r| r.get(0),
            )?;
            let old_order = self.playlist_track_ids(id)?;
            let old: BTreeSet<i64> = old_order.iter().copied().collect();
            let mut flipped = false;
            if !old.is_empty() && !liked_music(source, source_id) {
                let was_there = tracks.iter().map(|t| Ok(self.find(t)?.is_some_and(|i| old.contains(&i)))).collect::<Result<Vec<_>>>()?;
                let (current, manual) = self.order_of(id)?;
                if let Some(seen) = growth_side(&was_there).filter(|s| !manual && *s != current) {
                    self.db.execute("UPDATE playlists SET newest_first = ?1 WHERE id = ?2", params![seen, id])?;
                    flipped = true;
                }
            }
            // Removed from the library by the user: stays out.
            let kept: Vec<Track> = tracks.iter().filter(|t| !self.is_removed(t).unwrap_or(false)).cloned().collect();
            let tracks = kept.as_slice();
            if source == Source::Spotify {
                for track in tracks {
                    self.bring_back_left(track)?;
                }
            }
            // New rows created oldest first: "date added" holds for newest-first lists too.
            let newest = self.order_of(id)?.0;
            let oldest_first: Vec<&Track> = if newest { tracks.iter().rev().collect() } else { tracks.iter().collect() };
            let mut ids = oldest_first.into_iter().map(|t| self.upsert_track(t)).collect::<Result<Vec<_>>>()?;
            if newest {
                ids.reverse();
            }
            if complete {
                self.settle_sent(id, &ids)?;
            }
            let mut mine = self.added_here(id)?;
            // Refused by the service (`pending_push`): not in its list, still in this one.
            let waiting = self.still_pending(id, &ids)?;
            mine.extend(waiting.into_iter().filter(|t| !mine.contains(t)).collect::<Vec<_>>());
            // Dec 2026: songs the service holds take its place. Kept at the newest end for good, they hid its new songs.
            let (held, mine): (Vec<i64>, Vec<i64>) = mine.into_iter().partition(|t| ids.contains(t));
            ids = place_held(ids, &held, &old_order, newest);
            if !complete {
                let unread: Vec<i64> = old_order.iter().copied().filter(|t| !ids.contains(t)).collect();
                ids.extend(unread);
            }
            ids.retain(|t| !mine.contains(t));
            if !newest {
                ids.reverse();
            }
            ids = place_by_date(&ids, &mine, &self.join_dates(id)?);
            if !newest {
                ids.reverse();
            }
            if before.as_deref() != Some(name) || ids != old_order || flipped {
                self.touch(id)?;
            }
            // Same songs in the same order (most syncs): rows left as they are.
            if ids != old_order {
                self.db.execute("DELETE FROM playlist_tracks WHERE playlist_id = ?1", [id])?;
                for (pos, track_id) in ids.into_iter().enumerate() {
                    self.db.execute("INSERT INTO playlist_tracks (playlist_id, position, track_id) VALUES (?1, ?2, ?3)", params![id, pos as i64, track_id])?;
                }
            }
            if flipped {
                self.rerank(&[id])?;
            }
            Ok(id)
        })
    }

    /// Imported playlist's "date added" order: (newest first, set by hand).
    pub(crate) fn order_of(&self, id: i64) -> Result<(bool, bool)> {
        let (source, set, manual): (String, Option<bool>, bool) =
            self.db.query_row("SELECT source, newest_first, order_manual FROM playlists WHERE id = ?1", [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?;
        let source: Source = serde_json::from_value(source.into())?;
        Ok((set.unwrap_or_else(|| default_newest_first(source)), manual))
    }

    /// "Date added" ranks of the tracks a playlist brought in (first appearance, playlists in import order) follow its
    /// current order: the same ranks, handed out again oldest first. Call after a playlist's order changed.
    pub(super) fn rerank(&self, playlists: &[i64]) -> Result<()> {
        if playlists.is_empty() {
            return Ok(());
        }
        let lists: Vec<i64> = self.db.prepare("SELECT id FROM playlists WHERE custom = 0 ORDER BY id")?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?;
        let mut seen = std::collections::HashSet::new();
        for id in lists {
            let mut mine: Vec<i64> = self.playlist_track_ids(id)?.into_iter().filter(|t| seen.insert(*t)).collect();
            if !playlists.contains(&id) {
                continue;
            }
            if self.order_of(id)?.0 {
                mine.reverse();
            }
            let mut slots = mine.iter().map(|t| self.db.query_row("SELECT added FROM tracks WHERE id = ?1", [t], |r| r.get::<_, i64>(0))).collect::<rusqlite::Result<Vec<_>>>()?;
            slots.sort_unstable();
            for (slot, t) in slots.iter().zip(&mine) {
                self.db.execute("UPDATE tracks SET added = ?1 WHERE id = ?2", [slot, t])?;
            }
        }
        Ok(())
    }

    /// Every artist the library knows, as `matching::primary_artist` keys them. Not those only a video named: a title
    /// saved backwards would make its song an artist, and keep it backwards.
    pub fn artist_keys(&self) -> Result<HashSet<String>> {
        // A row per id, what the rule reads and no more: whole rows took 125 ms at 50,000 songs, the library locked.
        let mut statement = self.db.prepare_cached("SELECT t.artist, t.album, t.art, i.source, i.source_id FROM tracks t JOIN track_ids i ON i.track_id = t.id")?;
        let mut rows = statement.query([])?;
        let mut names: HashSet<String> = HashSet::new();
        while let Some(row) = rows.next()? {
            let name = row.get_ref(0)?.as_str()?;
            if !names.contains(name) && !is_a_video_s_own(row.get_ref(3)?.as_str()?, row.get_ref(4)?.as_str()?, row.get_ref(1)?.as_str_or_null()?, row.get_ref(2)?.as_str_or_null()?) {
                names.insert(name.to_string());
            }
        }
        Ok(names.iter().map(|name| crate::matching::primary_artist(name)).filter(|key| !key.is_empty() && key != "unknown artist").collect())
    }

    pub fn tracks(&self) -> Result<Vec<LibraryTrack>> {
        let rows = self.track_rows(None)?;
        self.judged(rows, None)
    }

    /// One song's row, its ids. None: gone.
    pub fn track(&self, id: i64) -> Result<Option<LibraryTrack>> {
        Ok(self.track_rows(Some(&ids_json([id])))?.into_iter().next())
    }

    /// Library list rows (songs with a source) in its order, all or `only` these ids (JSON array).
    pub(super) fn track_rows(&self, only: Option<&str>) -> Result<Vec<LibraryTrack>> {
        let filter = if only.is_some() { "WHERE t.id IN (SELECT value FROM json_each(?1))" } else { "" };
        // id last: one order, the UI places new rows the same way (libraryPatch.ts).
        let mut stmt = self.db.prepare_cached(&format!(
            "SELECT {TRACK_COLS}, json_group_object(i.source, i.source_id)
             FROM tracks t JOIN track_ids i ON i.track_id = t.id {filter}
             GROUP BY t.id ORDER BY t.artist COLLATE NOCASE, t.title COLLATE NOCASE, t.id"
        ))?;
        Ok(stmt.query_map(rusqlite::params_from_iter(only), to_track)?.collect::<rusqlite::Result<_>>()?)
    }

    /// Music or not for every track, by today's rules (musicness.rs `judge`, talk channels), the user's choice first.
    /// Stored words stay as imported: better rules apply to old imports without a migration. ~15 ms for 3,000 tracks.
    pub fn music_words(&self) -> Result<HashMap<i64, Musicness>> {
        self.words_of(None)
    }

    /// `music_words` of `only` these ids (JSON array). Exact for whole channels only (`channel_members`).
    pub(super) fn words_of(&self, only: Option<&str>) -> Result<HashMap<i64, Musicness>> {
        let filter = if only.is_some() { "WHERE t.id IN (SELECT value FROM json_each(?1))" } else { "" };
        let mut stmt = self.db.prepare_cached(&format!(
            "SELECT t.id, t.title, t.artist, t.duration_ms, t.musicness,
                    EXISTS (SELECT 1 FROM track_ids i WHERE i.track_id = t.id AND i.source != 'youtube')
             FROM tracks t {filter}"
        ))?;
        struct Seen {
            id: i64,
            title: String,
            artist: String,
            duration_ms: Option<u32>,
            stored: Option<String>,
            other_source: bool,
        }
        let rows: Vec<Seen> = stmt
            .query_map(rusqlite::params_from_iter(only), |r| Ok(Seen { id: r.get(0)?, title: r.get(1)?, artist: r.get(2)?, duration_ms: r.get(3)?, stored: r.get(4)?, other_source: r.get(5)? }))?
            .collect::<rusqlite::Result<_>>()?;
        let mut out = HashMap::with_capacity(rows.len());
        let mut doubts = Vec::new();
        for t in &rows {
            let word = match t.stored.as_deref() {
                Some(m) if m.starts_with(USER) => Musicness::parse(&m[USER.len()..]),
                // Local files, Spotify, Apple: songs.
                m if t.other_source => m.and_then(Musicness::parse).or(Some(Musicness::Music)),
                m => {
                    let w = crate::musicness::judge(m.and_then(Musicness::parse), &crate::musicness::Clues { title: &t.title, channel: &t.artist, duration_ms: t.duration_ms, ..Default::default() });
                    if w == Musicness::Unsure {
                        doubts.push((t.id, t.artist.as_str()));
                    }
                    Some(w)
                }
            };
            if let Some(w) = word {
                out.insert(t.id, w);
            }
        }
        let talk = crate::musicness::talk_channels(rows.iter().filter_map(|t| out.get(&t.id).map(|w| (t.artist.as_str(), *w))));
        for (id, artist) in doubts {
            if talk.contains(&artist.trim().to_lowercase()) {
                out.insert(id, Musicness::NotMusic);
            }
        }
        Ok(out)
    }

    /// Rows with today's musicness (`music_words`), judged among `group` (JSON ids: every song of their channels), or
    /// the whole library.
    pub(super) fn judged(&self, mut rows: Vec<LibraryTrack>, group: Option<&str>) -> Result<Vec<LibraryTrack>> {
        let words = self.words_of(group)?;
        for t in &mut rows {
            t.track.musicness = words.get(&t.id).copied().or(t.track.musicness);
        }
        self.mark_books(&mut rows)?;
        Ok(rows)
    }

    /// Ids of every song (library list or not) of these channels: what `words_of` needs to judge them exactly.
    pub(super) fn channel_members(&self, channels: &std::collections::HashSet<String>) -> Result<Vec<i64>> {
        if channels.is_empty() {
            return Ok(Vec::new());
        }
        let mut stmt = self.db.prepare_cached("SELECT id, artist FROM tracks")?;
        let rows = stmt.query_map([], |r| Ok((r.get::<_, i64>(0)?, r.get::<_, String>(1)?)))?;
        let mut out = Vec::new();
        for row in rows {
            let (id, artist) = row?;
            if channels.contains(&channel(&artist)) {
                out.push(id);
            }
        }
        Ok(out)
    }

    /// The UI read the whole library: changes logged until now are in it.
    pub fn forget_changes(&self) -> Result<()> {
        self.db.execute("DELETE FROM changed", [])?;
        self.history_read.store(self.versions.history(), std::sync::atomic::Ordering::Relaxed);
        Ok(())
    }

    /// What changed since the last read (this one or `forget_changes`), log emptied once it is all read. None = more
    /// than `max` songs to send: read it whole (log kept until then).
    pub fn take_changes(&self, max: usize) -> Result<Option<Changes>> {
        let logged: Vec<(i64, i64, String)> = self.db.prepare_cached("SELECT kind, id, artist FROM changed")?.query_map([], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)))?.collect::<rusqlite::Result<_>>()?;
        let (lists, songs): (Vec<_>, Vec<_>) = logged.into_iter().partition(|(kind, ..)| *kind == 1);
        if songs.len() > max {
            return Ok(None);
        }
        let songs_json = ids_json(songs.iter().map(|(_, id, _)| *id));
        // Channels before (logged) and now: a song in or out can turn its whole channel to talk or back.
        let mut channels: std::collections::HashSet<String> = songs.iter().filter(|(.., a)| !a.is_empty()).map(|(.., a)| channel(a)).collect();
        let mut now = self.db.prepare_cached("SELECT artist FROM tracks WHERE id IN (SELECT value FROM json_each(?1))")?;
        for artist in now.query_map([&songs_json], |r| r.get::<_, String>(0))? {
            channels.insert(channel(&artist?));
        }
        let group = self.channel_members(&channels)?;
        if group.len() > max {
            return Ok(None);
        }
        let group = ids_json(group);
        let tracks = self.judged(self.track_rows(Some(&group))?, Some(&group))?;
        let shown: BTreeSet<i64> = tracks.iter().map(|t| t.id).collect();
        let gone: Vec<i64> = songs.iter().map(|(_, id, _)| *id).filter(|id| !shown.contains(id)).collect::<BTreeSet<_>>().into_iter().collect();
        let lists: BTreeSet<i64> = lists.into_iter().map(|(_, id, _)| id).collect();
        let playlists = self.playlist_rows(Some(&ids_json(lists.iter().copied())))?;
        let orders = playlists.iter().map(|p| Ok((p.id, self.playlist_track_ids(p.id)?))).collect::<Result<_>>()?;
        let playlists_gone = lists.into_iter().filter(|id| !playlists.iter().any(|p| p.id == *id)).collect();
        let history = self.history_read.load(std::sync::atomic::Ordering::Relaxed) != self.versions.history();
        self.forget_changes()?;
        // A song that went may have been folded into another: the journal comes along then, and only then.
        let merged: Vec<(i64, i64)> = if gone.is_empty() { Vec::new() } else { self.merged_ids()? };
        Ok(Some(Changes { tracks, gone, playlists, playlists_gone, orders, history, merged }))
    }

    /// A local file's tags rewritten by the user (Edit song info): its row follows (rescans only fill gaps).
    /// Local songs whose tags give no tempo or no key: id and file.
    pub fn untimed_local(&self) -> Result<Vec<(i64, String)>> {
        let mut stmt = self.db.prepare("SELECT i.track_id, i.source_id FROM track_ids i JOIN tracks t ON t.id = i.track_id WHERE i.source = 'local' AND (t.bpm IS NULL OR t.key IS NULL) ORDER BY i.track_id")?;
        Ok(stmt.query_map([], |r| Ok((r.get(0)?, r.get(1)?)))?.collect::<rusqlite::Result<_>>()?)
    }

    /// A guessed tempo (from the sound, Settings › Playback › Estimate tempo): only where no tag gave one, never over it.
    pub fn guess_tempo(&self, id: i64, bpm: u32) -> Result<()> {
        self.db.prepare_cached("UPDATE tracks SET bpm = ?1 WHERE id = ?2 AND bpm IS NULL")?.execute(params![bpm, id])?;
        Ok(())
    }

    /// A guessed key (from the sound, with the tempo guess): only where no tag gave one, never over it.
    pub fn guess_key(&self, id: i64, key: &str) -> Result<()> {
        self.db.prepare_cached("UPDATE tracks SET key = ?1 WHERE id = ?2 AND key IS NULL")?.execute(params![key, id])?;
        Ok(())
    }

    /// A local file's tempo and key, as its tags say now (a scan). Unchanged: nothing written.
    pub fn set_tempo_key(&self, id: i64, bpm: Option<u32>, key: Option<&str>) -> Result<()> {
        self.db.prepare_cached("UPDATE tracks SET bpm = ?1, key = ?2 WHERE id = ?3 AND (bpm, key) IS NOT (?1, ?2)")?.execute(params![bpm, key, id])?;
        Ok(())
    }

    /// A local file's chapters, as the scan counted them (none kept as NULL). Unchanged: nothing written.
    pub(super) fn set_chapters(&self, id: i64, chapters: u32) -> Result<()> {
        let chapters = (chapters > 0).then_some(chapters);
        self.db.prepare_cached("UPDATE tracks SET chapters = ?1 WHERE id = ?2 AND chapters IS NOT ?1")?.execute(params![chapters, id])?;
        Ok(())
    }

    /// A local file's genre and year, as its tags say now (a scan, Edit song info). Unchanged: nothing written.
    pub fn set_genre_year(&self, id: i64, genre: Option<&str>, year: Option<u32>) -> Result<()> {
        self.db.prepare_cached("UPDATE tracks SET genre = ?1, year = ?2 WHERE id = ?3 AND (genre, year) IS NOT (?1, ?2)")?.execute(params![genre, year, id])?;
        Ok(())
    }

    pub fn set_details(&self, id: i64, title: &str, artist: &str, album: Option<&str>) -> Result<()> {
        let n = self.db.execute("UPDATE tracks SET title = ?1, artist = ?2, album = ?3, match_key = ?4 WHERE id = ?5", params![title, artist, album, match_key(title, artist), id])?;
        anyhow::ensure!(n == 1, "Song not found");
        Ok(())
    }

    /// The user says these are music (true) or not (false), above any guess. None = back to the guess.
    pub fn set_music(&self, ids: &[i64], music: Option<bool>) -> Result<()> {
        self.tx(|| {
            for id in ids {
                match music {
                    Some(m) => {
                        let word = if m { Musicness::Music } else { Musicness::NotMusic };
                        self.db.execute("UPDATE tracks SET musicness = ?1 WHERE id = ?2", params![format!("{USER}{}", word.as_str()), id])?;
                    }
                    None => {
                        self.db.execute("UPDATE tracks SET musicness = NULL WHERE id = ?1 AND musicness LIKE 'user:%'", [id])?;
                    }
                }
            }
            Ok(())
        })
    }
}
