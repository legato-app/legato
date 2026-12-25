//! Pasted Deezer and Apple Music playlist / album links: the connectors read a name, a cover and the songs (metadata
//! only), then each song gets its YouTube version like a Spotify import, and the ones found go in a new playlist. A
//! YouTube playlist's link too: its songs have theirs, nothing is searched.
//! A song's link from SoundCloud, Deezer, Apple Music or another service (`song_page`): one song, named the same way
//! (`song_link`). A Spotify song's too, shown and not added (`spotify_song`).

use crate::spotify_web::{SpotifyLibraryImport, SpotifyProgress, SpotifySong};
use crate::versions::{Answer, REFUSED};
use crate::ytm_browse::LISTS_QUIET;
use crate::{AppState, CmdResult, err, hosts, library_rows, with_ytm, youtube_version};
use music_connectors::{deezer, itunes, linklist::LinkList, song_page, soundcloud, spotify_embed, youtube, ytmusic::quietly};
use music_core::library::Library;
use music_core::matching::{merge_tracks, same_track};
use music_core::model::{Source, Track};
use music_core::searchpace::{Line, Pace};
use serde::Serialize;
use std::collections::VecDeque;
use std::ops::Deref;
use std::sync::{LazyLock, Mutex};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{Emitter, Manager, State};
use tokio::sync::{mpsc, oneshot};

#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct LinkImport {
    /// None: no song was found on YouTube, no playlist made.
    playlist_id: Option<i64>,
    name: String,
    /// Songs read from the link.
    songs: usize,
    /// Of those, the ones found on YouTube (they play in full).
    found: usize,
    /// Songs the service says the list has: more than `songs` when its page showed only the first ones.
    total: usize,
    /// The first songs not found ("Artist – Title"), to show.
    missing: Vec<String>,
    /// Of those not found, the ones left unsearched.
    unsearched: usize,
    /// `Found`'s.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    why_unsearched: Option<String>,
}

/// Is it a Deezer link? Else an Apple Music one. Pasted text only picks the service; the hosts are ours.
async fn read(url: &str) -> anyhow::Result<LinkList> {
    let h = hosts::get();
    // By host, not by a good path: a Deezer link with a typo says "Not a Deezer link", not an Apple Music error.
    if deezer::is_deezer(url) {
        deezer::Deezer::with_urls(h.deezer, h.deezer_link).fetch(url).await
    } else {
        itunes::link_list(h.apple_page, h.itunes_lookup, url).await
    }
}

/// A pasted YouTube playlist link: read with your session if there is one (your private lists), refreshed once when it
/// has gone stale, as a visitor otherwise or if it doesn't come back. Quiet after a refusal, like every list.
async fn read_youtube(state: &AppState, id: &str) -> anyhow::Result<LinkList> {
    let read = async {
        let asked = with_ytm(state, |accounts| async move { accounts.into_iter().next().unwrap_or_else(crate::public_ytm).playlist(id).await });
        match asked.await {
            Err(e) if crate::signed_out(&e) => crate::public_ytm().playlist(id).await,
            read => read,
        }
    };
    quietly(&LISTS_QUIET, read).await
}

/// A pasted Spotify song link: named by its public embed page, then one search at YouTube's pace. Nothing is added.
#[tauri::command]
pub async fn spotify_song(app: tauri::AppHandle, link: String) -> CmdResult<Track> {
    // Trust boundary: pasted text, bounded. Only the track's id is taken from it; the host asked is ours.
    if link.len() > 2048 {
        return Err("Link too long".into());
    }
    let id = spotify_embed::track_ids(&link, 1).pop().ok_or("No Spotify song links in that text")?;
    let named = spotify_embed::track(spotify_embed::EMBED, &id).await.map_err(err)?;
    let answer = search_now(&app, &named).await?;
    // The answer may be the running import's copy of the song: the link's names stay.
    let song = merge_tracks(&named, &answer);
    if !has_version(&song) {
        return Err("This song wasn't found on YouTube: nothing to play it from".into());
    }
    Ok(song)
}

