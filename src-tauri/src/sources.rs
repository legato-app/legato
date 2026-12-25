//! Sources: each one's status, the sync of all of them, our own likes pushed back, the old Spotify key's retirement.

use super::*;
use music_connectors::ytmusic::{Liked, SIGNED_OUT};
use music_core::sync::ListRead;

#[derive(Serialize, Clone, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SourceStatus {
    configured: bool,
    connected: bool,
}

#[tauri::command]
pub async fn sources_status(state: State<'_, AppState>) -> CmdResult<Vec<(Source, SourceStatus)>> {
    if let Some(known) = state.cache.status.get("") {
        return Ok((*known).clone());
    }
    let youtube = ytm::session(&state.app).is_some();
    let status = vec![(Source::Youtube, SourceStatus { configured: youtube, connected: youtube })];
    Ok((*state.cache.status.put("", status)).clone())
}

/// What the removed app-key path left in the open profile's keychain (the owner, 2026-12-01): `credentials` (the app
/// keys; an older version's Google ones too) and `spotify` (that sign-in's tokens). Clears both. True when there was a
/// Spotify key or sign-in, for the interface to say so once.
fn retire_spotify_key(store: &dyn SecretStore) -> anyhow::Result<bool> {
    let signed_in = store.get("spotify").is_some();
    let keys = store.get("credentials");
    let had_key = keys.as_ref().is_some_and(|kept| kept["spotifyClientId"].is_string());
    if signed_in {
        store.set("spotify", None)?;
    }
    if keys.is_some() {
        store.set("credentials", None)?;
    }
    Ok(signed_in || had_key)
}

#[tauri::command]
pub async fn spotify_key_retire(state: State<'_, AppState>) -> CmdResult<bool> {
    let retired = retire_spotify_key(state.store.as_ref()).map_err(err)?;
    if retired {
        state.cache.status.clear();
        diag::info("spotify", "the app key and its sign-in left the keychain", "");
    }
    Ok(retired)
}

/// Asked after the sign-out of Spotify's page: its imported playlists and the songs only it brought leave, after a copy of the
/// library (no copy, nothing removed).
#[tauri::command]
pub async fn remove_spotify_imports(app: tauri::AppHandle, state: State<'_, AppState>) -> CmdResult<()> {
    let copying = app.clone();
    tauri::async_runtime::spawn_blocking(move || crate::backup::back_up_before(&copying, music_core::library::SPOTIFY_REMOVAL_COPY)).await.map_err(err)?.map_err(err)?;
    let removed = state.lib().remove_spotify_imports().map_err(err)?;
    diag::info("library", "Spotify's imports removed", &format!("{} lists, {} songs", removed.playlists, removed.songs));
    Ok(())
}

/// What `read` says, or nothing as soon as `stopped`: it is dropped where it waits for an answer, a list being saved whole or not at all.
async fn unless_stopped(read: impl Future<Output = SyncReport>, stopped: fn() -> bool) -> SyncReport {
    let mut read = std::pin::pin!(read);
    loop {
        tokio::select! {
            report = &mut read => return report,
            () = tokio::time::sleep(links::WAITING) => if stopped() { return SyncReport::default() },
        }
    }
}

/// The accounts' playlists, each told to `on_list` once saved, until `stopped`.
async fn read_accounts(state: &AppState, changed_only: bool, on_list: &(dyn Fn(ListRead) + Sync), stopped: fn() -> bool) -> SyncReport {
    // Songs YouTube Music refused earlier, before its playlists are read again.
    if let Err(e) = library_edits::resend_to_youtube(state).await {
        diag::warn("push", "Songs waiting for YouTube Music weren't sent", &format!("{e:#}"));
    }
    let report = unless_stopped(sync_once(state, changed_only, on_list), stopped).await;
    // Stale Google session: refreshed, then the whole sync once more.
    if report.errors.iter().any(|e| e.contains(SIGNED_OUT)) && ytm::refresh(&state.app).await { unless_stopped(sync_once(state, changed_only, on_list), stopped).await } else { report }
}

