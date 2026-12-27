use super::*;

fn spotify() -> Track {
    Track {
        title: "Get Lucky (feat. Pharrell Williams)".into(),
        artist: "Daft Punk, Pharrell Williams".into(),
        album: Some("Random Access Memories".into()),
        duration_ms: Some(248_000),
        isrc: Some("USQX91300108".into()),
        ids: BTreeMap::from([(Source::Spotify, "2Foc5Q5nqNiosCNqttzHof".into())]),
        art: Some("https://cdn.example/ram".into()),
        musicness: None,
        explicit: false,
    }
}

fn youtube() -> Track {
    Track {
        title: "Get Lucky (Official Audio)".into(),
        artist: "Daft Punk".into(),
        duration_ms: Some(250_000),
        ids: BTreeMap::from([(Source::Youtube, "5NV6Rdv1a3I".into())]),
        ..Default::default()
    }
}

fn served(key: &str, n: usize) -> Vec<Track> {
    (0..n).map(|i| Track { title: format!("Song {i} of {key}"), artist: format!("Artist {}", i % 50), album: Some(format!("Album {}", i / 10)), duration_ms: Some(200_000 + i as u32), ids: BTreeMap::from([(Source::Server, format!("{key}:tr-{i}"))]), ..Default::default() }).collect()
}

#[test]
fn a_servers_songs_mirror_its_sync_and_join_the_same_songs_from_elsewhere() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.upsert_track(&spotify())?;
    let mut songs = served("s1", 3);
    // Same song as the Spotify one (ISRC): one row with both sources.
    songs.push(Track { ids: BTreeMap::from([(Source::Server, "s1:lucky".into())]), ..spotify() });
    assert_eq!(lib.replace_server("s1", &songs, true)?, 4);
    // Another server's songs are its own.
    lib.replace_server("s2", &served("s2", 2), true)?;
    let all = lib.tracks()?;
    assert_eq!(all.len(), 6);
    let lucky = all.iter().find(|t| t.track.ids.contains_key(&Source::Spotify)).unwrap();
    assert_eq!(lucky.track.ids.get(&Source::Server).map(String::as_str), Some("s1:lucky"));
    // Next sync: one song gone from the server; the Spotify song stays, without the server.
    lib.replace_server("s1", &served("s1", 3), true)?;
    let all = lib.tracks()?;
    assert_eq!(all.len(), 6);
    assert!(all.iter().all(|t| t.track.ids.get(&Source::Server).is_none_or(|id| id != "s1:lucky")));
    // Signed out: its songs and lists go, the other server's stay.
    lib.save_playlist(Source::Server, "s1:pl-1", "Road", &served("s1", 2))?;
    lib.save_playlist(Source::Server, "s2:pl-1", "Road", &served("s2", 1))?;
    lib.drop_server_playlists("s1", &[])?;
    lib.replace_server("s1", &[], true)?;
    assert_eq!(lib.tracks()?.len(), 3);
    assert_eq!(lib.playlists()?.iter().filter(|p| p.source == Source::Server).count(), 1);
    Ok(())
}

#[test]
fn ten_thousand_server_songs_land_in_one_write() -> Result<()> {
    let lib = Library::in_memory()?;
    let songs = served("s1", 10_000);
    let started = std::time::Instant::now();
    assert_eq!(lib.replace_server("s1", &songs, true)?, 10_000);
    // Again (the next sync): nothing new, quicker.
    lib.replace_server("s1", &songs, true)?;
    assert_eq!(lib.tracks()?.len(), 10_000);
    // Debug build: generous. Async command, so never on the window's thread anyway.
    assert!(started.elapsed() < std::time::Duration::from_secs(60), "{:?}", started.elapsed());
    Ok(())
}

#[test]
fn a_partial_read_of_a_server_drops_nothing() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.replace_server("s1", &served("s1", 3), true)?;
    let played = lib.tracks()?.into_iter().find(|t| t.track.ids.get(&Source::Server).is_some_and(|id| id == "s1:tr-2")).unwrap().id;
    lib.record_play(&crate::history::Play { track_id: played, started_at: 1, listened_ms: 200_000, completed: true, ..Default::default() })?;
    // Albums failed to come: only the first song read. The others stay, with their plays.
    assert_eq!(lib.replace_server("s1", &served("s1", 1), false)?, 3);
    assert_eq!(lib.tracks()?.len(), 3);
    assert_eq!(lib.play_stats()?.get(&played).map(|s| s.0), Some(1));
    // A whole read without them: they go.
    assert_eq!(lib.replace_server("s1", &served("s1", 1), true)?, 1);
    assert_eq!(lib.tracks()?.len(), 1);
    Ok(())
}

#[test]
fn a_playlist_made_here_becomes_its_servers_once_created_there() -> Result<()> {
    let lib = Library::in_memory()?;
    let id = lib.edit_playlist(PlaylistEdit::Create { name: "Road".into() })?.unwrap();
    lib.adopt_playlist(id, Source::Server, "s1:pl-9")?;
    let p = lib.playlists()?.into_iter().find(|p| p.id == id).unwrap();
    assert_eq!((p.source, p.source_id.as_str(), p.custom), (Source::Server, "s1:pl-9", false));
    // Already a service's: no second adoption.
    assert!(lib.adopt_playlist(id, Source::Server, "s1:pl-10").is_err());
    Ok(())
}

#[test]
fn a_server_playlist_gone_from_it_goes_here() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.save_playlist(Source::Server, "s1:a", "A", &served("s1", 2))?;
    lib.save_playlist(Source::Server, "s1:b", "B", &served("s1", 2))?;
    lib.drop_server_playlists("s1", &["s1:a".into()])?;
    let names: Vec<String> = lib.playlists()?.into_iter().map(|p| p.name).collect();
    assert_eq!(names, ["A"]);
    Ok(())
}

#[test]
fn a_servers_songs_are_seen_whoever_synced_them() -> Result<()> {
    let lib = Library::in_memory()?;
    assert!(!lib.has_server_songs("s1")?);
    lib.upsert_track(&Track { title: "Nightcall".into(), artist: "Kavinsky".into(), ids: BTreeMap::from([(Source::Server, "s1:a".into())]), ..Default::default() })?;
    assert!(lib.has_server_songs("s1")? && !lib.has_server_songs("s")?);
    lib.replace_server("s1", &[], true)?;
    assert!(!lib.has_server_songs("s1")?);
    Ok(())
}

#[test]
fn merging_duplicates_keeps_the_later_rating() -> Result<()> {
    let lib = Library::in_memory()?;
    let song = |video: &str| lib.upsert_track(&Track { title: video.into(), artist: "Kavinsky".into(), ids: BTreeMap::from([(Source::Youtube, video.into())]), ..Default::default() });
    let (keep, dupe, older) = (song("v1")?, song("v2")?, song("v3")?);
    for (id, stars, at) in [(keep, 4, 10), (dupe, 9, 20), (older, 2, 5)] {
        lib.db.execute("INSERT INTO track_ratings (track_id, stars, at) VALUES (?1, ?2, ?3)", params![id, stars, at])?;
        lib.db.execute("INSERT INTO track_prefs (track_id, pref, at) VALUES (?1, ?2, ?3)", params![id, if id == dupe { "less" } else { "normal" }, at])?;
    }
    lib.merge_tracks(keep, &[dupe, older])?;
    assert_eq!(lib.play_stats()?[&keep].2, 9);
    assert_eq!(lib.db.query_row("SELECT pref FROM track_prefs", [], |row| row.get::<_, String>(0))?, "less");
    // Rated then unrated on a copy, later: the song's own stars stay, with the later time (Sync Mode compares it).
    let copy = song("v4")?;
    for (table, column, empty) in [("track_ratings", "stars", "0"), ("track_prefs", "pref", "'normal'")] {
        lib.db.execute(&format!("INSERT INTO {table} (track_id, {column}, at) VALUES (?1, {empty}, 30)"), [copy])?;
    }
    lib.merge_tracks(keep, &[copy])?;
    assert_eq!(lib.db.query_row("SELECT stars, at FROM track_ratings", [], |row| Ok((row.get(0)?, row.get(1)?)))?, (9, 30));
    assert_eq!(lib.db.query_row("SELECT pref, at FROM track_prefs", [], |row| Ok((row.get::<_, String>(0)?, row.get(1)?)))?, ("less".to_string(), 30));
    Ok(())
}

#[test]
fn merging_duplicates_keeps_everything_on_one_song() -> Result<()> {
    let lib = Library::in_memory()?;
    let mut video = Track { title: "Nightcall (Official Video)".into(), artist: "Kavinsky".into(), album: None, duration_ms: Some(300_000), isrc: None, ids: BTreeMap::from([(Source::Youtube, "v1".into())]), art: None, musicness: None, explicit: false };
    let a = lib.upsert_track(&video)?;
    video.title = "Nightcall".into();
    video.duration_ms = Some(258_000);
    video.album = Some("OutRun".into());
    video.ids = BTreeMap::from([(Source::Spotify, "s1".into())]);
    let b = lib.upsert_track(&video)?;
    assert_ne!(a, b);
    let pl = lib.edit_playlist(PlaylistEdit::Create { name: "Night".into() })?.unwrap();
    lib.edit_playlist(PlaylistEdit::Add { id: pl, track_ids: vec![b] })?;
    lib.merge_tracks(a, &[b])?;
    let all = lib.tracks()?;
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].track.ids.len(), 2);
    assert_eq!(all[0].track.album.as_deref(), Some("OutRun"));
    assert!(all[0].added_at.is_some_and(|t| t > 1_700_000_000), "new songs get a real date");
    assert_eq!(lib.playlist_track_ids(pl)?, [a]);
    assert!(lib.merge_tracks(999, &[a]).is_err());
    Ok(())
}

#[test]
fn dedupes_by_isrc_across_sources() -> Result<()> {
    let lib = Library::in_memory()?;
    let a = lib.upsert_track(&spotify())?;
    let b = lib.upsert_track(&Track { isrc: Some("usqx91300108".into()), ..youtube() })?;
    assert_eq!(a, b);
    let all = lib.tracks()?;
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].track.ids.len(), 2);
    Ok(())
}

#[test]
fn dedupes_by_fuzzy_without_isrc() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.upsert_track(&spotify())?;
    lib.upsert_track(&youtube())?;
    assert_eq!(lib.tracks()?.len(), 1);
    Ok(())
}

#[test]
fn keeps_different_isrc_apart() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.upsert_track(&spotify())?;
    lib.upsert_track(&Track {
        isrc: Some("USQX91300999".into()),
        ids: BTreeMap::from([(Source::Spotify, "other".into())]),
        ..spotify()
    })?;
    assert_eq!(lib.tracks()?.len(), 2);
    Ok(())
}

#[test]
fn merges_rows_when_match_links_them() -> Result<()> {
    let lib = Library::in_memory()?;
    // Long-intro clip: duration too far for fuzzy, stays separate…
    let clip = Track { duration_ms: Some(300_000), ..youtube() };
    lib.upsert_track(&spotify())?;
    lib.upsert_track(&clip)?;
    assert_eq!(lib.tracks()?.len(), 2);
    let pid = lib.save_playlist(Source::Youtube, "PL1", "Mix", std::slice::from_ref(&clip))?;
    // …until YouTube → Spotify match links both ids.
    let mut linked = clip.clone();
    linked.isrc = spotify().isrc;
    linked.ids.extend(spotify().ids);
    lib.upsert_track(&linked)?;
    let all = lib.tracks()?;
    assert_eq!(all.len(), 1);
    assert_eq!(all[0].track.isrc.as_deref(), Some("USQX91300108"));
    assert_eq!(all[0].track.album.as_deref(), Some("Random Access Memories"));
    assert_eq!(lib.playlist_tracks(pid)?.iter().map(|t| t.id).collect::<Vec<_>>(), vec![all[0].id]);
    Ok(())
}

#[test]
fn imported_mirror_takes_tracks_custom_edit_still_refuses() -> Result<()> {
    let lib = Library::in_memory()?;
    let pid = lib.save_playlist(Source::Youtube, "PL1", "Mix", &[youtube()])?;
    let other = lib.upsert_track(&spotify())?;
    lib.append_to_imported(pid, &[other])?;
    assert_eq!(lib.playlist_tracks(pid)?.len(), 2);
    assert!(lib.edit_playlist(PlaylistEdit::Move { id: pid, from: 0, to: 1 }).is_err());
    // YouTube playlist: newest on top.
    assert_eq!(lib.playlist_orders()?[&pid][0], other);
    Ok(())
}

#[test]
fn many_rows_leave_a_playlist_in_one_edit_and_come_back_where_they_were() -> Result<()> {
    let lib = Library::in_memory()?;
    let id = lib.edit_playlist(PlaylistEdit::Create { name: "Road".into() })?.unwrap();
    let ids: Vec<i64> = (1..=4).map(|n| lib.upsert_track(&song(n))).collect::<Result<_>>()?;
    let [a, b, c, d] = ids[..] else { unreachable!() };
    // One song twice: only the row picked goes.
    lib.edit_playlist(PlaylistEdit::Add { id, track_ids: vec![a, b, a, c, d] })?;
    lib.edit_playlist(PlaylistEdit::RemoveMany { id, rows: vec![(4, d), (0, a), (1, b)] })?;
    assert_eq!(lib.playlist_orders()?[&id], vec![a, c]);
    lib.edit_playlist(PlaylistEdit::PutBack { id, rows: vec![(0, a), (1, b), (4, d)] })?;
    assert_eq!(lib.playlist_orders()?[&id], vec![a, b, a, c, d]);
    // Shorter since: at its end.
    lib.edit_playlist(PlaylistEdit::RemoveMany { id, rows: vec![(1, b), (2, a), (3, c), (4, d)] })?;
    lib.edit_playlist(PlaylistEdit::PutBack { id, rows: vec![(4, d)] })?;
    assert_eq!(lib.playlist_orders()?[&id], vec![a, d]);
    // A service's playlist: refused, as one row is.
    let theirs = lib.save_playlist(Source::Youtube, "PL1", "Mix", &[song(1), song(2)])?;
    assert!(lib.edit_playlist(PlaylistEdit::RemoveMany { id: theirs, rows: vec![(0, lib.playlist_orders()?[&theirs][0])] }).is_err());
    assert_eq!(lib.playlist_orders()?[&theirs].len(), 2);
    Ok(())
}

#[test]
fn rows_that_moved_since_they_were_picked_are_not_removed() -> Result<()> {
    let lib = Library::in_memory()?;
    let id = lib.edit_playlist(PlaylistEdit::Create { name: "Road".into() })?.unwrap();
    let ids: Vec<i64> = (1..=4).map(|n| lib.upsert_track(&song(n))).collect::<Result<_>>()?;
    lib.edit_playlist(PlaylistEdit::Add { id, track_ids: ids.clone() })?;
    let picked = vec![(0, ids[0]), (1, ids[1])];
    lib.edit_playlist(PlaylistEdit::RemoveMany { id, rows: picked.clone() })?;
    // Asked again before the list on screen followed: the songs now in those rows stay, and so on past the end.
    for stale in [picked, vec![(0, ids[2]), (1, ids[1])], vec![(3, ids[3])]] {
        assert!(lib.edit_playlist(PlaylistEdit::RemoveMany { id, rows: stale }).unwrap_err().to_string().starts_with("This playlist has just changed"));
        assert_eq!(lib.playlist_orders()?[&id], ids[2..]);
    }
    Ok(())
}

#[test]
fn undo_puts_back_the_songs_still_in_the_library() -> Result<()> {
    let lib = Library::in_memory()?;
    let id = lib.edit_playlist(PlaylistEdit::Create { name: "Road".into() })?.unwrap();
    let ids: Vec<i64> = (1..=4).map(|n| lib.upsert_track(&song(n))).collect::<Result<_>>()?;
    lib.edit_playlist(PlaylistEdit::Add { id, track_ids: ids.clone() })?;
    let rows = vec![(0, ids[0]), (2, ids[2])];
    lib.edit_playlist(PlaylistEdit::RemoveMany { id, rows: rows.clone() })?;
    lib.remove_track(ids[0])?;
    // Merged into another meanwhile (Find duplicates, a sync): that one takes its row.
    let kept = lib.upsert_track(&song(5))?;
    lib.merge_tracks(kept, &[ids[2]])?;
    lib.edit_playlist(PlaylistEdit::PutBack { id, rows })?;
    assert_eq!(lib.playlist_orders()?[&id], vec![ids[1], kept, ids[3]]);
    // Merged into a song the list has: once, as a merge leaves it.
    let rows = vec![(1, kept)];
    lib.edit_playlist(PlaylistEdit::RemoveMany { id, rows: rows.clone() })?;
    lib.merge_tracks(ids[3], &[kept])?;
    lib.edit_playlist(PlaylistEdit::PutBack { id, rows })?;
    assert_eq!(lib.playlist_orders()?[&id], vec![ids[1], ids[3]]);
    Ok(())
}

#[test]
fn a_song_the_service_already_has_is_never_marked_as_added_here() -> Result<()> {
    let lib = Library::in_memory()?;
    let pid = lib.save_playlist(Source::Spotify, "p1", "Road trip", &[song(1)])?;
    let theirs = lib.playlist_orders()?[&pid][0];
    lib.edit_playlist(PlaylistEdit::Add { id: pid, track_ids: vec![theirs] })?;
    assert_eq!(lib.playlists()?.into_iter().find(|p| p.id == pid).unwrap().added, None);
    // So it stays the service's: Remove is refused, and it is still there.
    assert!(lib.edit_playlist(PlaylistEdit::RemoveTrack { id: pid, track_id: theirs }).unwrap_err().to_string().contains("Imported playlist"));
    assert_eq!(lib.playlist_orders()?[&pid], vec![theirs]);
    Ok(())
}

#[test]
fn a_song_added_here_to_an_imported_playlist_stays_through_its_imports_and_alone_can_leave() -> Result<()> {
    let lib = Library::in_memory()?;
    let pid = lib.save_playlist(Source::Spotify, "p1", "Road trip", &[song(1)])?;
    let mine = lib.upsert_track(&spotify())?;
    lib.edit_playlist(PlaylistEdit::Add { id: pid, track_ids: vec![mine, mine] })?;
    assert_eq!(lib.playlist_orders()?[&pid].len(), 2, "once, at the bottom (Spotify grows there)");
    // Spotify adds a song: the next import keeps the one added here, after the service's own.
    lib.save_playlist(Source::Spotify, "p1", "Road trip", &[song(1), song(2)])?;
    let order = lib.playlist_orders()?[&pid].clone();
    assert_eq!((order.len(), order[2]), (3, mine));
    assert_eq!(lib.playlists()?.into_iter().find(|p| p.id == pid).unwrap().added, Some(vec![mine]));
    // The service's songs stay read-only; the one added here leaves for good.
    assert!(lib.edit_playlist(PlaylistEdit::RemoveTrack { id: pid, track_id: order[0] }).is_err());
    lib.edit_playlist(PlaylistEdit::RemoveTrack { id: pid, track_id: mine })?;
    lib.save_playlist(Source::Spotify, "p1", "Road trip", &[song(1), song(2)])?;
    assert_eq!(lib.playlist_orders()?[&pid].len(), 2);
    assert_eq!(lib.playlists()?.into_iter().find(|p| p.id == pid).unwrap().added, None);
    // A newest-first list (YouTube) takes it on top, and keeps it there; never YouTube's own likes.
    let yt = lib.save_playlist(Source::Youtube, "PL2", "Mix", &[song(3)])?;
    lib.edit_playlist(PlaylistEdit::Add { id: yt, track_ids: vec![mine] })?;
    lib.save_playlist(Source::Youtube, "PL2", "Mix", &[song(4), song(3)])?;
    assert_eq!(lib.playlist_orders()?[&yt][0], mine);
    let likes = lib.save_playlist(Source::Youtube, "LM", "Liked Music", &[song(5)])?;
    assert!(lib.edit_playlist(PlaylistEdit::Add { id: likes, track_ids: vec![mine] }).is_err());
    Ok(())
}

#[test]
fn a_song_added_here_takes_the_services_place_once_the_service_holds_it() -> Result<()> {
    for (source, newest_first) in [(Source::Youtube, true), (Source::Spotify, false)] {
        let lib = Library::in_memory()?;
        let list = lib.save_playlist(source, "p1", "Road trip", &[song(1), song(2)])?;
        assert_eq!(lib.order_of(list)?.0, newest_first);
        let mine = lib.upsert_track(&song(9))?;
        lib.edit_playlist(PlaylistEdit::Add { id: list, track_ids: vec![mine] })?;
        let order = lib.playlist_orders()?[&list].clone();
        assert_eq!(if newest_first { order[0] } else { order[2] }, mine);
        lib.save_playlist(source, "p1", "Road trip", &[song(1), song(9), song(2)])?;
        assert_eq!(lib.playlist_orders()?[&list][1], mine);
    }
    Ok(())
}