/// A song's link from another service, named by that service (SoundCloud's oEmbed, Deezer's API, the iTunes lookup,
/// or the song's page), then its YouTube version. None: not one (a YouTube link, for `add_link`).
pub async fn song_link(state: &AppState, url: &str) -> CmdResult<Option<Track>> {
    let h = hosts::get();
    let readings = if soundcloud::is_soundcloud(url) {
        vec![soundcloud::song(h.soundcloud_oembed, h.soundcloud_link, url).await.map_err(err)?]
    } else if deezer::is_deezer(url) {
        vec![deezer::Deezer::with_urls(h.deezer, h.deezer_link).song(url).await.map_err(err)?]
    } else if itunes::apple_target(url).is_some() {
        vec![itunes::link_song(h.itunes_lookup, url).await.map_err(err)?]
    } else if song_page::service(url).is_some() {
        song_page::songs(url).await.map_err(err)?
    } else {
        return Ok(None);
    };
    // A page's line read the other way round is searched only when the first reading finds nothing: two searches at most.
    for named in readings.iter().take(2) {
        // Refused by Google: said like any refusal, never routed around.
        let answer = youtube_version(state, named).await?;
        if has_version(&answer.song) {
            return Ok(Some(answer.song));
        }
    }
    Err("This song wasn't found on YouTube: nothing to play it from".into())
}

/// One import at a time (the stop flag is shared).
static BUSY: AtomicBool = AtomicBool::new(false);
static STOP: AtomicBool = AtomicBool::new(false);

/// An import is searching: nothing else asks YouTube Music meanwhile (Discord's artist pictures).
pub fn importing() -> bool {
    BUSY.load(Ordering::Acquire)
}

/// Frees `BUSY` on every way out of the import, errors included.
pub struct Running;

impl Drop for Running {
    fn drop(&mut self) {
        BUSY.store(false, Ordering::Release);
    }
}

/// How the running import searches, all its lists together: what Google or the network said holds for the next one.
static PACE: LazyLock<Mutex<Pace>> = LazyLock::new(Mutex::default);

/// Now, on the clock the tests can run ahead.
pub fn clock() -> Instant {
    tokio::time::Instant::now().into_std()
}

/// The one import at a time starts; `import_link_stop` is what ends it.
pub fn begin() -> Result<Running, String> {
    if BUSY.swap(true, Ordering::AcqRel) {
        return Err("an import is already running".into());
    }
    STOP.store(false, Ordering::Relaxed);
    *PACE.lock().unwrap() = Pace::default();
    Ok(Running)
}

pub fn stopped() -> bool {
    STOP.load(Ordering::Relaxed)
}

/// Checks for Cancel while YouTube makes the import wait.
pub const WAITING: Duration = Duration::from_millis(250);

/// Ends once the running import is canceled: a request on its way may take far longer.
pub async fn until_stopped() {
    while !stopped() {
        tokio::time::sleep(WAITING).await;
    }
}

/// A match an import made that its length doesn't back (`matching::doubtful`): the song with the video picked, and the
/// choice (that video first, then other YouTube results). Event `import-doubt`.
#[derive(Clone, Serialize, ts_rs::TS)]
#[ts(export)]
pub struct ImportDoubt {
    pub song: Track,
    pub candidates: Vec<Track>,
}

/// One step of a search.
pub struct Searched<'a> {
    pub done: usize,
    /// Of those, the ones with a YouTube version.
    pub found: usize,
    pub song: Option<&'a Track>,
    /// YouTube refused: seconds before the searches go on. 0: they're running.
    pub wait_secs: u32,
}

/// The songs, and how many of them were left unsearched (none found: not the same as none to find): by YouTube's refusals, or
/// by what `why_unsearched` says (the network, YouTube in trouble).
pub struct Found {
    pub tracks: Vec<Track>,
    pub unsearched: usize,
    pub why_unsearched: Option<String>,
    /// Places in `tracks` of the songs searched in vain.
    pub not_found: Vec<usize>,
}