/// A list brought in, as every import tells its own (`spotify-import`). `songs`: those brought in so far.
fn tell_list(app: &tauri::AppHandle, read: &ListRead, songs: usize) {
    let total = read.tracks.len();
    let song = read.tracks.iter().find(|track| track.art.is_some()).or(read.tracks.first()).map(SpotifySong::from);
    let _ = app.emit_to("main", "spotify-import", SpotifyProgress { name: read.name.into(), list: read.list, lists: read.lists, matching: true, done: total, total, all_done: 0, all_total: 0, playable: songs, searched: 0, to_search: 0, wait_secs: 0, song });
}

/// `auto`: the automatic sync, which leaves alone the lists that didn't change.
#[tauri::command]
pub async fn sync_all(state: State<'_, AppState>, auto: bool) -> CmdResult<SyncReport> {
    // Settings › Accounts counts the lists; another import running has its own count.
    let on_list = |read: ListRead| {
        if !links::importing() {
            tell_list(&state.app, &read, 0);
        }
    };
    let mut report = read_accounts(&state, auto, &on_list, || false).await;
    // Your music servers, when not read for a while.
    let (lists, errors) = servers::sync_due(&state).await;
    report.playlists += lists;
    report.errors.extend(errors);
    send_own_likes(&state, &mut report).await;
    log_sync_errors(&report);
    Ok(report)
}

/// `push_own_likes`, its failure into the report. Google just refused, and it was said: the likes wait for the next sync.
async fn send_own_likes(state: &AppState, report: &mut SyncReport) {
    if !report.refused
        && let Err(e) = push_own_likes(state, report).await
    {
        let said = format!("Liked Music: {e:#}");
        report.refused = music_connectors::refused(&said);
        report.errors.push(said);
    }
}

/// The first sign-in's import of the account's playlists, told list by list like every import (`spotify-import` events).
/// The same reads as a sync. `import_link_stop` ends it with "canceled": the lists saved stay.
#[tauri::command]
pub async fn ytm_import(state: State<'_, AppState>) -> CmdResult<SpotifyLibraryImport> {
    let _running = links::begin()?;
    let saved = Mutex::new(Saved::default());
    let on_list = |read: ListRead| {
        let mut saved = saved.lock().unwrap();
        saved.add(&read);
        tell_list(&state.app, &read, saved.songs.len());
    };
    let mut report = read_accounts(&state, false, &on_list, links::stopped).await;
    if links::stopped() {
        return Err("canceled".into());
    }
    send_own_likes(&state, &mut report).await;
    log_sync_errors(&report);
    first_import(saved.into_inner().unwrap(), report)
}

/// What an import brought in, each once: a list read again after a refreshed session, a song in several lists.
#[derive(Default)]
struct Saved {
    /// Their rows, in the order they came.
    lists: Vec<i64>,
    /// Their videos.
    songs: HashSet<String>,
}

impl Saved {
    fn add(&mut self, read: &ListRead) {
        if !self.lists.contains(&read.id) {
            self.lists.push(read.id);
        }
        self.songs.extend(read.tracks.iter().filter_map(|track| track.ids.get(&Source::Youtube).cloned()));
    }
}

/// What the import screen ends on, the lists missing or cut short named. Nothing came in: why.
fn first_import(saved: Saved, report: SyncReport) -> CmdResult<SpotifyLibraryImport> {
    if saved.lists.is_empty() && !report.missed.is_empty() {
        return Err(report.errors.into_iter().next().unwrap_or_default());
    }
    let songs = saved.songs.len();
    Ok(SpotifyLibraryImport { playlist_id: saved.lists.first().copied(), lists: saved.lists.len(), songs, playable: songs, failed: [report.missed, report.partial].concat(), unsearched: 0, why_unsearched: None })
}

/// A sync's failures in the diagnostics log: the part that failed in the message, the text (it names playlists and
/// songs) as the detail. Five at most, the rest counted.
pub fn log_sync_errors(report: &SyncReport) {
    for e in report.errors.iter().take(5) {
        diag::warn("sync", &format!("{} failed", music_core::diag::failing_part(e)), e);
    }
    if report.errors.len() > 5 {
        diag::warn("sync", &format!("{} more errors", report.errors.len() - 5), "");
    }
}