/// Titles of an imported playlist, top to bottom.
fn titles_in(lib: &Library, list: i64) -> Result<Vec<String>> {
    Ok(lib.playlist_tracks(list)?.into_iter().map(|t| t.track.title).collect())
}

#[test]
fn songs_new_on_the_service_come_above_those_sent_from_here_before() -> Result<()> {
    let lib = Library::in_memory()?;
    let sync = |songs: &[u32]| lib.save_playlist(Source::Youtube, "p1", "Road trip", &songs.iter().map(|n| song(*n)).collect::<Vec<_>>());
    let list = sync(&[1, 2])?;
    let sent = lib.upsert_track(&song(9))?;
    lib.add_sent_songs(list, &[sent])?;
    sync(&[9, 1, 2])?;
    sync(&[5, 9, 1, 2])?;
    assert_eq!(titles_in(&lib, list)?, ["Song 5", "Song 9", "Song 1", "Song 2"]);
    Ok(())
}

#[test]
fn a_sent_song_the_service_put_at_the_oldest_end_keeps_its_place_here() -> Result<()> {
    let lib = Library::in_memory()?;
    let sync = |songs: &[u32]| lib.save_playlist(Source::Youtube, "p1", "Road trip", &songs.iter().map(|n| song(*n)).collect::<Vec<_>>());
    let list = sync(&[1, 2])?;
    let sent = lib.upsert_track(&song(9))?;
    lib.add_sent_songs(list, &[sent])?;
    sync(&[1, 2, 9])?;
    assert_eq!(titles_in(&lib, list)?, ["Song 9", "Song 1", "Song 2"]);
    // A newer song goes above it, and stays there at the next sync.
    for _ in 0..2 {
        sync(&[5, 1, 2, 9])?;
        assert_eq!(titles_in(&lib, list)?, ["Song 5", "Song 9", "Song 1", "Song 2"]);
    }
    // A list that grows at the bottom (Spotify): the same, the other way up.
    let sync = |songs: &[u32]| lib.save_playlist(Source::Spotify, "p2", "Road trip", &songs.iter().map(|n| song(*n)).collect::<Vec<_>>());
    let list = sync(&[1, 2])?;
    lib.add_sent_songs(list, &[sent])?;
    sync(&[9, 1, 2])?;
    assert_eq!(titles_in(&lib, list)?, ["Song 1", "Song 2", "Song 9"]);
    sync(&[9, 1, 2, 5])?;
    assert_eq!(titles_in(&lib, list)?, ["Song 1", "Song 2", "Song 9", "Song 5"]);
    Ok(())
}

/// A YouTube playlist (or, `newest_first` off, one that grows at the bottom) with songs sent from here on the given days.
/// Every other song of `service` came by an import, on `imported`'s day when it has one there.
struct Dated {
    lib: Library,
    source: Source,
}

impl Dated {
    const DAY_MS: i64 = 86_400_000;

    fn new(source: Source, sent: &[(u32, i64)]) -> Result<Self> {
        let dated = Self { lib: Library::in_memory()?, source };
        let list = dated.sync(&[1])?;
        for (n, day) in sent {
            let id = dated.lib.upsert_track(&song(*n))?;
            dated.lib.add_sent_songs(list, &[id])?;
            dated.lib.db.execute("UPDATE playlist_added SET at = ?1 WHERE track_id = ?2", params![day * Self::DAY_MS, id])?;
        }
        Ok(dated)
    }

    /// Added here on `day`, not on the service.
    fn add(&self, n: u32, day: i64) -> Result<()> {
        let id = self.lib.upsert_track(&song(n))?;
        let list = self.lib.playlists()?[0].id;
        self.lib.edit_playlist(PlaylistEdit::Add { id: list, track_ids: vec![id] })?;
        self.lib.db.execute("UPDATE playlist_added SET at = ?1 WHERE track_id = ?2", params![day * Self::DAY_MS, id])?;
        Ok(())
    }

    fn imported(&self, n: u32, day: i64) -> Result<()> {
        let id = self.lib.upsert_track(&song(n))?;
        self.lib.db.execute("UPDATE tracks SET added_at = ?1 WHERE id = ?2", params![day * Self::DAY_MS / 1000, id])?;
        Ok(())
    }

    /// `service`: newest first, whichever end the source grows at.
    fn sync(&self, service: &[u32]) -> Result<i64> {
        let mut songs: Vec<Track> = service.iter().map(|n| song(*n)).collect();
        if self.source != Source::Youtube {
            songs.reverse();
        }
        self.lib.save_playlist(self.source, "p1", "Road trip", &songs)
    }

    /// The list after this import, newest first, the same once imported again.
    fn after(&self, service: &[u32]) -> Result<Vec<u32>> {
        let read = |list| -> Result<Vec<u32>> {
            let mut numbers: Vec<u32> = titles_in(&self.lib, list)?.iter().map(|title| title.trim_start_matches("Song ").parse().unwrap()).collect();
            if self.source != Source::Youtube {
                numbers.reverse();
            }
            Ok(numbers)
        };
        let first = read(self.sync(service)?)?;
        assert_eq!(read(self.sync(service)?)?, first, "a second import moves nothing");
        Ok(first)
    }
}

#[test]
fn a_song_only_here_goes_down_to_its_date() -> Result<()> {
    for source in [Source::Youtube, Source::Spotify] {
        let dated = Dated::new(source, &[(10, 10), (20, 20)])?;
        dated.imported(50, 30)?;
        // Song 7 was in the library long before: its place says nothing of when it joined the list.
        dated.imported(7, 1)?;
        for (n, day) in [(15, 15), (25, 25), (5, 5), (35, 35)] {
            dated.add(n, day)?;
        }
        // Between two songs sent; under what came by an import since; older than all sent; the newest of all.
        assert_eq!(dated.after(&[7, 50, 20, 10, 1])?, [35, 7, 50, 25, 20, 15, 10, 5, 1]);
    }
    Ok(())
}

#[test]
fn a_sent_song_the_service_shows_among_newer_ones_goes_down_to_its_date() -> Result<()> {
    let dated = Dated::new(Source::Youtube, &[(10, 10), (11, 11), (20, 20), (21, 21), (22, 22), (23, 23), (24, 24), (25, 25), (26, 26)])?;
    let rest = [26, 25, 24, 23, 22, 21, 20, 11, 1];
    assert_eq!(dated.after(&[&[10, 50][..], &rest].concat())?, [50, 26, 25, 24, 23, 22, 21, 20, 11, 10, 1]);
    // Not only on top: another song came above it on the service.
    assert_eq!(dated.after(&[&[60, 10, 50][..], &rest].concat())?, [60, 50, 26, 25, 24, 23, 22, 21, 20, 11, 10, 1]);
    Ok(())
}

#[test]
fn a_list_in_an_order_of_the_users_own_is_left_as_the_service_shows_it() -> Result<()> {
    let dated = Dated::new(Source::Youtube, &[(10, 10), (20, 20), (30, 30), (40, 40)])?;
    assert_eq!(dated.after(&[10, 30, 20, 40, 1])?, [10, 30, 20, 40, 1]);
    // Nothing tells where a song only here goes then: the newest end.
    dated.add(15, 15)?;
    assert_eq!(dated.after(&[10, 30, 20, 40, 1])?, [15, 10, 30, 20, 40, 1]);
    Ok(())
}

#[test]
fn a_copy_keeps_the_end_its_newest_songs_are_on() -> Result<()> {
    let lib = Library::in_memory()?;
    let added = lib.upsert_track(&song(9))?;
    // YouTube shows the newest first, Spotify last: a song added to the copy joins the newest end too.
    for (source, newest_first, expected) in [(Source::Youtube, true, ["Song 9", "Song 1", "Song 2"]), (Source::Spotify, false, ["Song 1", "Song 2", "Song 9"])] {
        let list = lib.save_playlist(source, "p1", "Road trip", &[song(1), song(2)])?;
        let copy = lib.edit_playlist(PlaylistEdit::Duplicate { id: list, name: "Copy".into() })?.unwrap();
        assert_eq!(titles_in(&lib, copy)?, ["Song 1", "Song 2"]);
        assert_eq!(lib.playlists()?.into_iter().find(|p| p.id == copy).unwrap().newest_first, newest_first);
        lib.edit_playlist(PlaylistEdit::Add { id: copy, track_ids: vec![added] })?;
        assert_eq!(titles_in(&lib, copy)?, expected);
    }
    Ok(())
}

#[test]
fn a_refused_song_stays_through_syncs_and_is_sent_ten_times_at_most() -> Result<()> {
    let lib = Library::in_memory()?;
    let list = lib.save_playlist(Source::Youtube, "p1", "Road trip", &[song(1)])?;
    let refused = lib.upsert_track(&song(9))?;
    lib.append_to_imported(list, &[refused])?;
    lib.add_pending_push(list, &[refused])?;
    for _ in 0..10 {
        assert_eq!(lib.pending_pushes()?, [(list, refused)]);
        lib.count_push_try(list, refused)?;
        lib.save_playlist(Source::Youtube, "p1", "Road trip", &[song(1)])?;
    }
    // Given up on: no longer sent, still here.
    assert!(lib.pending_pushes()?.is_empty());
    assert_eq!(lib.playlist_orders()?[&list].len(), 2);
    assert_eq!(lib.playlist_orders()?[&list][0], refused);
    // The service holds it after all: nothing waits, and a later sync without it takes it out as its own.
    lib.save_playlist(Source::Youtube, "p1", "Road trip", &[song(9), song(1)])?;
    assert!(!lib.clear_pending_push(list, refused)?);
    Ok(())
}

#[test]
fn a_song_sent_to_the_service_stays_until_removed_here_or_there() -> Result<()> {
    let lib = Library::in_memory()?;
    let list = lib.save_playlist(Source::Youtube, "p1", "Road trip", &[song(1), song(2)])?;
    let sync = |songs: &[u32]| lib.save_playlist(Source::Youtube, "p1", "Road trip", &songs.iter().map(|n| song(*n)).collect::<Vec<_>>());
    let order = || -> Result<Vec<i64>> { Ok(lib.playlist_orders()?.remove(&list).unwrap_or_default()) };
    let mine = lib.upsert_track(&song(9))?;
    lib.add_sent_songs(list, &[mine])?;
    // Not in the service's list yet: stays, the newest. Then held mid-list: the service's place.
    sync(&[1, 2])?;
    assert_eq!(order()?[0], mine);
    sync(&[1, 9, 2])?;
    assert_eq!(order()?[1], mine);
    // The service's to remove: no "added here" mark for the interface.
    assert_eq!(lib.playlists()?.into_iter().find(|p| p.id == list).unwrap().added, None);
    // Removed here: where the service has it from now on.
    lib.remove_from_imported(list, mine)?;
    sync(&[1, 9, 2])?;
    assert_eq!(order()?[1], mine);
    // Removed on the service after it held it: gone here too.
    lib.remove_from_imported(list, mine)?;
    lib.add_sent_songs(list, &[mine])?;
    sync(&[1, 9, 2])?;
    // One list without it may be one cut short: it stays, on top. Held again, the count starts over.
    sync(&[1, 2])?;
    assert_eq!(order()?[0], mine);
    sync(&[1, 9, 2])?;
    sync(&[1, 2])?;
    assert_eq!(order()?[0], mine);
    sync(&[1, 2])?;
    assert!(!order()?.contains(&mine));
    Ok(())
}

#[test]
fn a_refused_like_leaves_the_list_only_once_it_is_in_your_own_likes() -> Result<()> {
    let lib = Library::in_memory()?;
    let liked = lib.save_playlist(Source::Youtube, "LM", "Liked Music", &[])?;
    let mine = lib.upsert_track(&song(9))?;
    lib.add_sent_songs(liked, &[mine])?;
    // A song that can't go into your own likes (no such row): nothing leaves.
    assert!(lib.move_to_own_likes(liked, &[mine, 999]).is_err());
    assert_eq!(lib.playlist_orders()?[&liked], [mine]);
    lib.move_to_own_likes(liked, &[mine])?;
    assert!(!lib.playlist_orders()?.contains_key(&liked));
    let own = lib.own_likes()?.unwrap();
    assert_eq!(lib.playlist_orders()?[&own], [mine]);
    Ok(())
}

/// A library as the versions before the `own_likes` row left it: `lists` of songs, each called "Liked Music".
fn before_own_likes(name: &str, lists: &[&[u32]]) -> Result<std::path::PathBuf> {
    let path = std::env::temp_dir().join(format!("legato-own-likes-{}-{name}.db", std::process::id()));
    let _ = std::fs::remove_file(&path);
    let lib = Library::open(&path)?;
    for songs in lists {
        lib.playlist_with("Liked Music", songs.iter().map(|n| lib.upsert_track(&song(*n))))?;
    }
    lib.db.execute("DELETE FROM settings WHERE key = 'own_likes'", [])?;
    Ok(path)
}

#[test]
fn the_likes_of_an_earlier_version_are_found_once_in_the_list_it_kept_them_in() -> Result<()> {
    // The one it added to and sent from: the oldest of the name.
    let path = before_own_likes("two", &[&[1, 2], &[3]])?;
    let lib = Library::open(&path)?;
    let own = lib.own_likes()?.unwrap();
    assert_eq!(lib.playlist_track_ids(own)?.len(), 2);
    assert_eq!(lib.playlists()?.iter().filter(|p| p.likes).count(), 1);
    drop(lib);
    assert_eq!(Library::open(&path)?.own_likes()?, Some(own), "the same at the next start");
    std::fs::remove_file(&path)?;

    // None then: a list of the name that comes later is never taken for it.
    let path = before_own_likes("none", &[])?;
    let lib = Library::open(&path)?;
    lib.playlist_with("Liked Music", [lib.upsert_track(&song(1))].into_iter())?;
    drop(lib);
    let lib = Library::open(&path)?;
    assert_eq!(lib.own_likes()?, None);
    let own = lib.keep_in_own_likes(&[lib.upsert_track(&song(2))?])?;
    assert_eq!((lib.own_likes()?, lib.playlist_track_ids(own)?.len(), lib.playlists()?.len()), (Some(own), 1, 2));
    // Renamed, then deleted: no list of likes any more, the next like makes one.
    lib.edit_playlist(PlaylistEdit::Rename { id: own, name: "Summer".into() })?;
    assert_eq!(lib.own_likes()?, None);
    lib.edit_playlist(PlaylistEdit::Rename { id: own, name: "Liked Music".into() })?;
    assert_eq!(lib.own_likes()?, Some(own));
    lib.edit_playlist(PlaylistEdit::Delete { id: own })?;
    assert_eq!(lib.own_likes()?, None);
    assert_ne!(lib.keep_in_own_likes(&[])?, 0);
    assert!(lib.own_likes()?.is_some());
    drop(lib);
    std::fs::remove_file(&path)?;
    Ok(())
}

#[test]
fn a_refused_removal_puts_the_song_back_where_it_was_with_its_mark() -> Result<()> {
    let lib = Library::in_memory()?;
    let list = lib.save_playlist(Source::Youtube, "p1", "Road trip", &[song(1), song(2)])?;
    let mine = lib.upsert_track(&song(9))?;
    lib.add_sent_songs(list, &[mine])?;
    // One of the service's own, mid-list, and one added here and sent.
    let theirs = lib.playlist_orders()?[&list][1];
    let marks = || lib.db.query_row("SELECT group_concat(track_id || ':' || at || ':' || sent) FROM playlist_added", [], |row| row.get::<_, Option<String>>(0));
    let (before, marked) = (lib.playlist_orders()?[&list].clone(), marks()?);
    for track_id in [theirs, mine] {
        let removed = lib.remove_from_imported(list, track_id)?;
        lib.put_back_imported(&removed)?;
        assert_eq!(lib.playlist_orders()?[&list], before);
        assert_eq!(marks()?, marked);
    }
    Ok(())
}

#[test]
fn a_read_cut_short_removes_nothing_and_a_whole_one_does() -> Result<()> {
    let lib = Library::in_memory()?;
    let sync = |songs: &[u32], complete: bool| lib.save_playlist_read(Source::Youtube, "p1", "Road trip", &songs.iter().map(|n| song(*n)).collect::<Vec<_>>(), complete);
    let list = sync(&[1, 2, 3, 4], true)?;
    let order = || -> Result<Vec<i64>> { Ok(lib.playlist_orders()?.remove(&list).unwrap_or_default()) };
    let all = order()?;
    let sent = lib.upsert_track(&song(9))?;
    lib.add_sent_songs(list, &[sent])?;
    sync(&[9, 1, 2, 3, 4], true)?;
    // Cut short, twice: what's read is reordered and added, the rest stays after it, the sent song keeps its place.
    sync(&[2, 1], false)?;
    sync(&[2, 1], false)?;
    assert_eq!(order()?, [sent, all[1], all[0], all[2], all[3]]);
    // Whole: the song really gone leaves.
    sync(&[9, 1, 2, 3], true)?;
    assert_eq!(order()?, [sent, all[0], all[1], all[2]]);
    Ok(())
}

#[test]
fn a_shared_id_alone_does_not_merge_another_song() -> Result<()> {
    let lib = Library::in_memory()?;
    let upload = |video: &str, title: &str, artist: &str| Track { title: title.into(), artist: artist.into(), ids: BTreeMap::from([(Source::Youtube, video.into())]), art: Some(format!("https://i.ytimg.com/vi/{video}/hqdefault.jpg")), ..Default::default() };
    let catalog = |video: &str, apple: &str| Track {
        title: "Beyond".into(),
        artist: "Daft Punk".into(),
        album: Some("Random Access Memories".into()),
        ids: BTreeMap::from([(Source::Youtube, video.into()), (Source::Apple, apple.into())]),
        art: Some("https://is1-ssl.mzstatic.com/image/thumb/a/600x600bb.jpg".into()),
        ..Default::default()
    };
    let row = |id: i64| Ok::<_, anyhow::Error>(lib.tracks()?.into_iter().find(|t| t.id == id).unwrap().track);
    let other = lib.upsert_track(&upload("v1", "ENTITY.096 - Ultra Slowed [Beyond Birthday]", "Winter"))?;
    let before = row(other)?;
    assert_eq!(lib.upsert_track(&catalog("v1", "1"))?, other);
    assert_eq!(row(other)?, before);
    let same = lib.upsert_track(&upload("v2", "Beyond", "Daft Punk"))?;
    assert_eq!(lib.upsert_track(&catalog("v2", "2"))?, same);
    assert_eq!(row(same)?.ids.get(&Source::Apple).map(String::as_str), Some("2"));
    Ok(())
}

#[test]
fn a_page_that_comes_short_or_gives_no_count_removes_nothing() -> Result<()> {
    use crate::model::PlaylistRead;
    let read = |songs: &[u32], announced: usize| PlaylistRead::from_page(songs.iter().map(|n| song(*n)).collect(), announced);
    assert!(read(&[1, 2], 2).complete);
    let lib = Library::in_memory()?;
    let save = |read: PlaylistRead| lib.save_playlist_read(Source::Apple, "p.1", "Road trip", &read.tracks, read.complete);
    let list = save(read(&[1, 2, 3], 3))?;
    for short in [read(&[1], 3), read(&[1], 0)] {
        save(short)?;
        assert_eq!(lib.playlist_orders()?[&list].len(), 3);
    }
    save(read(&[1], 1))?;
    assert_eq!(lib.playlist_orders()?[&list].len(), 1);
    Ok(())
}

fn song(n: u32) -> Track {
    Track { title: format!("Song {n}"), artist: format!("Artist {n}"), ids: BTreeMap::from([(Source::Youtube, format!("vid{n}"))]), ..Default::default() }
}