pub fn has_version(t: &Track) -> bool {
    t.ids.contains_key(&Source::Youtube)
}

/// What a search said of a song already in the library: its version, or none for now.
pub fn note_search(state: &AppState, song: &Track) {
    let lib = state.lib();
    let _ = if has_version(song) { lib.add_version(song) } else { lib.mark_not_found(song) };
}

/// The songs of a finished search that YouTube doesn't have, whatever else was left unsearched. Lock per song, as below.
pub fn note_not_found<Lib: Deref<Target = Library>>(lib: impl Fn() -> Lib, found: &Found) {
    for &song in &found.not_found {
        let _ = lib().mark_not_found(&found.tracks[song]);
    }
}

/// Fills in the versions the library knows. Lock per song: the interface reads the library meanwhile.
pub fn fill_known(state: &AppState, tracks: &mut [Track]) {
    for t in tracks.iter_mut().filter(|t| !t.ids.contains_key(&Source::Youtube)) {
        if let Ok(Some(video)) = state.lib().known_youtube(t) {
            t.ids.insert(Source::Youtube, video);
        }
    }
}

/// Each song with its YouTube version when one exists, in order. What the library knows isn't searched: a list imported
/// again, or sharing songs with another, takes seconds. One search at a time, spaced (`Pace`): a song refused goes back in
/// line, one whose search failed is left unsearched. Songs not found lately are left alone. `progress`: after each song
/// answered. None: stopped.
pub async fn find_on_youtube(app: &tauri::AppHandle, tracks: &[Track], progress: impl Fn(Searched)) -> Result<Option<Found>, String> {
    let state = app.state::<AppState>();
    let mut out = tracks.to_vec();
    fill_known(&state, &mut out);
    let todo = (0..out.len()).filter(|&i| !has_version(&out[i]) && !state.lib().not_found_lately(&out[i]).unwrap_or(false)).collect();
    search(app, out, todo, progress).await
}

/// Where the answer to a song the player wants goes: the song as searched, an error when nothing was learned (`youtube_version`).
type Reply = oneshot::Sender<Result<Track, String>>;

/// The running search's door for the songs the player wants now (`find_now`). None: no import is searching.
static WANTED: Mutex<Option<mpsc::UnboundedSender<(Track, Reply)>>> = Mutex::new(None);

/// Shuts that door on every way out of a search.
struct Door;

impl Drop for Door {
    fn drop(&mut self) {
        *WANTED.lock().unwrap() = None;
    }
}

/// A list of an import there at once (Against Liner 13): saved with the versions the library knows, then its unknown
/// songs searched, each answer written to the library as it comes. None: stopped (the list stays).
pub async fn save_then_find(app: &tauri::AppHandle, read: &[Track], save: impl FnOnce(&[Track]) -> anyhow::Result<i64>, progress: impl Fn(Searched)) -> Result<Option<(i64, Found)>, String> {
    let state = app.state::<AppState>();
    let mut known = read.to_vec();
    fill_known(&state, &mut known);
    let id = save(&known).map_err(err)?;
    let step = |step: Searched| {
        if let Some(song) = step.song {
            note_search(&state, song);
        }
        progress(step);
    };
    Ok(find_on_youtube(app, &known, step).await?.map(|found| (id, found)))
}

/// `out[todo]` searched, whatever was said of them before. A song the player wants meanwhile goes first (Against Liner
/// 13): the same pace, so no quicker, and no second search of it later.
async fn search(app: &tauri::AppHandle, out: Vec<Track>, todo: Vec<usize>, progress: impl Fn(Searched)) -> Result<Option<Found>, String> {
    let doubt = |doubt: ImportDoubt| {
        let _ = app.emit("import-doubt", doubt);
    };
    let look = |song: Track| {
        let app = app.clone();
        async move { youtube_version(&app.state::<AppState>(), &song).await }
    };
    search_with(&PACE, out, todo, progress, doubt, look).await
}