async fn sync_once(state: &AppState, changed_only: bool, on_list: &(dyn Fn(ListRead) + Sync)) -> SyncReport {
    // Accounts set to send only (or off) bring nothing in.
    let youtube: Vec<_> = state.ytm_all().into_iter().filter(|y| state.direction(&ytm_key(y)).pulls()).collect();
    let all: Vec<&dyn Connector> = youtube.iter().map(|c| c as &dyn Connector).collect();
    sync(&state.lib, &all, changed_only, on_list).await
}

/// Likes made here while YouTube Music was out of reach wait in your own list of them (`Library::own_likes`): liked on the account,
/// then moved into its Liked Music. Nothing dropped on either side (user's choice 2026-10-28). One YouTube Music refuses
/// stays in your list and is tried at a few more syncs (`pending_push`), without holding back the others.
async fn push_own_likes(state: &AppState, report: &mut SyncReport) -> anyhow::Result<()> {
    // Account set not to take changes: likes stay in your own list.
    if !state.direction("youtube:0").pushes() {
        return Ok(());
    }
    let Some((own, liked, waiting)) = waiting_likes(&state.lib())? else { return Ok(()) };
    if waiting.is_empty() {
        return Ok(());
    }
    let videos: Vec<String> = waiting.iter().map(|(_, v)| v.clone()).collect();
    let videos = &videos;
    let answer = with_ytm(state, |accounts| async move { accounts.into_iter().find(|y| y.account_key() == "0").context("Sign in to YouTube Music first (Settings › Accounts)")?.like(videos).await }).await?;
    let lib = state.lib();
    let taken_back = taken_back(&lib, own, liked, &waiting, &answer)?;
    report.likes_given_up = settle_likes(&lib, own, liked, &waiting, &answer)?;
    drop(lib);
    if !taken_back.is_empty() {
        let app = state.app.clone();
        // After what was asked before, before a like given again from now on.
        push::later(async move {
            let taken_back = &taken_back;
            let sent = with_ytm(&app.state::<AppState>(), |accounts| async move { accounts.into_iter().find(|y| y.account_key() == "0").context("Sign in to YouTube Music first (Settings › Accounts)")?.unlike(taken_back).await }).await;
            if let Err(e) = sent {
                push::failed(&app, push::Failed::new(push::Kind::Unlike, "Liked Music".into(), taken_back.len(), err(e)));
            }
        });
    }
    answer.stopped.map_or(Ok(()), Err)
}

/// The list that holds your likes, the account's, and the likes to send from the first to the second (song, video).
type WaitingLikes = (i64, i64, Vec<(i64, String)>);

/// None: one of the two lists isn't there.
fn waiting_likes(lib: &Library) -> anyhow::Result<Option<WaitingLikes>> {
    let playlists = lib.playlists()?;
    let own = playlists.iter().find(|p| p.likes);
    let liked = playlists.iter().find(|p| p.source == Source::Youtube && !p.custom && p.source_id == "LM");
    let (Some(own), Some(liked)) = (own, liked) else { return Ok(None) };
    let there: HashSet<i64> = lib.playlist_tracks(liked.id)?.into_iter().map(|t| t.id).collect();
    // Already liked there: only out of your list. No YouTube version: stays.
    let (already, new): (Vec<_>, Vec<_>) = lib.playlist_tracks(own.id)?.into_iter().filter_map(|t| Some((t.id, t.track.ids.get(&Source::Youtube)?.clone()))).partition(|(id, _)| there.contains(id));
    for (id, _) in already {
        lib.edit_playlist(PlaylistEdit::RemoveTrack { id: own.id, track_id: id })?;
    }
    Ok(Some((own.id, liked.id, still_tried(lib, own.id, new)?)))
}

/// The likes of your list `own` still worth sending: YouTube Music hasn't refused them at too many syncs.
fn still_tried(lib: &Library, own: i64, mut likes: Vec<(i64, String)>) -> anyhow::Result<Vec<(i64, String)>> {
    lib.add_pending_push(own, &likes.iter().map(|(id, _)| *id).collect::<Vec<_>>())?;
    let tried: HashSet<i64> = lib.pending_pushes()?.into_iter().filter(|(list, _)| *list == own).map(|(_, id)| id).collect();
    likes.retain(|(id, _)| tried.contains(id));
    Ok(likes)
}