#[test]
fn a_song_not_found_is_listed_and_left_alone_for_a_while() -> Result<()> {
    let lib = Library::in_memory()?;
    let spotify = |id: &str, title: &str| Track { title: title.into(), artist: "A".into(), ids: [(Source::Spotify, id.to_string())].into(), ..Default::default() };
    let row = lib.upsert_track(&spotify("s1", "One"))?;
    lib.upsert_track(&spotify("s2", "Two"))?;
    assert!(lib.not_found()?.is_empty());
    assert!(!lib.not_found_lately(&spotify("s1", "One"))?);
    lib.mark_not_found(&spotify("s1", "One"))?;
    assert_eq!(lib.not_found()?, [row]);
    assert!(lib.not_found_lately(&spotify("s1", "One"))?);
    assert!(!lib.not_found_lately(&spotify("s2", "Two"))?, "never searched");
    lib.db.execute("UPDATE not_found SET searched = 0", [])?;
    assert!(!lib.not_found_lately(&spotify("s1", "One"))?, "a month later: searched again");
    assert!(lib.not_found()?.is_empty(), "a month later: off the list, offered to the searches again");
    // An old miss and a recent one: only the recent one is listed.
    let recent = lib.upsert_track(&spotify("s2", "Two"))?;
    lib.mark_not_found(&spotify("s2", "Two"))?;
    assert_eq!(lib.not_found()?, [recent]);
    Ok(())
}

#[test]
fn a_song_found_after_all_leaves_the_list() -> Result<()> {
    let lib = Library::in_memory()?;
    let spotify = Track { title: "One".into(), artist: "A".into(), ids: [(Source::Spotify, "s1".to_string())].into(), ..Default::default() };
    lib.upsert_track(&spotify)?;
    lib.mark_not_found(&spotify)?;
    lib.add_version(&Track { ids: [(Source::Spotify, "s1".to_string()), (Source::Youtube, "v1".to_string())].into(), ..spotify.clone() })?;
    assert!(lib.not_found()?.is_empty());
    Ok(())
}

#[test]
fn a_song_merged_into_another_stays_on_the_list() -> Result<()> {
    let lib = Library::in_memory()?;
    let on = |source, id: &str, isrc: Option<&str>| Track { title: "One".into(), artist: "A".into(), duration_ms: Some(1000), isrc: isrc.map(String::from), ids: [(source, id.to_string())].into(), ..Default::default() };
    let keep = lib.upsert_track(&on(Source::Apple, "a1", None))?;
    lib.db.execute("UPDATE tracks SET match_key = 'other' WHERE id = ?1", [keep])?;
    let dupe = lib.upsert_track(&on(Source::Spotify, "s1", Some("USAAA0000001")))?;
    assert_ne!(keep, dupe);
    lib.mark_not_found(&on(Source::Spotify, "s1", None))?;
    lib.upsert_track(&Track { ids: [(Source::Apple, "a1".to_string()), (Source::Spotify, "s1".to_string())].into(), ..on(Source::Apple, "a1", None) })?;
    assert_eq!(lib.not_found()?, [keep]);
    Ok(())
}

#[test]
fn a_version_picked_by_hand_joins_the_row_its_playlists_hold() -> Result<()> {
    let lib = Library::in_memory()?;
    let spotify = Track { title: "One".into(), artist: "A".into(), duration_ms: Some(200_000), ids: [(Source::Spotify, "s1".to_string())].into(), ..Default::default() };
    let list = lib.save_playlist(Source::Spotify, "export:x", "X", std::slice::from_ref(&spotify))?;
    let row = lib.playlist_tracks(list)?[0].id;
    lib.mark_not_found(&spotify)?;
    // The video the user picked is already a song of theirs, named its own way.
    let video = Track { title: "A - One (Official Video)".into(), artist: "A VEVO".into(), duration_ms: Some(215_000), ids: [(Source::Youtube, "v1".to_string())].into(), art: Some("https://i.ytimg.com/vi/v1/hqdefault.jpg".into()), ..Default::default() };
    let own = lib.upsert_track(&video)?;
    assert_ne!(own, row);
    lib.set_version(row, &video)?;
    assert!(lib.not_found()?.is_empty());
    let tracks = lib.tracks()?;
    assert_eq!(tracks.len(), 1, "one row, not two");
    let t = &tracks[0];
    assert_eq!((t.id, t.track.title.as_str(), t.track.ids.get(&Source::Youtube).map(String::as_str)), (row, "One", Some("v1")));
    assert_eq!(lib.playlist_tracks(list)?[0].id, row);
    assert!(lib.set_version(9999, &video).is_err());
    Ok(())
}

#[test]
fn a_song_removed_leaves_the_list() -> Result<()> {
    let lib = Library::in_memory()?;
    let spotify = Track { title: "One".into(), artist: "A".into(), ids: [(Source::Spotify, "s1".to_string())].into(), ..Default::default() };
    let row = lib.upsert_track(&spotify)?;
    lib.mark_not_found(&spotify)?;
    lib.db.execute("DELETE FROM tracks WHERE id = ?1", [row])?;
    assert!(lib.not_found()?.is_empty());
    Ok(())
}

#[test]
fn a_version_found_later_reaches_the_saved_list() -> Result<()> {
    let lib = Library::in_memory()?;
    let spotify = |id: &str, title: &str| Track { title: title.into(), artist: "A".into(), ids: [(Source::Spotify, id.to_string())].into(), ..Default::default() };
    let list = lib.save_playlist(Source::Spotify, "export:x", "X", &[spotify("s1", "One"), spotify("s2", "Two")])?;
    lib.add_version(&Track { ids: [(Source::Spotify, "s1".to_string()), (Source::Youtube, "v1".to_string())].into(), ..spotify("s1", "One") })?;
    assert_eq!(lib.playlist_track_ids(list)?.len(), 2);
    assert_eq!(lib.known_youtube(&spotify("s1", "One"))?.as_deref(), Some("v1"));
    assert_eq!(lib.known_youtube(&spotify("s2", "Two"))?, None);
    Ok(())
}

#[test]
fn an_import_knows_the_youtube_version_it_already_found() -> Result<()> {
    let lib = Library::in_memory()?;
    let spotify = |id: &str, title: &str| Track { title: title.into(), artist: "A".into(), ids: [(Source::Spotify, id.to_string())].into(), ..Default::default() };
    let found = Track { ids: [(Source::Spotify, "s1".to_string()), (Source::Youtube, "v1".to_string())].into(), ..spotify("s1", "One") };
    lib.upsert_track(&found)?;
    lib.upsert_track(&spotify("s2", "Two"))?;
    assert_eq!(lib.known_youtube(&spotify("s1", "One"))?.as_deref(), Some("v1"));
    // Same song by its words, from another service's list.
    let elsewhere = Track { ids: [(Source::Apple, "x".to_string())].into(), ..spotify("", "One") };
    assert_eq!(lib.known_youtube(&elsewhere)?.as_deref(), Some("v1"));
    assert_eq!(lib.known_youtube(&spotify("s2", "Two"))?, None, "known, but no version: searched");
    assert_eq!(lib.known_youtube(&spotify("s3", "Three"))?, None);
    Ok(())
}

#[test]
fn a_list_s_song_is_the_library_s_own_when_it_can_play() -> Result<()> {
    let lib = Library::in_memory()?;
    let song = |title: &str, source: Source, id: &str| Track { title: title.into(), artist: "Glass Harbour".into(), duration_ms: Some(200_000), ids: [(source, id.to_string())].into(), ..Default::default() };
    lib.replace_local(&[song("Lanterns", Source::Local, "C:/Music/a.flac").into()])?;
    let own = lib.tracks()?[0].id;
    let online = lib.upsert_track(&song("Tides", Source::Youtube, "v1"))?;
    lib.upsert_track(&song("Nowhere", Source::Spotify, "s1"))?;
    let named = |artist: &str, title: &str, secs: Option<u32>| Track { title: title.into(), artist: artist.into(), duration_ms: secs.map(|s| s * 1000), ..Default::default() };
    assert_eq!(lib.find_playable(&named("glass harbour", "LANTERNS", Some(203)))?, Some(own));
    assert_eq!(lib.find_playable(&named("Glass Harbour", "Lanterns", None))?, Some(own));
    assert_eq!(lib.find_playable(&named("Glass Harbour", "Tides", Some(200)))?, Some(online));
    assert_eq!(lib.find_playable(&named("Glass Harbour", "Lanterns", Some(420)))?, None, "another length");
    assert_eq!(lib.find_playable(&named("", "Lanterns", Some(200)))?, None, "a title alone says too little");
    assert_eq!(lib.find_playable(&named("Glass Harbour", "Nowhere", Some(200)))?, None, "nothing to play it from: searched");
    Ok(())
}

#[test]
fn a_list_s_song_is_never_another_version_of_it() -> Result<()> {
    let lib = Library::in_memory()?;
    let file = |title: &str, secs: Option<u32>, id: &str| LocalSong::from(Track { title: title.into(), artist: "Glass Harbour".into(), duration_ms: secs.map(|s| s * 1000), ids: [(Source::Local, id.to_string())].into(), ..Default::default() });
    lib.replace_local(&[file("Lanterns", Some(200), "a.flac"), file("Lanterns (Official Live Video)", Some(230), "live.flac"), file("Tides", None, "t.flac")])?;
    let row = |path: &str| lib.local_files().unwrap().into_iter().find(|(_, file, _)| file == path).map(|(song, ..)| song);
    let found = |title: &str, secs: Option<u32>| lib.find_playable(&Track { title: title.into(), artist: "Glass Harbour".into(), duration_ms: secs.map(|s| s * 1000), ..Default::default() }).unwrap();
    assert_ne!(row("a.flac"), row("live.flac"));
    assert_eq!(found("Lanterns", Some(200)), row("a.flac"));
    // `normalize` drops the whole tag, the live in it too.
    assert_eq!(found("Lanterns (Official Live Video)", None), row("live.flac"));
    assert_eq!(found("Lanterns (Remix, Official Audio)", Some(200)), None);
    assert_eq!(found("Tides (Official Live Video)", Some(200)), None);
    assert_eq!(found("Tides (Official Audio)", Some(200)), row("t.flac"));
    Ok(())
}

#[test]
fn likes_of_any_service_go_to_the_one_liked_music() -> Result<()> {
    let lib = Library::in_memory()?;
    let song = |id: &str| Track { title: id.into(), artist: "A".into(), ids: [(Source::Spotify, id.to_string()), (Source::Youtube, format!("v{id}"))].into(), ..Default::default() };
    // No YouTube Music: all in yours, once, however often imported.
    let own = lib.add_likes(&[song("a"), song("b"), song("a")])?;
    assert_eq!(lib.add_likes(&[song("b"), song("c")])?, own);
    assert_eq!(lib.playlist_tracks(own)?.iter().map(|t| t.track.title.as_str()).collect::<Vec<_>>(), ["a", "b", "c"]);
    assert_eq!(lib.playlists()?.len(), 1, "no Liked Songs beside it");
    // Its list stays YouTube Music's own: what isn't there waits in yours, what is stays out.
    let lm = lib.save_playlist(Source::Youtube, "LM", "Liked Music", &[song("a"), song("d")])?;
    assert_eq!(lib.add_likes(&[song("d"), song("e")])?, lm);
    assert_eq!(lib.playlist_tracks(own)?.iter().map(|t| t.track.title.as_str()).collect::<Vec<_>>(), ["a", "b", "c", "e"]);
    assert_eq!(lib.playlist_tracks(lm)?.len(), 2);
    Ok(())
}

#[test]
fn liked_music_comes_newest_first_date_added_follows() -> Result<()> {
    let lib = Library::in_memory()?;
    let old = lib.upsert_track(&song(9))?;
    let pid = lib.save_playlist(Source::Youtube, "LM", "Liked Music", &[song(1), song(2), song(3)])?;
    let order: Vec<i64> = lib.playlist_tracks(pid)?.iter().map(|t| t.id).collect();
    let added = |id: i64| lib.tracks().unwrap().into_iter().find(|t| t.id == id).unwrap().added;
    // Playlist keeps service order; newest like = newest row.
    assert!(added(order[0]) > added(order[1]) && added(order[1]) > added(order[2]) && added(order[2]) > added(old));
    assert!(lib.playlists()?[0].newest_first);
    // New like goes on top, like on YouTube.
    lib.append_to_imported(pid, &[old])?;
    assert_eq!(lib.playlist_orders()?[&pid][0], old);
    Ok(())
}

fn added_of(lib: &Library, pid: i64) -> Vec<i64> {
    let all = lib.tracks().unwrap();
    lib.playlist_tracks(pid).unwrap().iter().map(|t| all.iter().find(|a| a.id == t.id).unwrap().added).collect()
}

#[test]
fn youtube_playlists_come_newest_first() -> Result<()> {
    let lib = Library::in_memory()?;
    let pid = lib.save_playlist(Source::Youtube, "PL1", "Mix", &[song(1), song(2), song(3)])?;
    // Top song = last added (2026-10-20 report: "added newest" showed the oldest).
    assert_eq!(added_of(&lib, pid), vec![3, 2, 1]);
    assert!(lib.playlists()?[0].newest_first);
    Ok(())
}

#[test]
fn a_sync_learns_which_end_new_songs_land_on() -> Result<()> {
    let lib = Library::in_memory()?;
    let pid = lib.save_playlist(Source::Youtube, "PL1", "Mix", &[song(1), song(2), song(3)])?;
    // New song at the bottom: this playlist grows at the bottom after all.
    lib.save_playlist(Source::Youtube, "PL1", "Mix", &[song(1), song(2), song(3), song(4)])?;
    assert!(!lib.playlists()?[0].newest_first);
    assert_eq!(added_of(&lib, pid), vec![1, 2, 3, 4]);
    // And back: new one on top.
    lib.save_playlist(Source::Youtube, "PL1", "Mix", &[song(5), song(1), song(2), song(3), song(4)])?;
    assert!(lib.playlists()?[0].newest_first);
    assert_eq!(added_of(&lib, pid), vec![5, 4, 3, 2, 1]);
    Ok(())
}

#[test]
fn order_set_by_hand_wins_over_syncs() -> Result<()> {
    let lib = Library::in_memory()?;
    let pid = lib.save_playlist(Source::Youtube, "PL1", "Mix", &[song(1), song(2)])?;
    lib.edit_playlist(PlaylistEdit::SetOrder { id: pid, newest_first: Some(false) })?;
    assert_eq!(added_of(&lib, pid), vec![1, 2]);
    lib.save_playlist(Source::Youtube, "PL1", "Mix", &[song(3), song(1), song(2)])?;
    assert!(!lib.playlists()?[0].newest_first);
    // Automatic again: next sync decides.
    lib.edit_playlist(PlaylistEdit::SetOrder { id: pid, newest_first: None })?;
    assert!(lib.playlists()?[0].newest_first);
    Ok(())
}

#[test]
fn removed_songs_stay_out_of_syncs_until_added_again() -> Result<()> {
    let lib = Library::in_memory()?;
    let pid = lib.save_playlist(Source::Youtube, "PL1", "Mix", &[song(1), song(2)])?;
    let custom = lib.edit_playlist(PlaylistEdit::Create { name: "Mine".into() })?.unwrap();
    let gone = lib.playlist_tracks(pid)?.into_iter().find(|t| t.track.title == "Song 1").unwrap().id;
    lib.edit_playlist(PlaylistEdit::Add { id: custom, track_ids: vec![gone, gone] })?;
    lib.remove_track(gone)?;
    assert!(lib.tracks()?.iter().all(|t| t.id != gone));
    assert!(lib.playlist_tracks(custom)?.is_empty());
    // Next sync: still in the service's playlist, still out of the app.
    lib.save_playlist(Source::Youtube, "PL1", "Mix", &[song(1), song(2)])?;
    assert_eq!(lib.playlist_tracks(pid)?.iter().map(|t| t.track.title.as_str()).collect::<Vec<_>>(), ["Song 2"]);
    // Added again by hand: back on the next sync.
    lib.unremove(&song(1))?;
    lib.save_playlist(Source::Youtube, "PL1", "Mix", &[song(1), song(2)])?;
    assert_eq!(lib.playlist_tracks(pid)?.len(), 2);
    Ok(())
}

#[test]
fn a_playlist_made_of_songs_brings_back_a_removed_one_and_a_refused_name_writes_none() -> Result<()> {
    let lib = Library::in_memory()?;
    let gone = lib.upsert_track(&song(1))?;
    lib.remove_track(gone)?;
    assert!(lib.playlist_with("  ", [song(1)].iter().map(|t| lib.add_by_hand(t))).is_err());
    assert!(lib.tracks()?.is_empty() && lib.playlists()?.is_empty());
    let own = lib.upsert_track(&song(2))?;
    let id = lib.playlist_with("Road", [Ok(own), lib.add_by_hand(&song(1))].into_iter())?;
    assert_eq!(lib.playlist_tracks(id)?.iter().map(|t| t.track.title.as_str()).collect::<Vec<_>>(), ["Song 2", "Song 1"]);
    // Back for good: a sync brings it again.
    let synced = lib.save_playlist(Source::Youtube, "PL1", "Mix", &[song(1)])?;
    assert_eq!(lib.playlist_tracks(synced)?.len(), 1);
    Ok(())
}

#[test]
fn local_files_keep_their_genre_and_year() -> Result<()> {
    let lib = Library::in_memory()?;
    let file = |genre: Option<&str>, year| LocalSong { track: Track { ids: [(Source::Local, "C:/Music/1.flac".into())].into(), ..song(1) }, genre: genre.map(Into::into), year, bpm: year.map(|_| 128), key: year.map(|_| "8A".to_string()), chapters: 0, lyrics: None };
    lib.replace_local(&[file(Some("Jazz"), Some(1959))])?;
    let t = &lib.tracks()?[0];
    assert_eq!((t.genre.as_deref(), t.year, t.bpm, t.key.as_deref()), (Some("Jazz"), Some(1959), Some(128), Some("8A")));
    // Tags taken off the file: the next scan takes them off the song, and the interface gets no empty field.
    lib.replace_local(&[file(None, None)])?;
    let t = &lib.tracks()?[0];
    assert_eq!((t.genre.as_deref(), t.year), (None, None));
    let json = serde_json::to_value(t)?;
    assert!(json.get("genre").is_none() && json.get("year").is_none() && json.get("bpm").is_none() && json.get("key").is_none() && json.get("title").is_some());
    Ok(())
}

#[test]
fn a_vanished_file_held_by_a_playlist_is_sourceless() -> Result<()> {
    let lib = Library::in_memory()?;
    let file = |n: u32| Track { ids: [(Source::Local, format!("C:/Music/{n}.mp3"))].into(), ..song(n) };
    lib.replace_local(&[file(1).into(), file(2).into()])?;
    let kept = lib.tracks()?.into_iter().find(|t| t.track.title == "Song 1").unwrap().id;
    let id = lib.edit_playlist(PlaylistEdit::Create { name: "Mine".into() })?.unwrap();
    lib.edit_playlist(PlaylistEdit::Add { id, track_ids: vec![kept] })?;
    assert!(lib.sourceless()?.is_empty());
    assert_eq!(lib.local_files()?.iter().map(|(_, p, art)| (p.as_str(), *art)).collect::<Vec<_>>(), [("C:/Music/1.mp3", false), ("C:/Music/2.mp3", false)]);
    // Both files gone: the one a playlist holds stays, sourceless; the other leaves.
    lib.replace_local(&[])?;
    let gone = lib.sourceless()?;
    assert_eq!((gone.len(), gone[0].id, gone[0].track.ids.is_empty()), (1, kept, true));
    assert!(lib.local_files()?.is_empty());
    Ok(())
}

use std::path::PathBuf;

fn file_at(path: &str, title: &str) -> LocalSong {
    Track { title: title.into(), artist: "Band".into(), duration_ms: Some(180_000), ids: [(Source::Local, path.into())].into(), ..Default::default() }.into()
}

/// A scan that read `C:/Music/Live` badly: its song is heard once and rated; the other folder's song is too.
fn two_folders_heard() -> Result<(Library, i64, i64)> {
    let lib = Library::in_memory()?;
    lib.replace_local(&[file_at("C:/Music/Live/a.mp3", "Live one"), file_at("C:/Music2/b.mp3", "Other one")])?;
    let song = |title: &str| lib.tracks().map(|all| all.into_iter().find(|t| t.track.title == title).unwrap().id);
    let (live, other) = (song("Live one")?, song("Other one")?);
    for id in [live, other] {
        lib.record_play(&crate::history::Play { track_id: id, started_at: 1, listened_ms: 100_000, completed: true, ..Default::default() })?;
        lib.set_rating(id, 8)?;
    }
    Ok((lib, live, other))
}

fn plays_of(lib: &Library, id: i64) -> Result<i64> {
    Ok(lib.db.query_row("SELECT COUNT(*) FROM plays WHERE track_id = ?1", [id], |row| row.get(0))?)
}