async fn search_with<Look: Future<Output = CmdResult<Answer>> + Send + 'static>(pace: &Mutex<Pace>, mut out: Vec<Track>, todo: Vec<usize>, progress: impl Fn(Searched), doubt: impl Fn(ImportDoubt), look: impl Fn(Track) -> Look) -> Result<Option<Found>, String> {
    let mut done = out.len() - todo.len();
    let mut found = out.iter().filter(|t| has_version(t)).count();
    progress(Searched { done, found, song: out.iter().rfind(|t| has_version(t)), wait_secs: 0 });
    let mut line = Line::new(&out, todo);
    let refusals = pace.lock().unwrap().refusals;
    let wait_secs = || pace.lock().unwrap().wait_left(clock()).as_secs_f32().ceil() as u32;
    let mut running = tokio::task::JoinSet::new();
    let (door, mut wanted) = mpsc::unbounded_channel();
    *WANTED.lock().unwrap() = Some(door);
    let _door = Door;
    // The player's asks: songs of this line by place, others (one search each, before the line) in order.
    let mut owed: Vec<(usize, Reply)> = Vec::new();
    let mut asked: VecDeque<(Track, Reply)> = VecDeque::new();
    let mut asking: Option<Reply> = None;
    let mut searching = None;
    // Songs whose search failed, and what the first one said.
    let (mut failed, mut why_unsearched) = (Vec::new(), None);
    loop {
        if stopped() {
            return Ok(None);
        }
        let now = clock();
        if pace.lock().unwrap().gave_up(now) {
            break;
        }
        while let Ok((song, reply)) = wanted.try_recv() {
            let said = match out.iter().position(|t| same_track(t, &song)) {
                Some(i) if line.is_settled(i) => Ok(out[i].clone()),
                // Never around a refusal: not now.
                _ if !pace.lock().unwrap().wait_left(now).is_zero() => Err(REFUSED.to_string()),
                Some(i) if searching == Some(i) || line.first(i) => {
                    owed.push((i, reply));
                    continue;
                }
                _ => {
                    asked.push_back((song, reply));
                    continue;
                }
            };
            let _ = reply.send(said);
        }
        if running.is_empty() && pace.lock().unwrap().ready(now) {
            let next = match asked.pop_front() {
                Some((song, reply)) => Some((None, song, Some(reply))),
                None => line.pop().map(|i| (Some(i), out[i].clone(), None)),
            };
            if let Some((i, song, reply)) = next {
                pace.lock().unwrap().started(now);
                (searching, asking) = (i, reply);
                let look = look(song);
                running.spawn(async move { (i, look.await) });
            }
        }
        let Some(ended) = running.join_next().await else {
            if line.left() == 0 && asked.is_empty() {
                break;
            }
            tokio::time::sleep(WAITING).await;
            continue;
        };
        searching = None;
        let (i, answer) = ended.map_err(err)?;
        note_answer(&mut pace.lock().unwrap(), &answer);
        let answer = match answer {
            Ok(answer) => answer,
            Err(e) if e != REFUSED => {
                for reply in asking.take().into_iter().chain(owed.extract_if(.., |(j, _)| Some(*j) == i).map(|(_, reply)| reply)) {
                    let _ = reply.send(Err(e.clone()));
                }
                failed.extend(i);
                why_unsearched.get_or_insert(e);
                continue;
            }
            Err(_) => {
                if let Some(i) = i {
                    line.again(i);
                }
                // The player waits for none of them: the import goes on after the wait.
                for reply in asking.take().into_iter().chain(owed.drain(..).map(|(_, r)| r)).chain(asked.drain(..).map(|(_, r)| r)) {
                    let _ = reply.send(Err(REFUSED.to_string()));
                }
                progress(Searched { done, found, song: None, wait_secs: wait_secs() });
                continue;
            }
        };
        // A doubtful match: the import screen offers it to check (Against Liner 9), the song as the import has it.
        if i.is_some() && !answer.doubt.is_empty() {
            doubt(ImportDoubt { song: answer.song.clone(), candidates: answer.doubt });
        }
        if let Some(reply) = asking.take() {
            let _ = reply.send(Ok(answer.song.clone()));
        }
        let own = i.filter(|&i| line.settle(i)).map(|i| (i, answer.song));
        let others = line.also_found(&out, &answer.seen);
        for (at, song) in own.into_iter().chain(others) {
            out[at] = song;
            done += 1;
            found += usize::from(has_version(&out[at]));
            for (_, reply) in owed.extract_if(.., |(j, _)| *j == at) {
                let _ = reply.send(Ok(out[at].clone()));
            }
            progress(Searched { done, found, song: Some(&out[at]), wait_secs: wait_secs() });
        }
    }
    let refused = pace.lock().unwrap().refusals - refusals;
    if refused > 0 {
        crate::diag::warn("import", "YouTube refused searches", &format!("{refused} refused, {done} answered"));
    }
    // Gave up: so does the player.
    for reply in owed.into_iter().map(|(_, r)| r).chain(asked.into_iter().map(|(_, r)| r)) {
        let _ = reply.send(Err(why_unsearched.clone().unwrap_or_else(|| REFUSED.to_string())));
    }
    // Another song's answer may have brought back one of the failed.
    failed.retain(|&i| !line.is_settled(i));
    let not_found = (0..out.len()).filter(|&i| line.is_settled(i) && !has_version(&out[i])).collect();
    Ok((!stopped()).then_some(Found { unsearched: line.left() + running.len() + failed.len(), why_unsearched, not_found, tracks: out }))
}