/// Hundreds of likes take minutes: those the user took back meanwhile (in neither list any more) that the account now has.
fn taken_back(lib: &Library, own: i64, liked: i64, sent: &[(i64, String)], answer: &Liked) -> anyhow::Result<Vec<String>> {
    let held: Vec<LibraryTrack> = [lib.playlist_tracks(own)?, lib.playlist_tracks(liked)?].concat();
    let mut gone = Vec::new();
    for (id, video) in sent.iter().filter(|(_, video)| answer.taken.contains(video)) {
        let still_liked = held.iter().any(|song| song.id == *id || song.track.ids.get(&Source::Youtube) == Some(video));
        // No row: merged into another one, or out of the library, which leaves the account as it is.
        if !still_liked && lib.track(*id)?.is_some() {
            gone.push(video.clone());
        }
    }
    Ok(gone)
}

/// Likes taken: out of your list `own`, into the account's `liked`. Refused: still in yours, one more try counted. Not
/// sent: as they were. One no longer in `own`: left alone. Returns how many had their last try.
fn settle_likes(lib: &Library, own: i64, liked: i64, sent: &[(i64, String)], answer: &Liked) -> anyhow::Result<usize> {
    let still_here: HashSet<i64> = lib.playlist_tracks(own)?.into_iter().map(|song| song.id).collect();
    let sent: Vec<&(i64, String)> = sent.iter().filter(|(id, _)| still_here.contains(id)).collect();
    let taken: Vec<i64> = sent.iter().filter(|(_, video)| answer.taken.contains(video)).map(|(id, _)| *id).collect();
    lib.append_to_imported(liked, &taken)?;
    for id in taken {
        lib.edit_playlist(PlaylistEdit::RemoveTrack { id: own, track_id: id })?;
    }
    for (video, said) in &answer.refused {
        diag::warn("push", "YouTube Music refused a like", said);
        for (id, _) in sent.iter().filter(|(_, sent)| sent == video) {
            push::keep_for_later(lib, own, &[*id], said);
        }
    }
    let tried = lib.pending_pushes()?;
    Ok(sent.iter().filter(|(id, video)| answer.refused.iter().any(|(refused, _)| refused == video) && !tried.contains(&(own, *id))).count())
}

#[cfg(test)]
mod tests {
    use super::*;
    use music_core::model::MemoryStore;
    use serde_json::{Value, json};
    use std::collections::BTreeMap;

    /// A keychain that reads and refuses every write.
    struct ReadOnly;
    impl SecretStore for ReadOnly {
        fn get(&self, _: &str) -> Option<Value> {
            Some(json!({ "spotifyClientId": "abc" }))
        }
        fn set(&self, _: &str, _: Option<Value>) -> anyhow::Result<()> {
            anyhow::bail!("refused")
        }
    }

    #[test]
    fn a_first_import_names_what_it_left_out_and_is_an_error_when_nothing_came_in() {
        let report = |missed: &[&str]| SyncReport { errors: vec!["youtube: Google is refusing".into()], missed: missed.iter().map(|name| name.to_string()).collect(), ..Default::default() };
        let song = |video: &str| Track { ids: BTreeMap::from([(Source::Youtube, video.to_string())]), ..Default::default() };
        let mut saved = Saved::default();
        // Liked too, and the first list read again after a refreshed session: each song and list once.
        for (id, tracks) in [(4, [song("a"), song("b")]), (5, [song("b"), song("c")]), (4, [song("a"), song("b")])] {
            saved.add(&ListRead { id, list: 1, lists: 2, name: "", tracks: &tracks });
        }
        let part = first_import(saved, SyncReport { partial: vec!["Long one".into()], ..report(&["Road trip"]) }).unwrap();
        assert_eq!((part.playlist_id, part.lists, part.songs, part.playable), (Some(4), 2, 3, 3));
        assert_eq!(part.failed, ["Road trip", "Long one"]);
        assert_eq!(first_import(Saved::default(), report(&["Road trip"])).err().as_deref(), Some("youtube: Google is refusing"));
        // Nothing on the account, or a like refused after it: no error of the import's.
        assert_eq!(first_import(Saved::default(), report(&[])).unwrap().lists, 0);
    }