#[test]
fn a_folder_the_scan_could_not_read_keeps_its_songs_and_their_plays() -> Result<()> {
    let (lib, live, other) = two_folders_heard()?;
    // The scan found the other folder only; `C:/Music/Live` (a subfolder, or a drive that is not plugged in) was refused.
    lib.replace_local_keeping(&[file_at("C:/Music2/b.mp3", "Other one")], &[PathBuf::from("C:/Music/Live")])?;
    assert_eq!(lib.tracks()?.len(), 2);
    assert_eq!((plays_of(&lib, live)?, plays_of(&lib, other)?), (1, 1));
    assert_eq!(lib.local_files()?.len(), 2);
    Ok(())
}

#[test]
fn a_folder_taken_off_the_list_loses_its_songs() -> Result<()> {
    let (lib, live, other) = two_folders_heard()?;
    // Nothing unread: `C:/Music/Live` just isn't watched any more.
    lib.replace_local_keeping(&[file_at("C:/Music2/b.mp3", "Other one")], &[])?;
    assert_eq!(lib.tracks()?.iter().map(|t| t.id).collect::<Vec<_>>(), [other]);
    assert_eq!(plays_of(&lib, live)?, 0);
    Ok(())
}

#[test]
fn an_unread_folder_is_not_its_neighbour_with_a_longer_name() -> Result<()> {
    let (lib, live, other) = two_folders_heard()?;
    // `C:/Music` could not be read: `C:/Music2` is not under it, and its file that is gone is gone.
    lib.replace_local_keeping(&[], &[PathBuf::from("C:/Music")])?;
    assert_eq!(lib.tracks()?.iter().map(|t| t.id).collect::<Vec<_>>(), [live]);
    assert_eq!(plays_of(&lib, other)?, 0);
    Ok(())
}

#[test]
fn remove_track_takes_every_occurrence() -> Result<()> {
    let lib = Library::in_memory()?;
    let a = lib.upsert_track(&song(1))?;
    let b = lib.upsert_track(&song(2))?;
    let id = lib.edit_playlist(PlaylistEdit::Create { name: "Mine".into() })?.unwrap();
    lib.edit_playlist(PlaylistEdit::Add { id, track_ids: vec![a, b, a] })?;
    lib.edit_playlist(PlaylistEdit::RemoveTrack { id, track_id: a })?;
    assert_eq!(lib.playlist_orders()?[&id], vec![b]);
    // Imported mirror: through its own call, once the service dropped it.
    let pid = lib.save_playlist(Source::Youtube, "PL1", "Mix", &[song(1), song(2), song(1)])?;
    assert!(lib.edit_playlist(PlaylistEdit::RemoveTrack { id: pid, track_id: a }).is_err());
    lib.remove_from_imported(pid, a)?;
    assert_eq!(lib.playlist_orders()?[&pid], vec![b]);
    assert_eq!(lib.source_ids(a, Source::Youtube)?, ["vid1"]);
    Ok(())
}

#[test]
fn explicit_once_a_source_says_so() -> Result<()> {
    let lib = Library::in_memory()?;
    let get = |id| lib.tracks().unwrap().into_iter().find(|t| t.id == id).unwrap().track.explicit;
    let id = lib.upsert_track(&song(1))?;
    assert!(!get(id));
    lib.upsert_track(&Track { explicit: true, ..song(1) })?;
    assert!(get(id));
    // Seen again unmarked (another source): kept.
    lib.upsert_track(&song(1))?;
    assert!(get(id));
    // Merged from a duplicate row: carried over.
    let a = lib.upsert_track(&song(2))?;
    let b = lib.upsert_track(&Track { explicit: true, ..song(3) })?;
    lib.merge_tracks(a, &[b])?;
    assert!(get(a));
    // The user's word: not explicit. A source saying so again doesn't undo it; the user can take it back.
    lib.set_explicit_ok(&[a, id], true)?;
    assert!(!get(a) && !get(id));
    lib.upsert_track(&Track { explicit: true, ..song(1) })?;
    assert!(!get(id));
    lib.set_explicit_ok(&[id], false)?;
    assert!(get(id));
    Ok(())
}

#[test]
fn music_or_not_is_kept_and_a_music_label_wins() -> Result<()> {
    let lib = Library::in_memory()?;
    let talk = Track { musicness: Some(Musicness::NotMusic), ..song(1) };
    let id = lib.upsert_track(&talk)?;
    let get = |id| lib.tracks().unwrap().into_iter().find(|t| t.id == id).unwrap().track.musicness;
    assert_eq!(get(id), Some(Musicness::NotMusic));
    // Seen again without a word: kept. Seen as a song somewhere: music.
    lib.upsert_track(&song(1))?;
    assert_eq!(get(id), Some(Musicness::NotMusic));
    lib.upsert_track(&Track { musicness: Some(Musicness::Music), ..song(1) })?;
    assert_eq!(get(id), Some(Musicness::Music));
    lib.upsert_track(&Track { musicness: Some(Musicness::NotMusic), ..song(1) })?;
    assert_eq!(get(id), Some(Musicness::Music));
    Ok(())
}

#[test]
fn old_imports_get_todays_rules_and_the_users_word_wins() -> Result<()> {
    let lib = Library::in_memory()?;
    let video = |n: u32, title: &str, channel: &str| Track { title: title.into(), artist: channel.into(), duration_ms: Some(500_000), ids: BTreeMap::from([(Source::Youtube, format!("v{n}"))]), ..Default::default() };
    // Imported before musicness existed: no word stored.
    let talk = lib.upsert_track(&video(1, "Is Roblox Development A Viable Career?", "SmartyRBX"))?;
    let song = lib.upsert_track(&video(2, "how to sleep", "Deathbrain"))?;
    // A talk channel's doubts are talk too.
    lib.upsert_track(&video(3, "How To Make A Combat System In Roblox Studio", "Roblox Learn"))?;
    lib.upsert_track(&video(4, "How to style your UI on Roblox", "Roblox Learn"))?;
    let doubt = lib.upsert_track(&video(5, "Big day", "Roblox Learn"))?;
    let words = lib.music_words()?;
    assert_eq!((words[&talk], words[&doubt]), (Musicness::NotMusic, Musicness::NotMusic));
    assert_ne!(words[&song], Musicness::NotMusic);
    // The user's word beats the rules and survives a re-import.
    lib.set_music(&[talk], Some(true))?;
    lib.upsert_track(&Track { musicness: Some(Musicness::NotMusic), ..video(1, "Is Roblox Development A Viable Career?", "SmartyRBX") })?;
    assert_eq!(lib.tracks()?.iter().find(|t| t.id == talk).unwrap().track.musicness, Some(Musicness::Music));
    lib.set_music(&[song], Some(false))?;
    assert_eq!(lib.music_words()?[&song], Musicness::NotMusic);
    lib.set_music(&[song], None)?;
    assert_ne!(lib.music_words()?[&song], Musicness::NotMusic);
    Ok(())
}

#[test]
fn growth_side_needs_new_songs_on_one_end() {
    assert_eq!(growth_side(&[false, true, true]), Some(true));
    assert_eq!(growth_side(&[true, true, false]), Some(false));
    assert_eq!(growth_side(&[false, true, false]), None);
    assert_eq!(growth_side(&[true, true]), None);
    assert_eq!(growth_side(&[false, false]), None);
    assert_eq!(growth_side(&[]), None);
}

#[test]
fn v5_flips_youtube_playlists_inside_their_slots() -> Result<()> {
    let db = Connection::open_in_memory()?;
    db.execute_batch(SCHEMA)?;
    db.execute_batch("ALTER TABLE playlists ADD COLUMN custom INTEGER NOT NULL DEFAULT 0;")?;
    db.execute_batch(crate::history::SCHEMA_V2)?;
    db.execute_batch(SCHEMA_V3)?;
    db.execute_batch("ALTER TABLE tracks ADD COLUMN added INTEGER NOT NULL DEFAULT 0; PRAGMA user_version = 4;")?;
    for id in 1..=5 {
        db.execute("INSERT INTO tracks (id, title, artist, match_key, added) VALUES (?1, 't', 'a', ?1, ?1)", [id])?;
    }
    // Spotify playlist first (keeps its order), then a YouTube one imported as if it grew at the bottom.
    db.execute_batch(
        "INSERT INTO playlists (id, source, source_id, name) VALUES (1, 'spotify', 'p1', 'S'), (2, 'youtube', 'PL1', 'Mix');
         INSERT INTO playlist_tracks VALUES (1, 0, 1), (1, 1, 2), (2, 0, 3), (2, 1, 4), (2, 2, 5), (2, 3, 1);",
    )?;
    let lib = Library::init(db)?;
    let added: Vec<i64> = (1..=5).map(|id| lib.db.query_row("SELECT added FROM tracks WHERE id = ?1", [id], |r| r.get(0)).unwrap()).collect();
    // Track 1 belongs to the Spotify import (first seen there): untouched. 3, 4, 5 flipped in their slots.
    assert_eq!(added, vec![1, 2, 5, 4, 3]);
    Ok(())
}

#[test]
fn v4_flips_liked_music_inside_its_slots() -> Result<()> {
    let db = Connection::open_in_memory()?;
    db.execute_batch(SCHEMA)?;
    db.execute_batch("ALTER TABLE playlists ADD COLUMN custom INTEGER NOT NULL DEFAULT 0;")?;
    db.execute_batch(crate::history::SCHEMA_V2)?;
    db.execute_batch(SCHEMA_V3)?;
    for id in 1..=4 {
        db.execute("INSERT INTO tracks (id, title, artist, match_key) VALUES (?1, 't', 'a', ?1)", [id])?;
    }
    db.execute_batch(
        "INSERT INTO playlists (id, source, source_id, name) VALUES (1, 'youtube', 'LM', 'Liked'), (2, 'youtube', 'PL1', 'Mix');
         INSERT INTO playlist_tracks VALUES (1, 0, 1), (1, 1, 2), (1, 2, 3), (2, 0, 4);",
    )?;
    let lib = Library::init(db)?;
    let added: Vec<i64> = (1..=4).map(|id| lib.db.query_row("SELECT added FROM tracks WHERE id = ?1", [id], |r| r.get(0)).unwrap()).collect();
    assert_eq!(added, vec![3, 2, 1, 4]);
    Ok(())
}

#[test]
fn replaces_playlist_content() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.save_playlist(Source::Spotify, "p1", "Old", &[spotify(), youtube()])?;
    let id = lib.save_playlist(Source::Spotify, "p1", "New", &[spotify()])?;
    assert_eq!(
        lib.playlists()?,
        vec![LibraryPlaylist { id, source: Source::Spotify, source_id: "p1".into(), name: "New".into(), track_count: 1, custom: false, likes: false, newest_first: false, order_manual: false, added: None }]
    );
    Ok(())
}

#[test]
fn local_scan_links_known_tracks_and_prunes_vanished_files() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.upsert_track(&spotify())?;
    let file = |p: &str, title: &str, isrc: Option<&str>| Track {
        title: title.into(),
        artist: "Daft Punk".into(),
        duration_ms: Some(248_500),
        isrc: isrc.map(Into::into),
        ids: BTreeMap::from([(Source::Local, p.into())]),
        ..Default::default()
    };
    let lucky = file("C:/m/a.flac", "Get Lucky", Some("USQX91300108"));
    assert_eq!(lib.replace_local(&[lucky.clone().into(), file("C:/m/b.flac", "Contact", None).into()])?, 2);
    let all = lib.tracks()?;
    assert_eq!(all.len(), 2);
    assert!(all.iter().any(|t| t.track.ids.len() == 2), "file linked to Spotify track");
    lib.replace_local(&[lucky.clone().into()])?;
    let all = lib.tracks()?;
    assert_eq!(all.len(), 1, "vanished file's orphan row removed");
    assert_eq!(all[0].track.ids.len(), 2);
    // Tags rewritten by the user: the row follows, a later rescan keeps it.
    let id = all[0].id;
    lib.set_details(id, "Get Lucky (Radio Edit)", "Daft Punk feat. Pharrell", None)?;
    lib.replace_local(&[Track { title: "Get Lucky (Radio Edit)".into(), artist: "Daft Punk feat. Pharrell".into(), ..lucky }.into()])?;
    let t = lib.tracks()?.into_iter().find(|t| t.id == id).unwrap().track;
    assert_eq!((t.title.as_str(), t.artist.as_str()), ("Get Lucky (Radio Edit)", "Daft Punk feat. Pharrell"));
    assert!(lib.set_details(9_999, "a", "b", None).is_err());
    Ok(())
}

/// A song a service gave the library, from its video.
fn heard(title: &str, artist: &str, duration_ms: Option<u32>, video: &str) -> Track {
    Track { title: title.into(), artist: artist.into(), duration_ms, ids: BTreeMap::from([(Source::Youtube, video.into())]), ..Default::default() }
}

/// A file with no tags: its name says what it is, as `local::read_song` reads it.
fn file_named(stem: &str, duration_ms: Option<u32>) -> LocalSong {
    let (artist, title) = crate::local::from_name(stem);
    Track { title, artist: artist.unwrap_or_else(|| "Unknown artist".into()), duration_ms, ids: BTreeMap::from([(Source::Local, format!("C:/m/{stem}.mp3"))]), ..Default::default() }.into()
}

/// A file whose title tag says "Artist - Title" and whose artist tag is the channel that uploaded it.
fn file_tagged(channel: &str, title: &str, duration_ms: Option<u32>) -> LocalSong {
    Track { title: title.into(), artist: channel.into(), duration_ms, ids: BTreeMap::from([(Source::Local, format!("C:/m/{channel} {title}.mp3"))]), ..Default::default() }.into()
}

#[test]
fn a_file_named_channel_artist_title_joins_the_song_it_names() -> Result<()> {
    for file in [file_named("Some Channel - Daft Punk - Get Lucky", Some(248_500)), file_tagged("Some Channel", "Daft Punk - Get Lucky", Some(248_500))] {
        let lib = Library::in_memory()?;
        lib.upsert_track(&heard("Get Lucky", "Daft Punk", Some(248_000), "5NV6Rdv1a3I"))?;
        assert_eq!(lib.replace_local(std::slice::from_ref(&file))?, 1);
        let songs = lib.tracks()?;
        assert_eq!(songs.len(), 1, "one row for the song and its file");
        // Its YouTube id and its file on one row, the song's own names.
        assert_eq!(songs[0].track.ids.keys().copied().collect::<Vec<_>>(), [Source::Youtube, Source::Local]);
        assert_eq!((songs[0].track.title.as_str(), songs[0].track.artist.as_str()), ("Get Lucky", "Daft Punk"));
        // Scanned again: the same.
        lib.replace_local(&[file])?;
        assert_eq!(lib.tracks()?.len(), 1);
    }
    Ok(())
}

#[test]
fn a_file_named_after_a_song_on_a_doubt_links_to_nothing() -> Result<()> {
    let own_row_beside = |library: &[Track], files: &[LocalSong]| -> Result<usize> {
        let lib = Library::in_memory()?;
        for song in library {
            lib.upsert_track(song)?;
        }
        lib.replace_local(files)?;
        Ok(lib.tracks()?.len())
    };
    let song = heard("Get Lucky", "Daft Punk", Some(248_000), "5NV6Rdv1a3I");
    let named = |stem: &str, ms: Option<u32>| file_named(&format!("Some Channel - {stem}"), ms);
    // A song sharing only a word with the title.
    assert_eq!(own_row_beside(std::slice::from_ref(&song), &[named("Daft Punk - Lucky Strike", Some(248_000))])?, 2);
    // The length 11 s off (10 s are let through); known on neither side.
    assert_eq!(own_row_beside(std::slice::from_ref(&song), &[named("Daft Punk - Get Lucky", Some(259_500))])?, 2);
    assert_eq!(own_row_beside(&[heard("Get Lucky", "Daft Punk", None, "5NV6Rdv1a3I")], &[named("Daft Punk - Get Lucky", None)])?, 2);
    // Known on one side only: the names alone would link a pasted video's hour-long loop.
    assert_eq!(own_row_beside(&[heard("Get Lucky", "Daft Punk", None, "5NV6Rdv1a3I")], &[named("Daft Punk - Get Lucky", Some(3_600_000))])?, 2);
    assert_eq!(own_row_beside(std::slice::from_ref(&song), &[named("Daft Punk - Get Lucky", None)])?, 2);
    // Two songs it could be (12 s apart: two rows, and a file between them is near both).
    let longer = heard("Get Lucky", "Daft Punk", Some(260_000), "0000000000A");
    assert_eq!(own_row_beside(&[song.clone(), longer], &[named("Daft Punk - Get Lucky", Some(254_000))])?, 3);
    // A song that has its file already: the plain one stays its file.
    let plain = file_named("Daft Punk - Get Lucky", Some(248_000));
    assert_eq!(own_row_beside(&[song], &[plain, named("Daft Punk - Get Lucky", Some(248_500))])?, 2);
    Ok(())
}

#[test]
fn a_file_already_a_row_of_its_own_folds_into_the_song_with_what_it_has() -> Result<()> {
    let lib = Library::in_memory()?;
    // Scanned before the song was there: a row of its own, played, rated and in a playlist.
    let file = file_named("Some Channel - Daft Punk - Get Lucky", Some(248_500));
    lib.replace_local(std::slice::from_ref(&file))?;
    let own = lib.tracks()?[0].id;
    lib.record_play(&crate::history::Play { track_id: own, started_at: 1, listened_ms: 200_000, completed: true, ..Default::default() })?;
    lib.set_rating(own, 8)?;
    let road = lib.edit_playlist(PlaylistEdit::Create { name: "Road".into() })?.unwrap();
    lib.edit_playlist(PlaylistEdit::Add { id: road, track_ids: vec![own] })?;
    let song = lib.upsert_track(&heard("Get Lucky", "Daft Punk", Some(248_000), "5NV6Rdv1a3I"))?;
    assert_eq!(lib.tracks()?.len(), 2);

    lib.replace_local(&[file])?;
    let songs = lib.tracks()?;
    assert_eq!(songs.len(), 1);
    assert_eq!((songs[0].id, songs[0].track.title.as_str()), (song, "Get Lucky"));
    assert_eq!(songs[0].track.ids.keys().copied().collect::<Vec<_>>(), [Source::Youtube, Source::Local]);
    assert_eq!(lib.play_stats()?.get(&song).map(|stats| (stats.0, stats.2)), Some((1, 8)));
    assert_eq!(lib.playlist_tracks(road)?.iter().map(|t| t.id).collect::<Vec<_>>(), [song]);
    Ok(())
}

#[test]
fn a_file_whose_isrc_another_row_holds_still_scans() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.upsert_track(&heard("Get Lucky", "Daft Punk", Some(248_000), "5NV6Rdv1a3I"))?;
    let other = Track { title: "Another Song".into(), artist: "Someone".into(), isrc: Some("USQX91300108".into()), ids: BTreeMap::from([(Source::Spotify, "2Foc5Q5nqNiosCNqttzHof".into())]), ..Default::default() };
    lib.upsert_track(&other)?;
    let file = LocalSong { track: Track { isrc: Some("USQX91300108".into()), ..file_named("Some Channel - Daft Punk - Get Lucky", Some(248_500)).track }, ..Default::default() };
    // The ISRC's row wins, as in `upsert_track`: no failure, both rows stay, every time.
    for _ in 0..2 {
        lib.replace_local(std::slice::from_ref(&file))?;
        assert_eq!(lib.tracks()?.len(), 2);
    }
    Ok(())
}

#[test]
fn a_row_with_a_service_id_is_never_folded_into_a_song_by_a_scan() -> Result<()> {
    let lib = Library::in_memory()?;
    let file = file_named("Some Channel - Daft Punk - Get Lucky", Some(248_500));
    // The file's own row from an earlier scan, a video picked for it by hand since.
    lib.replace_local(std::slice::from_ref(&file))?;
    let own = lib.tracks()?[0].id;
    lib.set_version(own, &heard(&file.track.title, &file.track.artist, Some(248_000), "pickedVideo1"))?;
    lib.upsert_track(&heard("Get Lucky", "Daft Punk", Some(248_000), "5NV6Rdv1a3I"))?;
    for _ in 0..2 {
        lib.replace_local(std::slice::from_ref(&file))?;
        let songs = lib.tracks()?;
        assert_eq!(songs.len(), 2, "the picked version stays its own row");
        assert!(songs.iter().any(|song| song.id == own && song.track.ids.contains_key(&Source::Youtube) && song.track.ids.contains_key(&Source::Local)));
    }
    Ok(())
}