/// A song of the library with no way to play yet, wanted now by the player (Against Liner 13): its YouTube version looked
/// up first, at the imports' pace. The running import searches it next; else one search of its own (the rooms' pace).
/// Never around a refusal. True: found, the library has it; false: not found, marked so. An error: not known, nothing marked.
#[tauri::command]
pub async fn find_now(app: tauri::AppHandle, state: State<'_, AppState>, track_id: i64) -> CmdResult<bool> {
    let Some(mut song) = state.lib().track(track_id).map_err(err)?.map(|t| t.track) else { return Ok(false) };
    if has_version(&song) {
        return Ok(true);
    }
    if state.lib().not_found_lately(&song).unwrap_or(false) {
        return Ok(false);
    }
    let answer = search_now(&app, &song).await?;
    // On this song's own row: the import's copy may carry other ids.
    if let Some(video) = answer.ids.get(&Source::Youtube) {
        song.ids.insert(Source::Youtube, video.clone());
    }
    note_search(&state, &song);
    Ok(has_version(&song))
}

/// What a search says of Google's mood: an answer, a refusal, or (it failed) nothing.
pub fn note_answer<T>(pace: &mut Pace, answer: &CmdResult<T>) {
    match answer {
        Ok(_) => pace.answered(clock()),
        Err(e) if e == REFUSED => pace.refused(clock()),
        Err(_) => pace.failed(clock()),
    }
}

/// One song wanted now: the running import searches it next, else a search of its own. An error: `youtube_version`'s.
async fn search_now(app: &tauri::AppHandle, song: &Track) -> Result<Track, String> {
    let (tx, rx) = oneshot::channel();
    let sent = WANTED.lock().unwrap().as_ref().is_some_and(|door| door.send((song.clone(), tx)).is_ok());
    match if sent { rx.await.ok() } else { None } {
        Some(answer) => answer,
        // No import searching, or it ended meanwhile (done, or canceled).
        None => alone(app, song).await,
    }
}