    #[tokio::test]
    async fn cancel_ends_an_import_that_waits_for_an_answer() {
        let never = unless_stopped(std::future::pending(), || true);
        assert_eq!(tokio::time::timeout(std::time::Duration::from_secs(20), never).await.expect("ended"), SyncReport::default());
        let read = async { SyncReport { playlists: 2, ..Default::default() } };
        assert_eq!(unless_stopped(read, || false).await.playlists, 2);
    }

    #[test]
    fn a_refused_like_stays_yours_and_stops_being_sent_after_a_few_syncs() {
        let lib = Library::in_memory().unwrap();
        let song = |video: &str| lib.upsert_track(&Track { title: video.into(), artist: "Artist".into(), ids: BTreeMap::from([(Source::Youtube, video.into())]), ..Default::default() }).unwrap();
        let (a, gone, c) = (song("a"), song("gone"), song("c"));
        let liked = lib.save_playlist(Source::Youtube, "LM", "Liked Music", &[]).unwrap();
        let own = lib.keep_in_own_likes(&[a, gone, c]).unwrap();
        let likes = || lib.playlist_tracks(own).unwrap().into_iter().map(|t| (t.id, t.track.ids[&Source::Youtube].clone())).collect::<Vec<_>>();
        let ids = |list: i64| lib.playlist_tracks(list).unwrap().into_iter().map(|t| t.id).collect::<HashSet<_>>();

        let refused = vec![("gone".to_string(), "YouTube Music like/like → 400 Bad Request {}".to_string())];
        // c wasn't reached: it waits, no try counted.
        let first = Liked { taken: vec!["a".into()], refused: refused.clone(), stopped: None };
        assert_eq!(settle_likes(&lib, own, liked, &still_tried(&lib, own, likes()).unwrap(), &first).unwrap(), 0);
        assert_eq!((ids(own), ids(liked)), (HashSet::from([gone, c]), HashSet::from([a])));

        let again = Liked { refused, ..Liked::default() };
        let mut given_up = Vec::new();
        while still_tried(&lib, own, likes()).unwrap().iter().any(|(id, _)| *id == gone) {
            given_up.push(settle_likes(&lib, own, liked, &still_tried(&lib, own, likes()).unwrap(), &again).unwrap());
            assert!(given_up.len() < 20, "sent for ever");
        }
        // Said at the last try, once.
        given_up.push(settle_likes(&lib, own, liked, &still_tried(&lib, own, likes()).unwrap(), &again).unwrap());
        assert_eq!(given_up.iter().sum::<usize>(), 1);
        assert_eq!(given_up[given_up.len() - 2], 1);
        assert_eq!(still_tried(&lib, own, likes()).unwrap(), [(c, "c".to_string())]);
        assert_eq!(ids(own), HashSet::from([gone, c]), "the like itself is kept here");
        // Taken back, then liked again: tried again.
        lib.edit_playlist(PlaylistEdit::RemoveTrack { id: own, track_id: gone }).unwrap();
        lib.keep_in_own_likes(&[gone]).unwrap();
        assert!(still_tried(&lib, own, likes()).unwrap().iter().any(|(id, _)| *id == gone));

        // The same when it is taken back among the rows picked on screen.
        while still_tried(&lib, own, likes()).unwrap().iter().any(|(id, _)| *id == gone) {
            lib.count_push_try(own, gone).unwrap();
        }
        let row = likes().iter().position(|(id, _)| *id == gone).unwrap();
        lib.edit_playlist(PlaylistEdit::RemoveMany { id: own, rows: vec![(row, gone)] }).unwrap();
        lib.keep_in_own_likes(&[gone]).unwrap();
        assert!(still_tried(&lib, own, likes()).unwrap().iter().any(|(id, _)| *id == gone));
    }