#[test]
fn a_moved_file_keeps_the_plays_of_a_song_that_has_nothing_else() -> Result<()> {
    let lib = Library::in_memory()?;
    let before = file_named("Daft Punk - Get Lucky", Some(248_500));
    lib.replace_local(std::slice::from_ref(&before))?;
    let song = lib.tracks()?[0].id;
    lib.record_play(&crate::history::Play { track_id: song, started_at: 1, listened_ms: 200_000, completed: true, ..Default::default() })?;
    lib.set_rating(song, 8)?;
    // The folder was renamed and the file got a channel in its name: one scan sees the new path only.
    lib.replace_local(&[file_named("Some Channel - Daft Punk - Get Lucky", Some(248_500))])?;
    let songs = lib.tracks()?;
    assert_eq!(songs.len(), 1);
    assert_eq!(songs[0].id, song);
    assert_eq!(songs[0].track.ids.get(&Source::Local).map(String::as_str), Some("C:/m/Some Channel - Daft Punk - Get Lucky.mp3"));
    assert_eq!(lib.play_stats()?.get(&song).map(|stats| (stats.0, stats.2)), Some((1, 8)));
    Ok(())
}

#[test]
fn a_file_naming_another_version_of_the_song_links_to_nothing() -> Result<()> {
    let scanned = |stem: &str| -> Result<usize> {
        let lib = Library::in_memory()?;
        lib.upsert_track(&heard("Get Lucky", "Daft Punk", Some(248_000), "5NV6Rdv1a3I"))?;
        lib.replace_local(&[file_named(stem, Some(248_500))])?;
        Ok(lib.tracks()?.len())
    };
    // A tag the comparison leaves out ("official", "video", "audio") can hold the version.
    for stem in ["Some Channel - Daft Punk - Get Lucky (Official Live Video)", "Some Channel - Daft Punk - Get Lucky [Instrumental Audio]", "Some Channel - Daft Punk - Get Lucky (Official Karaoke Video)"] {
        assert_eq!(scanned(stem)?, 2, "{stem}");
    }
    // One that says no version is the song.
    assert_eq!(scanned("Some Channel - Daft Punk - Get Lucky (Official Video)")?, 1);
    Ok(())
}

#[test]
fn a_cover_by_a_known_artist_is_no_link_but_a_channel_that_is_nobody_is() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.upsert_track(&heard("Hello", "Adele", Some(295_000), "YQHsXMglC9A"))?;
    lib.upsert_track(&heard("Mad World", "Boyce Avenue", Some(210_000), "0000000000A"))?;
    lib.upsert_track(&heard("Get Lucky", "Daft Punk", Some(248_000), "5NV6Rdv1a3I"))?;
    // An earlier scan left a file of this channel as a row of its own: its channel is no artist for that.
    lib.replace_local(&[file_named("Some Channel - Someone - Unheard Song", Some(180_000))])?;
    let linked = |stem: &str, ms: u32| -> Result<usize> {
        lib.replace_local(&[file_named("Some Channel - Someone - Unheard Song", Some(180_000)), file_named(stem, Some(ms))])?;
        Ok(lib.tracks()?.iter().filter(|song| song.track.ids.contains_key(&Source::Local) && song.track.ids.contains_key(&Source::Youtube)).count())
    };
    assert_eq!(linked("Boyce Avenue - Adele - Hello", 295_500)?, 0, "a channel already an artist, naming another");
    assert_eq!(linked("Some Channel - Adele - Hello", 295_500)?, 1);
    assert_eq!(linked("Daft Punk - Daft Punk - Get Lucky", 248_500)?, 1, "the artist's own channel");
    Ok(())
}

#[test]
fn a_cover_arriving_as_the_original_file_leaves_does_not_take_its_place() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.upsert_track(&heard("Mad World", "Boyce Avenue", Some(210_000), "0000000000A"))?;
    let hello = lib.upsert_track(&heard("Hello", "Adele", Some(295_000), "YQHsXMglC9A"))?;
    // Adele's file is folded into her song; then a scan where it is gone and a cover of it, by an artist we know, comes.
    lib.replace_local(&[file_named("Some Channel - Adele - Hello", Some(295_500))])?;
    assert!(lib.tracks()?.iter().any(|song| song.id == hello && song.track.ids.contains_key(&Source::Local)));
    lib.replace_local(&[file_named("Boyce Avenue - Adele - Hello", Some(295_500))])?;
    let adele = lib.tracks()?.into_iter().find(|song| song.id == hello).unwrap();
    assert!(!adele.track.ids.contains_key(&Source::Local), "the cover is no file of Adele's song");
    assert_eq!(lib.local_files()?.len(), 1);
    // The same file moved to another folder (its name kept) is still its song's.
    lib.replace_local(&[file_named("Some Channel - Adele - Hello", Some(295_500))])?;
    let moved = |dir: &str| LocalSong { track: Track { ids: BTreeMap::from([(Source::Local, format!("{dir}/Some Channel - Adele - Hello.mp3"))]), ..file_named("Some Channel - Adele - Hello", Some(295_500)).track }, ..Default::default() };
    lib.replace_local(&[moved("C:/a")])?;
    lib.replace_local(&[moved("C:/b")])?;
    assert!(lib.tracks()?.iter().any(|song| song.id == hello && song.track.ids.contains_key(&Source::Local)));
    Ok(())
}

#[test]
fn a_song_folded_into_another_brings_its_edits_and_leaves_its_playlists_once() -> Result<()> {
    let lib = Library::in_memory()?;
    let song = |title: &str, video: &str| lib.upsert_track(&heard(title, "Daft Punk", Some(200_000), video));
    let (dupe, other, keep) = (song("Get Lucky - upload", "AAAAAAAAAAA")?, song("Contact", "BBBBBBBBBBB")?, song("Get Lucky", "CCCCCCCCCCC")?);
    // A playlist that held both rows, and the Live Editor's versions of each, one active in each.
    let road = lib.edit_playlist(PlaylistEdit::Create { name: "Road".into() })?.unwrap();
    lib.edit_playlist(PlaylistEdit::Add { id: road, track_ids: vec![dupe, other, keep] })?;
    lib.db.execute("UPDATE playlists SET updated = 1", [])?;
    for (id, name) in [(dupe, "Slowed"), (keep, "Sped up")] {
        let edit = lib.save_edit(None, Some(&format!("t:{id}")), name, "{}", 100)?;
        lib.activate_edit(&format!("t:{id}"), Some(edit))?;
    }
    lib.merge_tracks(keep, &[dupe])?;
    assert_eq!(lib.playlist_tracks(road)?.iter().map(|t| t.id).collect::<Vec<_>>(), [other, keep], "the song once: its own place stays, the folded row's goes");
    let updated: i64 = lib.db.query_row("SELECT updated FROM playlists WHERE id = ?1", [road], |row| row.get(0))?;
    assert!(updated > 1, "a playlist that changed says so, or a synced PC keeps the old one");
    let edits = lib.edits(Some(&format!("t:{keep}")))?;
    assert_eq!(edits.iter().map(|edit| edit.name.as_str()).collect::<Vec<_>>(), ["Slowed", "Sped up"]);
    assert!(edits.iter().any(|edit| edit.active && edit.name == "Sped up"), "the song's own active version stays");
    assert_eq!(edits.iter().filter(|edit| edit.active).count(), 1, "one active version");
    assert!(lib.edits(Some(&format!("t:{dupe}")))?.is_empty());
    Ok(())
}

#[test]
fn a_song_put_twice_in_a_playlist_on_purpose_stays_twice_after_a_fold() -> Result<()> {
    let lib = Library::in_memory()?;
    let file = file_named("Some Channel - Daft Punk - Get Lucky", Some(248_500));
    lib.replace_local(std::slice::from_ref(&file))?;
    let own = lib.tracks()?[0].id;
    let other = lib.upsert_track(&heard("Contact", "Daft Punk", Some(200_000), "BBBBBBBBBBB"))?;
    let road = lib.edit_playlist(PlaylistEdit::Create { name: "Road".into() })?.unwrap();
    lib.edit_playlist(PlaylistEdit::Add { id: road, track_ids: vec![own, other, own] })?;
    let song = lib.upsert_track(&heard("Get Lucky", "Daft Punk", Some(248_000), "5NV6Rdv1a3I"))?;
    lib.replace_local(&[file])?;
    assert_eq!(lib.playlist_tracks(road)?.iter().map(|t| t.id).collect::<Vec<_>>(), [song, other, song], "both places the user gave it");
    Ok(())
}

#[test]
fn a_version_word_inside_another_word_is_no_version_and_a_song_that_is_the_live_one_is_no_studio_file() -> Result<()> {
    let linked = |song: &str, file: &str| -> Result<usize> {
        let lib = Library::in_memory()?;
        lib.upsert_track(&heard(song, "Daft Punk", Some(248_000), "0000000000A"))?;
        lib.replace_local(&[file_named(file, Some(248_500))])?;
        Ok(lib.tracks()?.len())
    };
    // "alive" holds "live", and is not it.
    assert_eq!(linked("Alive", "Some Channel - Daft Punk - Alive (Official Live Video)")?, 2, "the live one is no studio Alive");
    // The song is the live video: a studio file is not it.
    assert_eq!(linked("Get Lucky (Official Live Video)", "Some Channel - Daft Punk - Get Lucky")?, 2);
    // Both say the same version.
    assert_eq!(linked("Get Lucky (Live)", "Some Channel - Daft Punk - Get Lucky (Live)")?, 1);
    Ok(())
}

#[test]
fn a_row_renamed_by_hand_is_not_folded_by_a_scan() -> Result<()> {
    let lib = Library::in_memory()?;
    let file = file_named("Some Channel - Daft Punk - Get Lucky", Some(248_500));
    lib.replace_local(std::slice::from_ref(&file))?;
    let own = lib.tracks()?[0].id;
    lib.set_details(own, "My own remix", "Me", None)?;
    lib.upsert_track(&heard("Get Lucky", "Daft Punk", Some(248_000), "5NV6Rdv1a3I"))?;
    lib.replace_local(&[file])?;
    assert!(lib.tracks()?.iter().any(|song| song.id == own && song.track.title == "My own remix"), "the name the user gave stays");
    Ok(())
}

#[test]
fn a_moved_file_still_finds_its_song_once_its_channel_became_an_artist() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.replace_local(&[file_named("Daft Punk - Get Lucky", Some(248_500))])?;
    let song = lib.tracks()?[0].id;
    lib.set_rating(song, 8)?;
    let moved = |folder: &str| {
        let mut file = file_named("Some Channel - Daft Punk - Get Lucky", Some(248_500));
        file.track.ids = BTreeMap::from([(Source::Local, format!("{folder}/Some Channel - Daft Punk - Get Lucky.mp3"))]);
        file
    };
    lib.replace_local(&[moved("C:/a")])?;
    assert!(lib.tracks()?.iter().any(|row| row.id == song));
    // A video of the channel with no dash in its title comes in, then the folder is renamed.
    lib.upsert_track(&heard("News", "Some Channel", Some(60_000), "CCCCCCCCCCC"))?;
    lib.replace_local(&[moved("C:/b")])?;
    assert!(lib.tracks()?.iter().any(|row| row.id == song), "the song, its rating with it, is still there");
    assert_eq!(lib.play_stats()?.get(&song).map(|stats| stats.2), Some(8));
    Ok(())
}

#[test]
fn a_guessed_link_does_not_write_the_files_isrc_on_the_song() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.upsert_track(&heard("Get Lucky", "Daft Punk", Some(248_000), "5NV6Rdv1a3I"))?;
    let file = LocalSong { track: Track { isrc: Some("USQX91300108".into()), ..file_named("Some Channel - Daft Punk - Get Lucky", Some(248_500)).track }, ..Default::default() };
    lib.replace_local(&[file])?;
    let songs = lib.tracks()?;
    assert_eq!(songs.len(), 1);
    assert_eq!(songs[0].track.isrc, None, "a wrong link would otherwise call the wrong song by its ISRC");
    Ok(())
}

#[test]
fn files_named_the_usual_ways_scan_as_they_did() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.upsert_track(&heard("Back in Black", "AC-DC", Some(255_000), "pAgnJDJN4VA"))?;
    lib.upsert_track(&heard("Get Lucky", "Daft Punk", Some(248_000), "5NV6Rdv1a3I"))?;
    // "Artist - Title" links by its names; a version after a dash is part of the title, no other artist.
    lib.replace_local(&[file_named("AC-DC - Back in Black", Some(255_500)), file_named("Daft Punk - Get Lucky - Radio Edit", Some(248_000))])?;
    let songs = lib.tracks()?;
    assert_eq!(songs.len(), 3);
    let by_title = |title: &str| songs.iter().find(|song| song.track.title == title).unwrap();
    assert_eq!(by_title("Back in Black").track.ids.len(), 2);
    assert_eq!((by_title("Get Lucky - Radio Edit").track.artist.as_str(), by_title("Get Lucky").track.ids.len()), ("Daft Punk", 1));
    Ok(())
}

#[test]
fn find_does_not_write() -> Result<()> {
    let lib = Library::in_memory()?;
    let id = lib.upsert_track(&spotify())?;
    assert_eq!(lib.find(&youtube())?, Some(id), "fuzzy match");
    assert_eq!(lib.find(&Track { title: "Other".into(), ..youtube() })?, None);
    assert_eq!(lib.tracks()?.len(), 1);
    Ok(())
}

#[test]
fn custom_playlist_lifecycle() -> Result<()> {
    let lib = Library::in_memory()?;
    let a = lib.upsert_track(&spotify())?;
    let b = lib.upsert_track(&Track { title: "Nightcall".into(), artist: "Kavinsky".into(), ..youtube() })?;
    let id = lib.edit_playlist(PlaylistEdit::Create { name: "  Road trip ".into() })?.unwrap();
    lib.edit_playlist(PlaylistEdit::Add { id, track_ids: vec![a, b, a] })?;
    lib.edit_playlist(PlaylistEdit::Move { id, from: 2, to: 0 })?;
    lib.edit_playlist(PlaylistEdit::RemoveMany { id, rows: vec![(1, a)] })?;
    assert_eq!(lib.playlist_tracks(id)?.iter().map(|t| t.id).collect::<Vec<_>>(), vec![a, b]);
    lib.edit_playlist(PlaylistEdit::Rename { id, name: "Route".into() })?;
    let p = lib.playlists()?.into_iter().find(|p| p.id == id).unwrap();
    assert_eq!((p.name.as_str(), p.track_count, p.custom), ("Route", 2, true));
    lib.edit_playlist(PlaylistEdit::Delete { id })?;
    assert!(lib.playlists()?.is_empty());
    Ok(())
}

#[test]
fn imported_playlists_are_read_only_but_duplicable() -> Result<()> {
    let lib = Library::in_memory()?;
    let id = lib.save_playlist(Source::Spotify, "p1", "Likes", &[spotify(), youtube()])?;
    assert!(lib.edit_playlist(PlaylistEdit::Rename { id, name: "X".into() }).is_err());
    assert!(lib.edit_playlist(PlaylistEdit::Delete { id }).is_err());
    assert!(lib.edit_playlist(PlaylistEdit::Create { name: " ".into() }).is_err());
    let copy = lib.edit_playlist(PlaylistEdit::Duplicate { id, name: "Likes perso".into() })?.unwrap();
    assert_eq!(lib.playlist_tracks(copy)?.len(), lib.playlist_tracks(id)?.len());
    // Re-sync replaces import, copy stays.
    lib.save_playlist(Source::Spotify, "p1", "Likes", &[])?;
    assert_eq!(lib.playlist_tracks(copy)?.len(), 2);
    Ok(())
}

#[test]
fn settings_roundtrip_and_overwrite() -> Result<()> {
    let lib = Library::in_memory()?;
    assert_eq!(lib.setting("ui")?, None);
    lib.set_setting("ui", &serde_json::json!({ "theme": "paper" }))?;
    lib.set_setting("ui", &serde_json::json!({ "theme": "graphite" }))?;
    assert_eq!(lib.setting("ui")?, Some(serde_json::json!({ "theme": "graphite" })));
    Ok(())
}

#[test]
fn migrations_end_at_the_schema_version_and_newer_libraries_are_refused() -> Result<()> {
    let lib = Library::in_memory()?;
    assert_eq!(lib.db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?, SCHEMA_VERSION);
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("library.db");
    drop(Library::open(&path)?);
    Connection::open(&path)?.execute_batch(&format!("PRAGMA user_version = {};", SCHEMA_VERSION + 1))?;
    let e = Library::open(&path).err().expect("refused");
    assert_eq!(e.downcast_ref::<NewerLibrary>(), Some(&NewerLibrary(SCHEMA_VERSION + 1)));
    Ok(())
}

/// 50,000-song library (2026-10-22 pass): load time. `cargo test -p music-core --release -- --ignored fifty`.
#[test]
#[ignore]
fn fifty_thousand_songs_load_fast() -> Result<()> {
    let lib = Library::in_memory()?;
    let t0 = std::time::Instant::now();
    lib.tx(|| {
        for i in 0..50_000 {
            let mut t = spotify();
            t.title = format!("Song {i}");
            t.artist = format!("Artist {}", i % 4000);
            t.isrc = None;
            t.ids = BTreeMap::from([(Source::Youtube, format!("v{i:010}"))]);
            lib.upsert_track(&t)?;
        }
        Ok(())
    })?;
    let insert = t0.elapsed();
    let t1 = std::time::Instant::now();
    let all = lib.tracks()?;
    let load = t1.elapsed();
    eprintln!("50k: insert {insert:?}, load {load:?}");
    assert_eq!(all.len(), 50_000);
    assert!(load.as_millis() < 1500, "load took {load:?}");
    Ok(())
}

/// What the UI reads after a like, whole library vs. changes only (2026-10-28 pass), 50,000 songs in 21 playlists.
/// `cargo test -p music-core --release -- --ignored --nocapture fifty_thousand_reads`. MUSIC_BENCH_JSON=<file>: the
/// whole answer written there (webview parse timed apart).
#[test]
#[ignore]
fn fifty_thousand_reads() -> Result<()> {
    #[derive(Serialize)]
    struct Whole {
        tracks: Vec<LibraryTrack>,
        playlists: Vec<LibraryPlaylist>,
    }
    let lib = Library::in_memory()?;
    let t0 = std::time::Instant::now();
    let ids = lib.tx(|| {
        (0..50_000)
            .map(|i| {
                let mut t = spotify();
                t.title = format!("Song {i}");
                t.artist = format!("Artist {}", i % 4000);
                t.isrc = None;
                t.ids = BTreeMap::from([(Source::Youtube, format!("v{i:010}"))]);
                // A third also on Spotify (no music guess for those).
                if i % 3 == 0 {
                    t.ids.insert(Source::Spotify, format!("s{i:010}"));
                }
                lib.upsert_track(&t)
            })
            .collect::<Result<Vec<_>>>()
    })?;
    let liked = lib.edit_playlist(PlaylistEdit::Create { name: "Liked Music".into() })?.unwrap();
    lib.edit_playlist(PlaylistEdit::Add { id: liked, track_ids: ids[..2000].to_vec() })?;
    for n in 0..20 {
        let p = lib.edit_playlist(PlaylistEdit::Create { name: format!("Mix {n}") })?.unwrap();
        lib.edit_playlist(PlaylistEdit::Add { id: p, track_ids: ids[n * 500..n * 500 + 500].to_vec() })?;
    }
    eprintln!("50k: insert {:?}", t0.elapsed());
    let t0 = std::time::Instant::now();
    lib.tx(|| {
        for i in 0..50_000 {
            let mut t = spotify();
            t.title = format!("Song {i}");
            t.artist = format!("Artist {}", i % 4000);
            t.isrc = None;
            t.ids = BTreeMap::from([(Source::Youtube, format!("v{i:010}"))]);
            lib.upsert_track(&t)?;
        }
        Ok(())
    })?;
    eprintln!("50k: seen again {:?}", t0.elapsed());

    let t = std::time::Instant::now();
    let whole = serde_json::to_string(&Whole { tracks: lib.tracks()?, playlists: lib.playlists()? })?;
    let orders = serde_json::to_string(&lib.playlist_orders()?)?;
    eprintln!("whole read: {:?}, {} + {} bytes (library + orders)", t.elapsed(), whole.len(), orders.len());
    let t = std::time::Instant::now();
    lib.music_words()?;
    eprintln!("  of which music words: {:?}", t.elapsed());
    if let Ok(path) = std::env::var("MUSIC_BENCH_JSON") {
        std::fs::write(path, &whole)?;
    }

    lib.forget_changes()?;
    let changes = |what: &str, edit: &dyn Fn() -> Result<()>| -> Result<()> {
        edit()?;
        let t = std::time::Instant::now();
        let c = serde_json::to_string(&lib.take_changes(5000)?.expect("small"))?;
        eprintln!("{what}, changes read: {:?}, {} bytes", t.elapsed(), c.len());
        Ok(())
    };
    changes("like (Liked Music, 2,000 songs)", &|| lib.edit_playlist(PlaylistEdit::Add { id: liked, track_ids: vec![ids[40_000]] }).map(drop))?;
    changes("song added", &|| lib.upsert_track(&Track { title: "New".into(), ..song(1) }).map(drop))?;
    changes("song out of the library and a playlist", &|| lib.remove_track(ids[100]))?;
    let rows = lib.playlist_tracks(liked)?;
    let t = std::time::Instant::now();
    lib.judged(rows.clone(), None)?;
    let all = t.elapsed();
    let t = std::time::Instant::now();
    lib.playlist_tracks(liked)?;
    eprintln!("Liked Music opened: {:?} (judged among the whole library: {all:?} more)", t.elapsed());
    Ok(())
}