/// One search outside an import, paced with the rooms' (one at a time, spaced). `REFUSED`: YouTube's wait under way too.
async fn alone(app: &tauri::AppHandle, song: &Track) -> Result<Track, String> {
    let rooms = app.state::<crate::rooms::Rooms>();
    let mut pace = rooms.pace.lock().await;
    while !pace.ready(Instant::now()) {
        if !pace.wait_left(Instant::now()).is_zero() {
            return Err(REFUSED.into());
        }
        tokio::time::sleep(WAITING).await;
    }
    pace.started(Instant::now());
    let answer = youtube_version(&app.state::<AppState>(), song).await;
    note_answer(&mut pace, &answer);
    answer.map(|a| a.song)
}

/// The songs not found, to look at.
#[tauri::command]
pub async fn not_found(state: State<'_, AppState>) -> CmdResult<Vec<i64>> {
    state.lib().not_found().map_err(err)
}

/// The songs not found, looked up again now: the import's screen, its pace. `import_link_stop` ends it with "canceled".
#[tauri::command]
pub async fn not_found_search(app: tauri::AppHandle, state: State<'_, AppState>) -> CmdResult<SpotifyLibraryImport> {
    let _running = begin()?;
    let tracks: Vec<Track> = {
        let lib = state.lib();
        library_rows(&lib, &lib.not_found().map_err(err)?)?.into_iter().map(|t| t.track).collect()
    };
    let to_search = tracks.len();
    let step = |step: Searched| {
        if let Some(song) = step.song {
            note_search(&state, song);
        }
        let progress = SpotifyProgress { name: String::new(), list: 1, lists: 1, matching: true, done: step.done, total: to_search, all_done: step.done, all_total: to_search, playable: step.found, searched: step.done, to_search, wait_secs: step.wait_secs, song: step.song.map(SpotifySong::from) };
        let _ = app.emit_to("main", "spotify-import", progress);
    };
    let Some(found) = search(&app, tracks, (0..to_search).collect(), step).await? else { return Err("canceled".into()) };
    Ok(SpotifyLibraryImport { playlist_id: None, lists: 0, songs: to_search, playable: found.tracks.iter().filter(|t| has_version(t)).count(), failed: Vec::new(), unsearched: found.unsearched, why_unsearched: found.why_unsearched })
}

/// Deezer or Apple Music playlist / album link, or a YouTube playlist's → a playlist of yours, no account. Same flow as a Spotify link.
/// Progress: "import-progress" events `[searched, total]` after each batch of searches. `import_link_stop` ends it with
/// "canceled", nothing made.
#[tauri::command]
pub async fn import_link(app: tauri::AppHandle, state: State<'_, AppState>, url: String) -> CmdResult<LinkImport> {
    // Trust boundary: clipboard / typed text.
    if url.len() > 2048 {
        return Err("Link too long".into());
    }
    let _running = begin()?;
    let list = match youtube::playlist_id(&url) {
        Some(id) => read_youtube(&state, &id).await,
        None => read(url.trim()).await,
    };
    let list = list.map_err(err)?;
    let total = list.tracks.len();
    let progress = |step: Searched| {
        let _ = app.emit_to("main", "import-progress", [step.done, total]);
    };
    let Found { tracks, unsearched, why_unsearched, .. } = find_on_youtube(&app, &list.tracks, progress).await?.ok_or("canceled")?;
    let (found, missing): (Vec<_>, Vec<_>) = tracks.into_iter().partition(|t| t.ids.contains_key(&Source::Youtube));
    let missing: Vec<String> = missing.iter().map(|t| format!("{} – {}", t.artist, t.title)).collect();
    let name: String = list.name.trim().chars().take(100).collect();
    let report = |playlist_id, found| LinkImport { playlist_id, name: name.clone(), songs: list.tracks.len(), found, total: list.total, missing: missing.iter().take(20).cloned().collect(), unsearched, why_unsearched: why_unsearched.clone() };
    if found.is_empty() {
        return Ok(report(None, 0));
    }
    let lib = state.lib();
    let id = lib.playlist_with(&name, found.iter().map(|t| lib.add_by_hand(t))).map_err(err)?;
    Ok(report(Some(id), found.len()))
}