    #[test]
    fn only_the_list_of_likes_is_sent_as_likes_whatever_another_is_called() {
        let lib = Library::in_memory().unwrap();
        let song = |video: &str| lib.upsert_track(&Track { title: video.into(), artist: "Artist".into(), ids: BTreeMap::from([(Source::Youtube, video.into())]), ..Default::default() }).unwrap();
        let liked = lib.save_playlist(Source::Youtube, "LM", "Liked Music", &[]).unwrap();
        let to_send = || waiting_likes(&lib).unwrap().map(|(_, _, waiting)| waiting.into_iter().map(|(_, video)| video).collect::<Vec<_>>());
        // A shared list, a file, a playlist's link; then "New playlist", a plugin.
        let imported = lib.playlist_with("Liked Music", [Ok(song("theirs"))].into_iter()).unwrap();
        let made = lib.edit_playlist(PlaylistEdit::Create { name: "Liked Music".into() }).unwrap().unwrap();
        lib.edit_playlist(PlaylistEdit::Add { id: made, track_ids: vec![song("picked")] }).unwrap();
        assert_eq!(to_send(), None);

        let own = lib.edit_playlist(PlaylistEdit::Like { track_ids: vec![song("mine")] }).unwrap().unwrap();
        assert_eq!(to_send(), Some(vec!["mine".to_string()]));
        // Once.
        let (_, _, waiting) = waiting_likes(&lib).unwrap().unwrap();
        settle_likes(&lib, own, liked, &waiting, &Liked { taken: vec!["mine".into()], ..Liked::default() }).unwrap();
        assert_eq!(to_send(), Some(Vec::new()));
        for (list, video) in [(imported, "theirs"), (made, "picked")] {
            assert_eq!(lib.playlist_tracks(list).unwrap()[0].track.title, video, "kept as it came");
        }
    }

    #[test]
    fn a_like_taken_back_while_it_is_sent_stays_taken_back() {
        let lib = Library::in_memory().unwrap();
        let song = |video: &str| lib.upsert_track(&Track { title: video.into(), artist: "Artist".into(), ids: BTreeMap::from([(Source::Youtube, video.into())]), ..Default::default() }).unwrap();
        let songs = ["kept", "taken-back", "given-again", "removed"].map(|video| (song(video), video.to_string()));
        let [kept, taken_back_id, given_again, removed] = songs.each_ref().map(|(id, _)| *id);
        let liked = lib.save_playlist(Source::Youtube, "LM", "Liked Music", &[]).unwrap();
        let own = lib.keep_in_own_likes(&[kept, taken_back_id, given_again, removed]).unwrap();
        // While the four are on their way: the heart tapped off twice, once tapped on again, and a song removed.
        for id in [taken_back_id, given_again] {
            lib.edit_playlist(PlaylistEdit::RemoveTrack { id: own, track_id: id }).unwrap();
        }
        lib.append_to_imported(liked, &[given_again]).unwrap();
        lib.remove_track(removed).unwrap();
        let answer = Liked { taken: songs.iter().map(|(_, video)| video.clone()).collect(), ..Liked::default() };
        assert_eq!(taken_back(&lib, own, liked, &songs, &answer).unwrap(), ["taken-back"]);
        settle_likes(&lib, own, liked, &songs, &answer).unwrap();
        assert!(lib.playlist_tracks(own).unwrap().is_empty());
        assert_eq!(lib.playlist_tracks(liked).unwrap().into_iter().map(|song| song.id).collect::<HashSet<_>>(), HashSet::from([kept, given_again]));
    }

    #[test]
    fn the_old_spotify_key_leaves_the_keychain_once() {
        let memory = MemoryStore::default();
        let store: &dyn SecretStore = &memory;
        assert!(!retire_spotify_key(store).unwrap(), "nothing kept");
        for (key, value) in [("credentials", json!({ "spotifyClientId": "abc" })), ("spotify", json!({ "access_token": "t" })), ("audd", json!("kept"))] {
            store.set(key, Some(value)).unwrap();
        }
        assert!(retire_spotify_key(store).unwrap());
        assert_eq!((store.get("credentials"), store.get("spotify"), store.get("audd")), (None, None, Some(json!("kept"))));
        assert!(!retire_spotify_key(store).unwrap(), "said once");
        // A key typed and never signed in with counts; an older version's Google keys alone are cleared without a word.
        store.set("credentials", Some(json!({ "spotifyClientId": "abc" }))).unwrap();
        assert!(retire_spotify_key(store).unwrap());
        store.set("credentials", Some(json!({ "youtubeClientId": "x" }))).unwrap();
        assert!(!retire_spotify_key(store).unwrap());
        assert_eq!(store.get("credentials"), None);
        assert!(retire_spotify_key(&ReadOnly).is_err());
    }
}