#[test]
fn an_older_library_is_copied_before_migrating_a_new_one_is_not() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("library.db");
    let copy = dir.path().join(format!("library-before-v{SCHEMA_VERSION}.db"));
    let fresh = dir.path().join("fresh.db");
    drop(Library::open(&fresh)?);
    assert!(!dir.path().join(format!("library-before-v{SCHEMA_VERSION}.db")).exists(), "brand-new library: nothing to keep");
    // An old library (schema 0) holding something.
    Connection::open(&path)?.execute_batch("CREATE TABLE notes (x TEXT); INSERT INTO notes VALUES ('kept');")?;
    let lib = Library::open(&path)?;
    assert_eq!(lib.db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?, SCHEMA_VERSION);
    let old = Connection::open(&copy)?;
    assert_eq!(old.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?, 0);
    assert_eq!(old.query_row("SELECT x FROM notes", [], |r| r.get::<_, String>(0))?, "kept");
    assert_eq!(old.query_row("SELECT count(*) FROM sqlite_master WHERE name = 'tracks'", [], |r| r.get::<_, i64>(0))?, 0);
    assert!(!dir.path().join(format!("library-before-v{SCHEMA_VERSION}.db.part")).exists());
    // Daily copy: made once, then fresh.
    lib.upsert_track(&spotify())?;
    assert!(keep_daily_copy(&path)?);
    assert!(!keep_daily_copy(&path)?);
    assert_eq!(Connection::open(dir.path().join("library-daily.db"))?.query_row("SELECT count(*) FROM tracks", [], |r| r.get::<_, i64>(0))?, 1);
    Ok(())
}

#[test]
fn a_library_from_before_chapters_gains_their_column_and_keeps_its_songs() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("library.db");
    // As version 25 left it.
    let old = Library::open(&path)?;
    old.upsert_track(&song(1))?;
    old.db.execute_batch(&format!("DROP TRIGGER temp.song_set; {BEFORE_V27} ALTER TABLE tracks DROP COLUMN chapters; PRAGMA user_version = 25;"))?;
    drop(old);
    let lib = Library::open(&path)?;
    assert_eq!(lib.db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?, SCHEMA_VERSION);
    assert_eq!(lib.db.query_row("SELECT count(*) FROM tracks WHERE chapters IS NULL", [], |r| r.get::<_, i64>(0))?, 1);
    assert_eq!(lib.tracks()?.len(), 1);
    Ok(())
}

/// Takes today's library back before v27: a play without where it came from.
const BEFORE_V27: &str = "DROP TRIGGER playlist_name_kept; ALTER TABLE plays DROP COLUMN from_kind; ALTER TABLE plays DROP COLUMN from_id; ALTER TABLE plays DROP COLUMN from_name;";

/// What an older library holds, read the same way before and after: each query's rows as one text.
fn held(db: &Connection, queries: &[&str]) -> Result<Vec<String>> {
    queries.iter().map(|query| Ok(db.query_row(&format!("SELECT coalesce(group_concat(row, ';'), '') FROM ({query})"), [], |r| r.get(0))?)).collect()
}

/// Songs, playlists in order, plays, likes (never / less) and ratings: what every version since 22 holds.
const KEPT: [&str; 6] = [
    "SELECT id || ' ' || title || ' ' || artist AS row FROM tracks ORDER BY id",
    "SELECT id || ' ' || source || ' ' || source_id || ' ' || name AS row FROM playlists ORDER BY id",
    "SELECT playlist_id || ' ' || track_id || ' ' || position AS row FROM playlist_tracks ORDER BY playlist_id, position",
    "SELECT track_id || ' ' || started_at || ' ' || listened_ms || ' ' || completed AS row FROM plays ORDER BY started_at",
    "SELECT track_id || ' ' || pref AS row FROM track_prefs ORDER BY track_id",
    "SELECT track_id || ' ' || stars AS row FROM track_ratings ORDER BY track_id",
];
const ADDED: &str = "SELECT playlist_id || ' ' || track_id || ' ' || at AS row FROM playlist_added ORDER BY playlist_id, track_id";
const PUSH: &str = "SELECT playlist_id || ' ' || track_id || ' ' || tries AS row FROM pending_push ORDER BY playlist_id, track_id";

/// A library filled today, taken back to what `version` had (`downgrade`: what later versions added, undone on a plain
/// connection, without this run's triggers), then opened again: everything `queries` read is still there.
fn keeps_everything_from(version: i64, downgrade: &str, queries: &[&str]) -> Result<Library> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("library.db");
    let library = Library::open(&path)?;
    let list = library.save_playlist(Source::Youtube, "p1", "Road trip", &[song(1), song(2)])?;
    let (first, added) = (library.upsert_track(&song(1))?, library.upsert_track(&song(9))?);
    library.edit_playlist(PlaylistEdit::Add { id: list, track_ids: vec![added] })?;
    library.add_pending_push(list, &[added])?;
    library.record_play(&crate::history::Play { track_id: first, started_at: 100, listened_ms: 200_000, completed: true, ..Default::default() })?;
    library.set_pref(first, Some(crate::history::Pref::Less))?;
    library.set_rating(added, 8)?;
    drop(library);
    let old = Connection::open(&path)?;
    old.execute_batch(&format!("{BEFORE_V27} {downgrade} PRAGMA user_version = {version};"))?;
    let before = held(&old, queries)?;
    assert!(before.iter().all(|rows| !rows.is_empty()), "a fixture with nothing to keep: {before:?}");
    drop(old);
    let library = Library::open(&path)?;
    assert_eq!(library.db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?, SCHEMA_VERSION);
    assert_eq!(held(&library.db, queries)?, before);
    // The folder goes with `dir`: the open library is only read from here on.
    Ok(library)
}

#[test]
fn a_version_26_library_gains_where_a_play_came_from_and_keeps_its_plays() -> Result<()> {
    let library = keeps_everything_from(26, "", &KEPT)?;
    let play = library.plays()?.remove(0);
    assert_eq!((play.listened_ms, play.from_kind, play.from_id, play.from_name), (200_000, None, None, None));
    Ok(())
}

#[test]
fn a_version_27_library_keeps_its_plays_and_now_a_deleted_playlists_name() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let path = dir.path().join("library.db");
    let old = Library::open(&path)?;
    let list = old.save_playlist(Source::Youtube, "p1", "Road trip", &[song(1)])?;
    let play = crate::history::Play { track_id: old.upsert_track(&song(1))?, started_at: 100, listened_ms: 200_000, from_kind: Some("playlist".into()), from_id: Some(list), ..Default::default() };
    old.record_play(&play)?;
    drop(old);
    Connection::open(&path)?.execute_batch("DROP TRIGGER playlist_name_kept; PRAGMA user_version = 27;")?;
    let library = Library::open(&path)?;
    assert_eq!(library.db.query_row("PRAGMA user_version", [], |r| r.get::<_, i64>(0))?, SCHEMA_VERSION);
    assert_eq!(library.plays()?, std::slice::from_ref(&play));
    library.db.execute("DELETE FROM playlists WHERE id = ?1", [list])?;
    assert_eq!(library.plays()?, [crate::history::Play { from_id: None, from_name: Some("Road trip".into()), ..play }]);
    Ok(())
}

#[test]
fn a_version_22_library_gains_added_songs_and_keeps_everything() -> Result<()> {
    let library = keeps_everything_from(22, "ALTER TABLE tracks DROP COLUMN chapters; DROP TABLE pending_push; DROP TABLE playlist_added;", &KEPT)?;
    assert_eq!(held(&library.db, &[ADDED, PUSH])?, ["", ""]);
    Ok(())
}

#[test]
fn a_version_23_library_gains_pending_pushes_and_keeps_its_added_songs() -> Result<()> {
    let queries = [&KEPT[..], &[ADDED]].concat();
    let library = keeps_everything_from(23, "ALTER TABLE tracks DROP COLUMN chapters; DROP TABLE pending_push; ALTER TABLE playlist_added DROP COLUMN sent;", &queries)?;
    assert_eq!(held(&library.db, &[PUSH])?, [""]);
    Ok(())
}

#[test]
fn a_version_24_library_keeps_its_waiting_songs_none_marked_sent() -> Result<()> {
    let queries = [&KEPT[..], &[ADDED, PUSH]].concat();
    let library = keeps_everything_from(24, "ALTER TABLE tracks DROP COLUMN chapters; ALTER TABLE playlist_added DROP COLUMN sent;", &queries)?;
    assert_eq!(library.db.query_row("SELECT count(*) FROM playlist_added WHERE sent != 0", [], |r| r.get::<_, i64>(0))?, 0);
    Ok(())
}

#[test]
fn a_backup_comes_back_whole_and_only_a_library_is_taken() -> Result<()> {
    let dir = tempfile::tempdir()?;
    let at = |name: &str| dir.path().join(name);
    let (path, file) = (at("library.db"), at("Legato 2026-11-01.legato"));
    let mut lib = Library::open(&path)?;
    lib.upsert_track(&song(1))?;
    lib.set_setting("ui", &serde_json::json!({ "theme": "dark" }))?;
    back_up(&path, &file)?;
    lib.upsert_track(&song(2))?;
    lib.restore(&file)?;
    assert_eq!(lib.tracks()?.len(), 1);
    assert_eq!(lib.setting("ui")?, Some(serde_json::json!({ "theme": "dark" })));
    // The library as it was, beside it.
    assert_eq!(Connection::open(at("library-before-restore.db"))?.query_row("SELECT count(*) FROM tracks", [], |r| r.get::<_, i64>(0))?, 2);
    // A text file, another database, a newer app's library: refused, nothing changed.
    std::fs::write(at("notes.txt"), "hello")?;
    Connection::open(at("other.db"))?.execute_batch("CREATE TABLE notes (x TEXT);")?;
    Connection::open(at("newer.db"))?.execute_batch("CREATE TABLE tracks (x); CREATE TABLE playlists (x); CREATE TABLE settings (x); PRAGMA user_version = 999;")?;
    for bad in ["notes.txt", "other.db"] {
        assert_eq!(lib.restore(&at(bad)).unwrap_err().to_string(), NOT_A_BACKUP, "{bad}");
    }
    assert!(lib.restore(&at("newer.db")).unwrap_err().is::<NewerLibrary>());
    assert_eq!(lib.tracks()?.len(), 1);
    Ok(())
}

#[test]
fn edits_per_song_presets_and_one_active() -> Result<()> {
    let lib = Library::in_memory()?;
    let a = lib.save_edit(None, Some("t:1"), "Slowed", "{\"speed\":0.8}", 1)?;
    let b = lib.save_edit(None, Some("t:1"), "8D", "{}", 2)?;
    lib.save_edit(None, None, "My preset", "{}", 3)?;
    assert_eq!(lib.edits(Some("t:1"))?.iter().map(|e| e.name.as_str()).collect::<Vec<_>>(), ["Slowed", "8D"]);
    assert_eq!(lib.edits(None)?.len(), 1);
    lib.activate_edit("t:1", Some(a))?;
    lib.activate_edit("t:1", Some(b))?;
    let active: Vec<i64> = lib.edits(Some("t:1"))?.into_iter().filter(|e| e.active).map(|e| e.id).collect();
    assert_eq!(active, [b]);
    // Another song's id can't be made active here.
    lib.activate_edit("t:2", Some(b))?;
    assert!(lib.edits(Some("t:1"))?.iter().any(|e| e.active));
    lib.save_edit(Some(a), None, "Slowed more", "{\"speed\":0.7}", 4)?;
    assert_eq!(lib.edits(Some("t:1"))?[0].name, "Slowed more");
    lib.delete_edit(b)?;
    assert_eq!(lib.edits(Some("t:1"))?.len(), 1);
    Ok(())
}

#[test]
fn lyrics_cache_keeps_finds_and_misses() -> Result<()> {
    let lib = Library::in_memory()?;
    assert_eq!(lib.cached_lyrics("a|b|200")?, None);
    lib.save_lyrics("a|b|200", None, 10)?;
    assert_eq!(lib.cached_lyrics("a|b|200")?, Some((None, 10)));
    lib.save_lyrics("a|b|200", Some("{}"), 20)?;
    assert_eq!(lib.cached_lyrics("a|b|200")?, Some((Some("{}".into()), 20)));
    Ok(())
}

#[test]
fn a_line_finds_library_songs_by_their_cached_lyrics() -> Result<()> {
    let lib = Library::in_memory()?;
    let one = lib.upsert_track(&song(1))?;
    lib.upsert_track(&song(2))?;
    let sung = |text: &str| serde_json::json!({ "lines": [], "plain": text, "instrumental": false, "source": "LRCLIB" }).to_string();
    // Cached under another length and an older version: still the same song.
    lib.save_lyrics(&lyrics::key("ARTIST 1", "Song 1", Some(200_000)).replace("v5|", "v4|"), Some(&sung("Hello there\nGeneral Kenobi")), 1)?;
    lib.save_lyrics(&lyrics::key("Artist 2", "Song 2", None), None, 1)?;
    lib.save_lyrics(&lyrics::key("Someone", "Not mine", None), Some(&sung("General Kenobi again")), 1)?;
    assert_eq!(lib.lyrics_search("general ken", 10)?, [LyricHit { track_id: one, line: "General Kenobi".into() }]);
    assert!(lib.lyrics_search("general ken", 0)?.is_empty());
    assert!(lib.lyrics_search("obi wan", 10)?.is_empty());
    Ok(())
}