/// The Cancel on the "Importing…" toast.
#[tauri::command]
pub fn import_link_stop() {
    STOP.store(true, Ordering::Relaxed);
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Arc;
    use std::sync::atomic::AtomicUsize;

    /// A list searched with `said` for the nth lookup's answer: what is found, how many were asked, in how long.
    async fn searched(pace: &Mutex<Pace>, songs: usize, said: impl Fn(usize) -> Result<(), &'static str>) -> (Found, usize, Duration) {
        let list: Vec<Track> = (0..songs).map(|n| Track { title: format!("Song {n}"), artist: "Glass Harbour".into(), ..Default::default() }).collect();
        let (asked, start) = (Arc::new(AtomicUsize::new(0)), clock());
        let look = |song: Track| {
            let said = said(asked.fetch_add(1, Ordering::Relaxed));
            async move { said.map(|()| Answer { song, seen: Vec::new(), doubt: Vec::new() }).map_err(String::from) }
        };
        let found = search_with(pace, list, (0..songs).collect(), |_| {}, |_| {}, look).await.unwrap().unwrap();
        (found, asked.load(Ordering::Relaxed), clock() - start)
    }

    #[test]
    fn songs_searched_in_vain_are_remembered_even_when_others_were_left_unsearched() {
        let lib = Library::in_memory().unwrap();
        let tracks: Vec<Track> = ["Low Tide", "Pier", "Harbour Lights"].map(|title| Track { title: title.into(), artist: "Glass Harbour".into(), ..Default::default() }).into();
        for track in &tracks {
            lib.add_by_hand(track).unwrap();
        }
        note_not_found(|| &lib, &Found { tracks: tracks.clone(), unsearched: 1, why_unsearched: Some("timed out".into()), not_found: vec![0, 2] });
        assert_eq!([0, 1, 2].map(|n| lib.not_found_lately(&tracks[n]).unwrap()), [true, false, true]);
    }

    /// One test: the running search's door (`WANTED`) is one for the app.
    #[tokio::test(start_paused = true)]
    async fn an_import_that_gets_no_answer_asks_little_and_forgets_nothing_it_learned() {
        const DOWN: &str = "error sending request for url (https://music.youtube.com/): dns error";
        // Nothing answers: a minute, then its next lists aren't asked for.
        let pace = Mutex::default();
        let (found, asked, took) = searched(&pace, 5_000, |_| Err(DOWN)).await;
        assert_eq!((found.unsearched, found.why_unsearched.as_deref(), found.not_found.len()), (5_000, Some(DOWN), 0));
        assert!(asked <= 21 && took <= Duration::from_secs(62), "{asked} in {took:?}");
        let (found, asked, _) = searched(&pace, 200, |_| Err(DOWN)).await;
        assert_eq!((found.unsearched, asked), (200, 0));

        // Google refuses: two searches into a block, 15 minutes, none for the next list.
        let pace = Mutex::default();
        let (found, asked, took) = searched(&pace, 5_000, |_| Err(REFUSED)).await;
        assert_eq!((found.unsearched, found.why_unsearched, asked), (5_000, None, 2));
        assert!(took >= Duration::from_secs(15 * 60));
        assert_eq!(searched(&pace, 200, |_| Err(REFUSED)).await.1, 0);

        // Failures among refusals never hurry the next search.
        let pace = Mutex::default();
        let (_, asked, took) = searched(&pace, 5_000, |n| Err(if n % 2 == 0 { REFUSED } else { DOWN })).await;
        assert!(asked <= 4 && took >= Duration::from_secs(15 * 60), "{asked} in {took:?}");

        // One hiccup in a long list: that song alone is left, the others are known not to be there.
        let pace = Mutex::default();
        let (found, asked, took) = searched(&pace, 5_000, |n| if n == 40 { Err(DOWN) } else { Ok(()) }).await;
        assert_eq!((found.unsearched, found.not_found.len(), asked), (1, 4_999, 5_000));
        assert!(took >= Duration::from_secs(3 * 4_999));
    }
}