#[test]
fn a_songs_own_lyrics_are_found_once_and_survive_clear_caches() -> Result<()> {
    let lib = Library::in_memory()?;
    let one = lib.upsert_track(&song(1))?;
    let key = lyrics::key("Artist 1", "Song 1", Some(200_000));
    lib.save_own_lyrics(&key, &lyrics::from_file("[00:01.00]Hello there\n[00:03.00]General Kenobi").unwrap(), 1)?;
    let found = [LyricHit { track_id: one, line: "General Kenobi".into() }];
    assert_eq!(lib.lyrics_search("general ken", 10)?, found);
    // The same words again (the next launch's scan): the row is not written.
    lib.save_own_lyrics(&key, &lyrics::from_file("[00:01.00]Hello there
[00:03.00]General Kenobi").unwrap(), 9)?;
    assert_eq!(lib.cached_lyrics(&lyrics::own_key(&key))?.map(|(_, fetched)| fetched), Some(1));
    // A pick and a fetched answer for the same song: still one hit.
    let body = serde_json::json!({ "lines": [], "plain": "General Kenobi", "instrumental": false, "source": "LRCLIB" }).to_string();
    lib.save_lyrics(&key, Some(&body), 2)?;
    lib.save_lyrics(&lyrics::pick_key(&key), Some(&body), 3)?;
    assert_eq!(lib.lyrics_search("general ken", 10)?, found);
    lib.clear_caches()?;
    assert_eq!(lib.cached_lyrics(&key)?, None);
    assert!(lib.cached_lyrics(&lyrics::own_key(&key))?.is_some());
    assert_eq!(lib.lyrics_search("general ken", 10)?, found);
    Ok(())
}

#[test]
fn a_song_keeps_its_bookmarks_through_a_merge_not_a_removal() -> Result<()> {
    let lib = Library::in_memory()?;
    let (one, two) = (lib.upsert_track(&song(1))?, lib.upsert_track(&song(2))?);
    assert!(lib.add_bookmark(one, 90_000, "  the solo ", 1)?);
    assert!(lib.add_bookmark(one, 30_000, "", 2)?);
    // Twice at the same moment: one bookmark, its note given later.
    assert!(lib.add_bookmark(one, 30_400, "intro ends", 3)?);
    assert!(lib.add_bookmark(one, 30_600, "", 4)?);
    let marks = lib.bookmarks(one)?;
    assert_eq!(marks.iter().map(|b| (b.ms, b.note.as_str())).collect::<Vec<_>>(), [(30_000, "intro ends"), (90_000, "the solo")]);
    // Gone songs and full ones keep nothing.
    assert!(!lib.add_bookmark(999, 1_000, "", 5)?);
    for k in 0..MAX_BOOKMARKS {
        lib.add_bookmark(two, k * 2_000, "", 6)?;
    }
    assert!(!lib.add_bookmark(two, 3_600_000, "", 7)?);
    lib.merge_tracks(two, &[one])?;
    assert_eq!(lib.bookmarks(two)?.len() as i64, MAX_BOOKMARKS + 2);
    lib.delete_bookmark(lib.bookmarks(two)?[0].id)?;
    assert_eq!(lib.bookmarks(two)?.len() as i64, MAX_BOOKMARKS + 1);
    lib.remove_track(two)?;
    assert!(lib.bookmarks(two)?.is_empty());
    Ok(())
}

#[test]
fn a_merge_is_remembered_so_what_the_interface_keeps_by_song_id_can_follow() -> Result<()> {
    let lib = Library::in_memory()?;
    let (one, two, three) = (lib.upsert_track(&song(1))?, lib.upsert_track(&song(2))?, lib.upsert_track(&song(3))?);
    assert!(lib.merged_ids()?.is_empty());
    lib.merge_tracks(two, &[one])?;
    assert_eq!(lib.merged_ids()?, vec![(one, two)]);
    // The song it became is folded in turn: the first pair follows it, so one move reaches the song that is kept.
    lib.merge_tracks(three, &[two])?;
    assert_eq!(lib.merged_ids()?, vec![(one, three), (two, three)]);
    // A song removed is no merge.
    let four = lib.upsert_track(&song(4))?;
    lib.remove_track(four)?;
    assert_eq!(lib.merged_ids()?.len(), 2);
    Ok(())
}

#[test]
fn the_changes_carry_the_merge_journal_when_a_song_went_and_not_otherwise() -> Result<()> {
    let lib = Library::in_memory()?;
    let (one, two) = (lib.upsert_track(&song(1))?, lib.upsert_track(&song(2))?);
    lib.forget_changes()?;
    lib.merge_tracks(two, &[one])?;
    let changes = lib.take_changes(5_000)?.expect("a few songs changed");
    assert_eq!((changes.gone, changes.merged), (vec![one], vec![(one, two)]));
    // A change that removes nothing sends no journal.
    lib.upsert_track(&song(5))?;
    let changes = lib.take_changes(5_000)?.expect("a few songs changed");
    assert!(changes.gone.is_empty() && changes.merged.is_empty());
    Ok(())
}

#[test]
fn the_merge_journal_stays_small_and_an_unreadable_one_is_empty() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.set_setting("mergedIds", &serde_json::json!("not a list"))?;
    assert!(lib.merged_ids()?.is_empty());
    lib.set_setting("mergedIds", &serde_json::json!((0..2_000).map(|n| [n + 10_000, 5]).collect::<Vec<_>>()))?;
    let (keep, dupe) = (lib.upsert_track(&song(1))?, lib.upsert_track(&song(2))?);
    lib.merge_tracks(keep, &[dupe])?;
    let journal = lib.merged_ids()?;
    assert_eq!(journal.len(), 2_000, "the oldest goes past the limit");
    assert_eq!(journal.last(), Some(&(dupe, keep)));
    Ok(())
}

#[test]
fn a_merged_pair_goes_when_its_old_id_is_a_song_again() -> Result<()> {
    let lib = Library::in_memory()?;
    // `two` has the highest id, so the next song takes it once it is folded.
    let (one, two) = (lib.upsert_track(&song(1))?, lib.upsert_track(&song(2))?);
    lib.merge_tracks(one, &[two])?;
    let reused = lib.upsert_track(&song(3))?;
    assert_eq!(reused, two);
    // Gone again before anything read the journal: the pair is not back.
    lib.forget_changes()?;
    lib.remove_track(reused)?;
    let changes = lib.take_changes(5_000)?.expect("a few songs changed");
    assert_eq!((changes.gone, changes.merged), (vec![reused], vec![]));

    // A journal written before this: the pair whose old id is a song already goes at the next read, for good.
    let live = lib.upsert_track(&song(4))?;
    lib.set_setting("mergedIds", &serde_json::json!([[live, one], [500, one]]))?;
    assert_eq!(lib.merged_ids()?, vec![(500, one)]);
    lib.remove_track(live)?;
    assert_eq!(lib.merged_ids()?, vec![(500, one)]);

    // A journal that can't be written back (a full disk) still reads, without the pair.
    lib.set_setting("mergedIds", &serde_json::json!([[one, 500], [501, one]]))?;
    lib.db.execute_batch("CREATE TEMP TRIGGER full_disk BEFORE UPDATE ON settings BEGIN SELECT RAISE(FAIL, 'disk full'); END")?;
    assert_eq!(lib.merged_ids()?, vec![(501, one)]);
    Ok(())
}

#[test]
fn silence_cache_is_by_path_and_modified_time() -> Result<()> {
    let lib = Library::in_memory()?;
    assert_eq!(lib.cached_silence("a.mp3", 5)?, None);
    lib.save_silence("a.mp3", 5, 4_950, Some(200_000), 210_000)?;
    assert_eq!(lib.cached_silence("a.mp3", 5)?, Some((4_950, Some(200_000), 210_000)));
    // Changed file: measured again.
    assert_eq!(lib.cached_silence("a.mp3", 6)?, None);
    lib.save_silence("a.mp3", 6, 0, None, 210_000)?;
    assert_eq!(lib.cached_silence("a.mp3", 6)?, Some((0, None, 210_000)));
    Ok(())
}

#[test]
fn a_waveform_is_kept_until_its_file_changes() -> Result<()> {
    let lib = Library::in_memory()?;
    assert_eq!(lib.cached_waveform("a.flac", 5)?, None);
    lib.save_waveform("a.flac", 5, &[0, 120, 255])?;
    assert_eq!(lib.cached_waveform("a.flac", 5)?, Some(vec![0, 120, 255]));
    assert_eq!(lib.cached_waveform("a.flac", 6)?, None);
    lib.save_waveform("a.flac", 6, &[7])?;
    assert_eq!(lib.cached_waveform("a.flac", 6)?, Some(vec![7]));
    Ok(())
}

#[test]
fn sponsor_cache_keeps_the_empty_answer_too() -> Result<()> {
    let lib = Library::in_memory()?;
    assert_eq!(lib.cached_sponsor("aaaaaaaaaaa")?, None);
    lib.save_sponsor("aaaaaaaaaaa", "[]", 10)?;
    assert_eq!(lib.cached_sponsor("aaaaaaaaaaa")?, Some(("[]".into(), 10)));
    lib.save_sponsor("aaaaaaaaaaa", r#"[{"startS":0,"endS":12}]"#, 20)?;
    assert_eq!(lib.cached_sponsor("aaaaaaaaaaa")?.map(|c| c.1), Some(20));
    Ok(())
}

#[test]
fn the_usual_loudness_is_the_median_of_a_source_once_enough_is_measured() -> Result<()> {
    let lib = Library::in_memory()?;
    for i in 0..30 {
        lib.save_loudness(&format!("C:\\Music\\{i}.mp3"), 1, Some(if i < 20 { -9.0 } else { -25.0 }), 1.0)?;
        lib.save_loudness(&format!("C:\\Music\\silent-{i}.mp3"), 1, None, 0.0)?;
    }
    lib.save_loudness("server:s1:a", 0, Some(-14.0), 1.0)?;
    assert_eq!((lib.usual_loudness(false)?, lib.usual_loudness(true)?), (Some(-9.0), None));
    Ok(())
}

#[test]
fn loudness_cache_is_by_path_and_modified_time() -> Result<()> {
    let lib = Library::in_memory()?;
    assert_eq!(lib.cached_loudness("a.flac", 5)?, None);
    lib.save_loudness("a.flac", 5, Some(-9.25), 0.98)?;
    assert_eq!(lib.cached_loudness("a.flac", 5)?, Some((Some(-9.25), 0.98)));
    // Changed file: measured again. Silent throughout: kept as such, not measured every time.
    assert_eq!(lib.cached_loudness("a.flac", 6)?, None);
    lib.save_loudness("a.flac", 6, None, 0.0)?;
    assert_eq!(lib.cached_loudness("a.flac", 6)?, Some((None, 0.0)));
    Ok(())
}

#[test]
fn unmeasured_files_are_the_librarys_own_not_yet_in_the_cache() -> Result<()> {
    let lib = Library::in_memory()?;
    let file = |n: u32| LocalSong { track: Track { ids: [(Source::Local, format!("C:/Music/{n}.flac"))].into(), ..song(n) }, genre: None, year: None, bpm: None, key: None, chapters: 0, lyrics: None };
    lib.replace_local(&[file(1), file(2), file(3)])?;
    // Measured by an older version, silent or not: known.
    lib.save_loudness("C:/Music/1.flac", 5, Some(-9.0), 1.0)?;
    let mut todo = lib.unmeasured_local(10)?;
    todo.sort();
    assert_eq!(todo, ["C:/Music/2.flac", "C:/Music/3.flac"]);
    assert_eq!(lib.unmeasured_local(1)?.len(), 1);
    lib.save_loudness("C:/Music/2.flac", 5, None, 0.0)?;
    lib.save_loudness("C:/Music/3.flac", 5, Some(-12.0), 1.0)?;
    assert!(lib.unmeasured_local(10)?.is_empty());
    Ok(())
}

#[test]
fn old_sponsor_answers_and_silence_rows_are_dropped() -> Result<()> {
    let lib = Library::in_memory()?;
    let day = 86_400;
    lib.save_sponsor("old", "[]", 1_000_000)?;
    lib.save_sponsor("recent", "[]", 1_000_000 + 20 * day)?;
    lib.save_sponsor("new", "[]", 1_000_000 + 40 * day)?;
    assert_eq!(lib.cached_sponsor("old")?, None);
    assert!(lib.cached_sponsor("recent")?.is_some() && lib.cached_sponsor("new")?.is_some());
    for i in 0..(SILENCE_KEEP + 5) {
        lib.save_silence(&format!("{i}.mp3"), 1, 0, None, 1)?;
    }
    assert_eq!(lib.cached_silence("0.mp3", 1)?, None);
    assert!(lib.cached_silence(&format!("{}.mp3", SILENCE_KEEP + 4), 1)?.is_some());
    Ok(())
}

#[test]
fn v3_backfills_youtube_frames_then_real_covers_win() -> Result<()> {
    // v2 database: no art column yet.
    let db = Connection::open_in_memory()?;
    db.execute_batch(SCHEMA)?;
    db.execute_batch("ALTER TABLE playlists ADD COLUMN custom INTEGER NOT NULL DEFAULT 0;")?;
    db.execute_batch(crate::history::SCHEMA_V2)?;
    let yt = youtube();
    db.execute("INSERT INTO tracks (id, title, artist, duration_ms, match_key) VALUES (1, ?1, ?2, ?3, ?4)", params![yt.title, yt.artist, yt.duration_ms, match_key(&yt.title, &yt.artist)])?;
    db.execute_batch("INSERT INTO track_ids VALUES ('youtube', '5NV6Rdv1a3I', 1);")?;
    let lib = Library::init(db)?;
    let art = || -> Result<Option<String>> { Ok(lib.tracks()?[0].track.art.clone()) };
    assert_eq!(art()?, Some(crate::model::youtube_art("5NV6Rdv1a3I")));
    lib.upsert_track(&spotify())?;
    assert_eq!(art()?, spotify().art, "real cover replaces video frame");
    lib.upsert_track(&Track { art: Some(crate::model::youtube_art("other")), ..youtube() })?;
    assert_eq!(art()?, spotify().art, "frame never replaces a cover");
    Ok(())
}

#[test]
fn rolls_back_on_error() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.db.execute_batch("CREATE TRIGGER boom BEFORE INSERT ON tracks WHEN NEW.title = 'boom' BEGIN SELECT RAISE(ABORT, 'boom'); END;")?;
    let bad = Track { title: "boom".into(), ..youtube() };
    assert!(lib.save_playlist(Source::Spotify, "p1", "X", &[spotify(), bad]).is_err());
    assert!(lib.playlists()?.is_empty());
    assert!(lib.tracks()?.is_empty());
    Ok(())
}

#[test]
fn writes_bump_the_right_version() -> Result<()> {
    let lib = Library::in_memory()?;
    let (l, h) = (lib.versions.library(), lib.versions.history());
    let id = lib.edit_playlist(PlaylistEdit::Create { name: "Mine".into() })?.unwrap();
    assert!(lib.versions.library() > l);
    assert_eq!(lib.versions.history(), h);
    lib.set_setting("x", &serde_json::json!(1))?;
    let l = lib.versions.library();
    lib.edit_playlist(PlaylistEdit::Rename { id, name: "Ours".into() })?;
    assert!(lib.versions.library() > l);
    lib.clear_history()?;
    assert!(lib.versions.history() > h);
    Ok(())
}

/// `run` on a library the UI read whole: its copy patched with `take_changes` (as libraryPatch.ts does) equals a
/// whole read again. Returns the changes and what `run` returned.
fn patched_equals_whole<T>(lib: &Library, run: impl FnOnce() -> Result<T>) -> Result<(Changes, T)> {
    let (mut tracks, mut lists, mut orders) = (lib.tracks()?, lib.playlists()?, lib.playlist_orders()?);
    lib.forget_changes()?;
    let ran = run()?;
    let c = lib.take_changes(1000)?.expect("a small change");
    // SQLite's NOCASE: ASCII folded, then bytes.
    let nocase = |a: &str, b: &str| a.bytes().map(|x| x.to_ascii_lowercase()).cmp(b.bytes().map(|x| x.to_ascii_lowercase()));
    tracks.retain(|t| !c.gone.contains(&t.id) && c.tracks.iter().all(|n| n.id != t.id));
    tracks.extend(c.tracks.iter().cloned());
    tracks.sort_by(|a, b| nocase(&a.track.artist, &b.track.artist).then(nocase(&a.track.title, &b.track.title)).then(a.id.cmp(&b.id)));
    assert_eq!(tracks, lib.tracks()?);
    lists.retain(|p| !c.playlists_gone.contains(&p.id) && c.playlists.iter().all(|n| n.id != p.id));
    lists.extend(c.playlists.iter().cloned());
    lists.sort_by(|a, b| nocase(&a.name, &b.name).then(a.id.cmp(&b.id)));
    assert_eq!(lists, lib.playlists()?);
    // Whole reads leave empty playlists out.
    orders.retain(|id, _| !c.playlists_gone.contains(id) && !c.orders.contains_key(id));
    orders.extend(c.orders.iter().filter(|(_, o)| !o.is_empty()).map(|(id, o)| (*id, o.clone())));
    assert_eq!(orders, lib.playlist_orders()?);
    Ok((c, ran))
}

#[test]
fn changes_follow_likes_adds_edits_and_removals() -> Result<()> {
    let lib = Library::in_memory()?;
    let (a, b) = (lib.upsert_track(&song(1))?, lib.upsert_track(&song(2))?);
    let liked = lib.keep_in_own_likes(&[])?;
    // A like: one playlist and its order, no song row.
    let (c, _) = patched_equals_whole(&lib, || lib.edit_playlist(PlaylistEdit::Add { id: liked, track_ids: vec![a] }))?;
    assert_eq!((c.tracks.len(), c.playlists.len(), &c.orders[&liked]), (0, 1, &vec![a]));
    // Added from a search: its row only (its channel has nothing else).
    let (c, new_id) = patched_equals_whole(&lib, || lib.upsert_track(&song(3)))?;
    assert_eq!(c.tracks.iter().map(|t| t.id).collect::<Vec<_>>(), [new_id]);
    // Seen again, nothing new: nothing logged. A play: only the play counts to read again.
    lib.upsert_track(&song(3))?;
    assert_eq!(lib.take_changes(1000)?, Some(Changes::default()));
    lib.record_play(&crate::history::Play { track_id: a, started_at: 1, listened_ms: 1000, completed: false, ..Default::default() })?;
    assert_eq!(lib.take_changes(1000)?, Some(Changes { history: true, ..Default::default() }));
    // Another source for a song, a rename, an unlike, a playlist gone.
    patched_equals_whole(&lib, || lib.upsert_track(&Track { ids: BTreeMap::from([(Source::Spotify, "s2".into())]), ..song(2) }))?;
    patched_equals_whole(&lib, || lib.edit_playlist(PlaylistEdit::Rename { id: liked, name: "aaa".into() }))?;
    patched_equals_whole(&lib, || lib.edit_playlist(PlaylistEdit::RemoveTrack { id: liked, track_id: a }))?;
    let (c, _) = patched_equals_whole(&lib, || lib.edit_playlist(PlaylistEdit::Delete { id: liked }))?;
    assert_eq!(c.playlists_gone, [liked]);
    // Out of the library, from a playlist too; merged into another.
    let mine = lib.edit_playlist(PlaylistEdit::Create { name: "Mine".into() })?.unwrap();
    lib.edit_playlist(PlaylistEdit::Add { id: mine, track_ids: vec![a, b, new_id] })?;
    let (c, _) = patched_equals_whole(&lib, || lib.remove_track(a))?;
    assert_eq!((c.gone, &c.orders[&mine]), (vec![a], &vec![b, new_id]));
    let (c, _) = patched_equals_whole(&lib, || lib.merge_tracks(b, &[new_id]))?;
    // The playlist held both: the song once.
    assert_eq!((c.gone, &c.orders[&mine]), (vec![new_id], &vec![b]));
    Ok(())
}

#[test]
fn changes_carry_a_whole_channel_when_it_turns_to_talk() -> Result<()> {
    let lib = Library::in_memory()?;
    let video = |n: u32, title: &str| Track { title: title.into(), artist: "Roblox Learn".into(), duration_ms: Some(500_000), ids: BTreeMap::from([(Source::Youtube, format!("v{n}"))]), ..Default::default() };
    let doubt = lib.upsert_track(&video(1, "Big day"))?;
    lib.upsert_track(&video(2, "How To Make A Combat System In Roblox Studio"))?;
    assert_ne!(lib.music_words()?[&doubt], Musicness::NotMusic);
    // A second talk video: the channel is talk, its doubt too, though the doubt's row never changed.
    let (c, talk) = patched_equals_whole(&lib, || lib.upsert_track(&video(3, "How to style your UI on Roblox")))?;
    assert_eq!(c.tracks.iter().find(|t| t.id == doubt).unwrap().track.musicness, Some(Musicness::NotMusic));
    // And back once it leaves.
    patched_equals_whole(&lib, || lib.remove_track(talk))?;
    assert_ne!(lib.music_words()?[&doubt], Musicness::NotMusic);
    Ok(())
}

#[test]
fn too_many_changes_ask_for_a_whole_read() -> Result<()> {
    let lib = Library::in_memory()?;
    for n in 0..5 {
        lib.upsert_track(&song(n))?;
    }
    // Kept until the whole read is done.
    assert_eq!(lib.take_changes(4)?, None);
    assert_eq!(lib.take_changes(4)?, None);
    lib.forget_changes()?;
    assert_eq!(lib.take_changes(4)?, Some(Changes::default()));
    Ok(())
}

#[test]
fn every_foreign_key_leads_an_index() -> Result<()> {
    // Deleting a song checks each table pointing at it: without an index there, one whole scan per deleted row.
    let lib = Library::in_memory()?;
    let col = |sql: &str| -> Result<Vec<String>> { Ok(lib.db.prepare(sql)?.query_map([], |r| r.get(0))?.collect::<rusqlite::Result<_>>()?) };
    for table in col("SELECT name FROM sqlite_schema WHERE type = 'table'")? {
        let mut led: BTreeSet<String> = col(&format!("SELECT ii.name FROM pragma_index_list('{table}') il, pragma_index_info(il.name) ii WHERE ii.seqno = 0"))?.into_iter().collect();
        // INTEGER PRIMARY KEY = the row id itself.
        led.extend(col(&format!("SELECT name FROM pragma_table_info('{table}') WHERE pk = 1 AND upper(type) = 'INTEGER' AND (SELECT count(*) FROM pragma_table_info('{table}') WHERE pk > 0) = 1"))?);
        for from in col(&format!("SELECT \"from\" FROM pragma_foreign_key_list('{table}')"))? {
            assert!(led.contains(&from), "{table}.{from} has no index");
        }
    }
    Ok(())
}

const SONGS: i64 = 50_000;

/// Song `i` of the big library: 2 000 local files, then YouTube videos.
fn scale_song(i: i64) -> Track {
    let ids = if i <= 2_000 { BTreeMap::from([(Source::Local, format!("C:/Music/{i}.flac"))]) } else { BTreeMap::from([(Source::Youtube, format!("yt{i}"))]) };
    Track { title: format!("Song {i}"), artist: format!("Artist {}", i % 4_000), album: Some(format!("Album {}", i % 6_000)), duration_ms: Some(180_000 + (i * 7_919 % 120_000) as u32), ids, ..Default::default() }
}

/// Playlist `p`'s song at `k` (200 playlists of 250, spread over the library).
fn scale_row(p: i64, k: i64) -> i64 {
    (p * 7_919 + k * 104_729) % SONGS + 1
}

/// 50 000 songs, 200 playlists of 250, 50 000 plays: written straight, quicker than imports.
fn big_library(now: i64) -> Result<Library> {
    let lib = Library::in_memory()?;
    let tx = lib.db.unchecked_transaction()?;
    {
        let mut song = tx.prepare("INSERT INTO tracks (id, title, artist, album, duration_ms, match_key, added, added_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?1, ?7)")?;
        let mut link = tx.prepare("INSERT INTO track_ids (source, source_id, track_id) VALUES (?1, ?2, ?3)")?;
        for i in 1..=SONGS {
            let t = scale_song(i);
            song.execute(params![i, t.title, t.artist, t.album, t.duration_ms, match_key(&t.title, &t.artist), now])?;
            for (s, sid) in &t.ids {
                link.execute(params![s.as_str(), sid, i])?;
            }
        }
        let mut list = tx.prepare("INSERT INTO playlists (id, source, source_id, name) VALUES (?1, 'youtube', ?2, ?3)")?;
        let mut row = tx.prepare("INSERT INTO playlist_tracks (playlist_id, position, track_id) VALUES (?1, ?2, ?3)")?;
        for p in 1..=200 {
            list.execute(params![p, format!("PL{p}"), format!("Mix {p}")])?;
            for k in 0..250 {
                row.execute(params![p, k, scale_row(p, k)])?;
            }
        }
        let mut play = tx.prepare("INSERT INTO plays (track_id, started_at, listened_ms, completed) VALUES (?1, ?2, 200000, 1)")?;
        for k in 0..SONGS {
            play.execute(params![k * 31 % SONGS + 1, now - (SONGS - k) * 600])?;
        }
    }
    tx.commit()?;
    lib.forget_changes()?;
    Ok(lib)
}

/// Statements run while traced: their start counts by SQL text, then (SQL, whole-table steps, time).
type Run = (HashMap<String, i32>, Vec<(String, i32, std::time::Duration)>);
thread_local! {
    static RUN: std::cell::RefCell<Run> = Default::default();
}

fn traced(e: rusqlite::trace::TraceEvent<'_>) {
    use rusqlite::{StatementStatus::FullscanStep, trace::TraceEvent};
    RUN.with_borrow_mut(|(start, done)| match e {
        // Trigger subprograms report too ("-- TRIGGER …"): only the statement's own start counts.
        TraceEvent::Stmt(s, text) if !text.starts_with("--") => {
            start.insert(s.sql().into_owned(), s.get_status(FullscanStep));
        }
        // A cached statement's counts add up over its life: this run's share only.
        TraceEvent::Profile(s, took) => {
            let sql = s.sql().into_owned();
            let steps = s.get_status(FullscanStep) - start.remove(&sql).unwrap_or(0);
            done.push((sql, steps, took));
        }
        _ => {}
    });
}

/// Library at scale: what runs for one song never reads a big table whole, and a whole read goes over it once,
/// not once per row. `cargo test -p music-core at_50k -- --nocapture` prints the times.
#[test]
fn per_song_statements_skip_whole_scans_at_50k_songs() -> Result<()> {
    use crate::history::Play;
    use rusqlite::trace::TraceEventCodes;
    let now = 1_800_000_000;
    let mut lib = big_library(now)?;
    let mut took = Vec::new();
    macro_rules! op {
        ($name:literal, $e:expr) => {{
            let at = std::time::Instant::now();
            let r = $e;
            took.push(($name, at.elapsed()));
            r
        }};
    }
    lib.db.trace_v2(TraceEventCodes::SQLITE_TRACE_STMT | TraceEventCodes::SQLITE_TRACE_PROFILE, Some(traced))?;
    // Start: the whole library, playlists, history.
    op!("tracks", lib.tracks()?);
    op!("playlists", lib.playlists()?);
    op!("playlist orders", lib.playlist_orders()?);
    op!("play stats", lib.play_stats()?);
    op!("plays, last 30 days", lib.plays_since(now - 30 * 86_400)?);
    op!("liked", lib.liked_tracks()?);
    op!("prefs", lib.prefs()?);
    op!("music words", lib.music_words()?);
    op!("songs not found", lib.not_found()?);
    op!("local files", lib.local_files()?);
    // One song at a time: import, play, rate, edit.
    op!("find", lib.find(&scale_song(20_000))?);
    op!("upsert, known", lib.upsert_track(&scale_song(20_001))?);
    let fresh = Track { title: "Brand New".into(), artist: "Someone".into(), ids: BTreeMap::from([(Source::Youtube, "ytnew".into())]), ..Default::default() };
    let fresh = op!("upsert, new", lib.upsert_track(&fresh)?);
    op!("record a play", lib.record_play(&Play { track_id: 20_000, started_at: now, listened_ms: 200_000, completed: true, ..Default::default() })?);
    op!("rate", lib.set_rating(20_000, 8)?);
    op!("bookmark", lib.add_bookmark(20_000, 60_000, "", now)?);
    op!("bookmarks", lib.bookmarks(20_000)?);
    op!("one playlist", lib.playlist_tracks(7)?);
    let mine = op!("new playlist", lib.edit_playlist(PlaylistEdit::Create { name: "Mine".into() })?).expect("new id");
    op!("add 500", lib.edit_playlist(PlaylistEdit::Add { id: mine, track_ids: (1..=500).map(|i| i * 97).collect() })?);
    op!("move", lib.edit_playlist(PlaylistEdit::Move { id: mine, from: 0, to: 400 })?);
    op!("remove one", lib.edit_playlist(PlaylistEdit::RemoveMany { id: mine, rows: vec![(10, 12 * 97)] })?);
    op!("remove a song from", lib.edit_playlist(PlaylistEdit::RemoveTrack { id: mine, track_id: 970 })?);
    op!("like", lib.add_likes(&[scale_song(30_000)])?);
    // Songs leaving: removed, merged, local files gone, a playlist synced again.
    op!("remove a song", lib.remove_track(scale_row(7, 0))?);
    op!("merge", lib.merge_tracks(25_000, &[25_001, fresh])?);
    op!("rescan local files", lib.replace_local(&(51..=2_000).map(scale_song).map(LocalSong::from).collect::<Vec<_>>())?);
    let mut eight: Vec<Track> = (1..250).map(|k| scale_song(scale_row(8, k))).collect();
    eight.push(scale_song(40_000));
    op!("sync a playlist", lib.save_playlist(Source::Youtube, "PL8", "Mix 8", &eight)?);
    op!("songs without a source", lib.sourceless()?);
    op!("changes", lib.take_changes(10_000)?);
    op!("delete a playlist", lib.edit_playlist(PlaylistEdit::Delete { id: mine })?);
    lib.db.trace_v2(TraceEventCodes::empty(), None::<fn(rusqlite::trace::TraceEvent<'_>)>)?;

    let done = RUN.with_borrow_mut(|(_, done)| std::mem::take(done));
    for (name, t) in &took {
        eprintln!("{name:>24}: {:>7.1} ms", t.as_secs_f64() * 1e3);
    }
    // A statement with bound values (one song, one playlist) may read a small table whole, never a big one.
    let mut over = BTreeMap::new();
    for (sql, steps, _) in &done {
        if *steps > if sql.contains('?') { 1_000 } else { 2 * SONGS as i32 } {
            let e = over.entry(sql.split_whitespace().collect::<Vec<_>>().join(" ")).or_insert(0);
            *e = (*e).max(*steps);
        }
    }
    assert!(over.is_empty(), "whole scans: {over:#?}");
    Ok(())
}

#[test]
fn the_caches_clear_alone_and_say_what_they_held() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.upsert_track(&spotify())?;
    lib.save_lyrics("lexycat|jinx|197", Some(&"la la ".repeat(2000)), 1)?;
    lib.save_waveform("C:/music/a.mp3", 1, &[7; 3000])?;
    lib.save_sponsor("abc", "[]", 1)?;
    let held = lib.caches_bytes()?;
    assert!(held > 15_000, "{held}");
    assert_eq!(lib.clear_caches()?, held);
    assert_eq!(lib.caches_bytes()?, 0);
    assert!(lib.cached_lyrics("lexycat|jinx|197")?.is_none());
    assert!(lib.cached_sponsor("abc")?.is_none());
    lib.save_lyrics("pick|lexycat|jinx|197", Some("{}"), 1)?;
    lib.clear_caches()?;
    assert!(lib.cached_lyrics("pick|lexycat|jinx|197")?.is_some(), "a pick stays");
    // The rows that stay are not in the size: only what Clear would free.
    lib.save_lyrics("own|lexycat|jinx|197", Some(&"la la ".repeat(2000)), 1)?;
    assert_eq!(lib.caches_bytes()?, 0);
    lib.save_lyrics("lexycat|jinx|197", Some("0123456789"), 1)?;
    assert_eq!(lib.caches_bytes()?, 2 * "lexycat|jinx|197".len() as u64 + 10);
    assert_eq!(lib.clear_caches()?, 2 * "lexycat|jinx|197".len() as u64 + 10);
    assert_eq!(lib.tracks()?.len(), 1, "the library stays");
    Ok(())
}

#[test]
fn a_guessed_tempo_fills_a_gap_and_never_replaces_a_tag() -> Result<()> {
    let lib = Library::in_memory()?;
    let file = |n: u32, bpm: Option<u32>| LocalSong { track: Track { ids: [(Source::Local, format!("C:/Music/{n}.flac"))].into(), ..song(n) }, genre: None, year: None, bpm, key: bpm.map(|_| "Am".to_string()), chapters: 0, lyrics: None };
    lib.replace_local(&[file(1, None), file(2, Some(128))])?;
    let todo = lib.untimed_local()?;
    assert_eq!(todo.len(), 1);
    assert!(todo[0].1.ends_with("1.flac"));
    lib.guess_tempo(todo[0].0, 97)?;
    assert_eq!(lib.untimed_local()?.len(), 1, "its key is still missing");
    lib.guess_key(todo[0].0, "F#m")?;
    assert!(lib.untimed_local()?.is_empty());
    let all = lib.tracks()?;
    assert!(all.iter().any(|t| t.bpm == Some(97)) && all.iter().any(|t| t.bpm == Some(128)));
    // A guess over a tag does nothing.
    let tagged = all.iter().find(|t| t.bpm == Some(128)).unwrap().id;
    lib.guess_tempo(tagged, 60)?;
    lib.guess_key(tagged, "C")?;
    assert!(lib.tracks()?.iter().any(|t| t.bpm == Some(128) && t.key.as_deref() == Some("Am")));
    assert!(lib.tracks()?.iter().any(|t| t.key.as_deref() == Some("F#m")));
    Ok(())
}

#[test]
fn a_shared_setting_moves_the_devices_sync_but_the_session_and_sync_config_never() -> Result<()> {
    let lib = Library::in_memory()?;
    let before = lib.versions.changes();
    lib.set_setting("session", &serde_json::json!({ "positionMs": 61_000 }))?;
    assert_eq!(lib.versions.changes(), before, "saved every few seconds while a song plays");
    lib.set_setting("sync", &serde_json::json!({ "peers": [] }))?;
    assert_eq!(lib.versions.changes(), before, "this device's own sync config, saved after every sync: no round for it");
    lib.save_ui_settings(&serde_json::json!({ "theme": "dark" }), 1_000)?;
    assert!(lib.versions.changes() > before, "a shared setting saved");
    Ok(())
}

#[test]
fn an_imported_playlist_renamed_here_says_its_old_name_and_custom_ones_go_their_own_way() -> Result<()> {
    let lib = Library::in_memory()?;
    lib.save_playlist(Source::Server, "s1:pl-1", "Road", &served("s1", 2))?;
    let id = lib.playlists()?.into_iter().find(|p| p.source == Source::Server).unwrap().id;
    assert_eq!(lib.rename_imported(id, "  Road trip ")?, "Road", "the old name, to put back if the server refuses");
    assert_eq!(lib.playlists()?.into_iter().find(|p| p.id == id).unwrap().name, "Road trip");
    assert!(lib.rename_imported(id, "   ").is_err(), "no empty name");
    let mine = lib.edit_playlist(PlaylistEdit::Create { name: "Mine".into() })?.unwrap();
    assert!(lib.rename_imported(mine, "x").is_err(), "a custom playlist is renamed by edit_playlist");
    Ok(())
}

#[test]
fn a_count_stored_as_artist_is_repaired_by_the_next_upsert() -> Result<()> {
    let lib = Library::in_memory()?;
    let stored = |id: i64| lib.db.query_row("SELECT artist, match_key FROM tracks WHERE id = ?1", [id], |row| Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?)));
    let broken = Track { artist: "56K plays".into(), ..youtube() };
    let id = lib.upsert_track(&broken)?;
    lib.upsert_track(&Track { artist: "1.2M views".into(), ..youtube() })?;
    assert_eq!(stored(id)?.0, "56K plays");
    assert_eq!(lib.upsert_track(&youtube())?, id);
    assert_eq!(stored(id)?, ("Daft Punk".into(), match_key(&youtube().title, "Daft Punk")));
    // No artist at all still beats a count.
    let nameless = Track { artist: "".into(), ids: BTreeMap::from([(Source::Youtube, "countOnly".into())]), title: "Freestyle".into(), ..Default::default() };
    let other = lib.upsert_track(&Track { artist: "56K plays".into(), ..nameless.clone() })?;
    lib.upsert_track(&nameless)?;
    assert_eq!(stored(other)?, ("".into(), match_key("Freestyle", "")));
    // A later read naming one fills it.
    lib.upsert_track(&Track { artist: "A Channel".into(), ..nameless })?;
    assert_eq!(stored(other)?, ("A Channel".into(), match_key("Freestyle", "A Channel")));
    // A real artist stays, whatever comes next.
    lib.upsert_track(&Track { artist: "Someone Else".into(), ..youtube() })?;
    assert_eq!(stored(id)?.0, "Daft Punk");
    Ok(())
}

#[test]
fn spotify_covers_are_never_kept_and_old_ones_leave_once() {
    let lib = Library::in_memory().unwrap();
    let song = |title: &str, source: Source, art: Option<&str>| Track { title: title.into(), artist: "Band".into(), art: art.map(String::from), ids: [(source, title.to_string())].into(), ..Default::default() };
    // Whatever brings one.
    lib.upsert_track(&song("New", Source::Spotify, Some("https://i.scdn.co/image/a"))).unwrap();
    lib.upsert_track(&song("Video", Source::Youtube, None)).unwrap();
    lib.upsert_track(&song("Bare", Source::Spotify, None)).unwrap();
    lib.upsert_track(&song("Other", Source::Apple, Some("https://a.mzstatic.com/x"))).unwrap();
    let arts = || lib.tracks().unwrap().into_iter().map(|t| (t.track.title, t.track.art)).collect::<std::collections::BTreeMap<_, _>>();
    assert_eq!(arts()["New"], None);
    // Kept by an older version.
    lib.db.execute("UPDATE tracks SET art = 'https://image-cdn-ak.spotifycdn.com/image/b' WHERE title IN ('Video', 'Bare')", []).unwrap();
    assert_eq!(lib.drop_spotify_art().unwrap(), vec!["https://image-cdn-ak.spotifycdn.com/image/b"; 2]);
    assert_eq!(arts()["Video"].as_deref(), Some("https://i.ytimg.com/vi/Video/hqdefault.jpg"));
    assert_eq!((arts()["Bare"].clone(), arts()["Other"].as_deref()), (None, Some("https://a.mzstatic.com/x")));
    assert!(lib.drop_spotify_art().unwrap().is_empty());
}

#[test]
fn a_setting_is_read_and_written_as_its_type() -> Result<()> {
    let library = Library::in_memory()?;
    assert_eq!(library.setting_as::<Vec<String>>("folders"), None);
    library.set_setting_as("folders", &vec!["music".to_string()])?;
    assert_eq!(library.setting_as::<Vec<String>>("folders"), Some(vec!["music".to_string()]));
    // Another shape than asked: as unset.
    assert_eq!(library.setting_as::<u32>("folders"), None);
    Ok(())
}

#[test]
fn songs_saved_backwards_are_turned_once_by_the_artists_the_library_names() -> Result<()> {
    let lib = Library::in_memory()?;
    // As a pasted link or the video search saved it: the video's id and frame, no album.
    let video = |id: &str, title: &str, artist: &str| Track { title: title.into(), artist: artist.into(), ids: BTreeMap::from([(Source::Youtube, id.into())]), art: Some(crate::model::youtube_art(id)), ..Default::default() };
    let swapped = lib.upsert_track(&video("v1", "doja cat *slowed*", "like that"))?;
    let unknown = lib.upsert_track(&video("v2", "Someone", "A Song"))?;
    // A title that only starts with an artist's name.
    let love = lib.upsert_track(&video("v3", "Love & Hate", "New Band"))?;
    let long = lib.upsert_track(&Track { duration_ms: Some(10 * 60_000 + 1), ..video("v4", "doja cat *sped up*", "paint the town") })?;
    // The usual order.
    let usual = lib.upsert_track(&video("v5", "Love", "Doja Cat"))?;
    // A song with an album names itself, backwards or not.
    let named = lib.upsert_track(&Track { album: Some("Mix".into()), ..video("v6", "Doja Cat", "Say So") })?;
    for (id, artist) in [("c1", "Doja Cat"), ("c2", "Love")] {
        lib.upsert_track(&Track { art: Some("https://lh3.googleusercontent.com/a".into()), album: Some("Album".into()), ..video(id, id, artist) })?;
    }
    // A video's own reading makes no artist: the backwards row doesn't vouch for itself.
    let artists = lib.artist_keys()?;
    assert!(artists.contains("doja cat") && !artists.contains("like that") && !artists.contains("new band"));
    // Each thing a video alone doesn't give makes the artist count: another service's id, a second video.
    for (id, artist, other) in [("w1", "Second Service", Source::Apple), ("w2", "Second Video", Source::Youtube)] {
        let row = lib.upsert_track(&video(id, id, artist))?;
        assert!(!lib.artist_keys()?.contains(&artist.to_lowercase()), "{artist}");
        lib.db.execute("INSERT INTO track_ids (source, source_id, track_id) VALUES (?1, ?2, ?3)", params![other.as_str(), format!("{id}-more"), row])?;
        assert!(lib.artist_keys()?.contains(&artist.to_lowercase()), "{artist}");
    }
    let names = |id: i64| -> Result<(String, String)> { Ok(lib.track(id)?.map(|row| (row.track.artist, row.track.title)).unwrap()) };
    let pair = |artist: &str, title: &str| (artist.to_string(), title.to_string());
    // A PC that ran the first, narrower rule runs this one too.
    lib.set_setting("backwardsTitles1", &serde_json::json!(true))?;
    assert_eq!(lib.turn_backwards_titles()?, 1);
    assert_eq!(names(swapped)?, pair("doja cat", "like that *slowed*"));
    assert_eq!(names(unknown)?, pair("A Song", "Someone"));
    assert_eq!(names(love)?, pair("New Band", "Love & Hate"));
    assert_eq!(names(long)?, pair("paint the town", "doja cat *sped up*"));
    assert_eq!(names(usual)?, pair("Doja Cat", "Love"));
    assert_eq!(names(named)?, pair("Say So", "Doja Cat"));
    // A tag an older version left in the artist's name leaves it, at the next version of the rule; an album's own
    // credits stay.
    let tagged = lib.upsert_track(&video("v9", "Long Time", "[Alternate intro] Doja Cat"))?;
    let credited = lib.upsert_track(&Track { album: Some("Album".into()), art: None, ..video("v10", "Other Song", "Someone (Live)") })?;
    // A library the third pass ran on: a song turned back by hand since stays so.
    lib.set_details(swapped, "doja cat *slowed*", "like that", None)?;
    lib.set_setting("backwardsTitles3", &serde_json::json!(true))?;
    lib.db.execute("DELETE FROM settings WHERE key = 'backwardsTitles4'", [])?;
    assert_eq!(lib.turn_backwards_titles()?, 1);
    assert_eq!(names(swapped)?, pair("like that", "doja cat *slowed*"));
    assert_eq!(names(tagged)?, pair("Doja Cat", "Long Time (Alternate intro)"));
    assert_eq!(names(credited)?, pair("Someone (Live)", "Other Song"));
    // Once: what comes later is left as it is.
    let later = lib.upsert_track(&video("v7", "Doja Cat", "Streets"))?;
    assert_eq!(lib.turn_backwards_titles()?, 0);
    assert_eq!(names(later)?, pair("Streets", "Doja Cat"));
    // A share code from an older version carries its reading: turned as it arrives.
    let item = |artist: &str, title: &str| crate::share::Item::Youtube { id: "v8".into(), artist: artist.into(), title: title.into(), secs: 150 };
    let mut shared = item("like that", "doja cat *slowed*").ready().unwrap();
    assert!(turn_video_only(&mut shared, &lib.artist_keys()?));
    assert_eq!((shared.artist.as_str(), shared.title.as_str()), ("doja cat", "like that *slowed*"));
    // No artist sent: nothing to swap.
    assert!(!turn_video_only(&mut item("", "Doja Cat").ready().unwrap(), &lib.artist_keys()?));
    Ok(())
}

/// What the merged songs' journal costs a new song and a fold (plan-v2 "Left open"): 20,000 songs, the journal empty,
/// then full. `cargo test -p music-core --release merged_journal_cost -- --ignored --nocapture`.
#[test]
#[ignore]
fn merged_journal_cost() -> Result<()> {
    let song = |title: String, source: Source, id: String| Track { title, artist: "Artist".into(), ids: BTreeMap::from([(source, id)]), ..Default::default() };
    let known = |i: usize| song(format!("Song {i}"), Source::Youtube, format!("v{i:010}"));
    for pairs_kept in [0, 2_000] {
        let lib = Library::in_memory()?;
        lib.tx(|| (0..20_000).try_for_each(|i| lib.upsert_track(&known(i)).map(drop)))?;
        // Old ids no song takes, so that no pair is dropped.
        let pairs: Vec<(i64, i64)> = (0..pairs_kept).map(|i| (1_000_000 + i, 1)).collect();
        lib.set_setting_as("mergedIds", &pairs)?;
        assert_eq!(lib.merged_ids()?.len(), pairs.len());
        let start = std::time::Instant::now();
        lib.tx(|| (0..1_000).try_for_each(|i| lib.upsert_track(&song(format!("New {i}"), Source::Spotify, format!("n{i:010}"))).map(drop)))?;
        let new_songs = start.elapsed();
        // A fold: a song known by the ids of two rows.
        let start = std::time::Instant::now();
        lib.tx(|| {
            (0..500).try_for_each(|i| {
                let mut both = known(i);
                both.ids.insert(Source::Spotify, format!("n{i:010}"));
                lib.upsert_track(&both).map(drop)
            })
        })?;
        let folds = start.elapsed();
        assert_eq!(lib.merged_ids()?.len(), (pairs.len() + 500).min(2_000));
        eprintln!("journal of {pairs_kept}: {:?} a new song, {:?} a fold", new_songs / 1_000, folds / 500);
    }
    Ok(())
}
