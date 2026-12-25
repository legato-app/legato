//! A YouTube Music playlist changed from here (its name, description, privacy), and a new one made on the account.

use super::ytm_browse::{ACCOUNT_CHANGES, LISTS_QUIET, ask_quietly, change_account, same_account};
use super::*;
use std::collections::BTreeMap;
use ytmusic::{Created, PlaylistChange, PlaylistDetails, YouTubeMusic, details_of_owner, quietly};

/// The account each playlist was seen to belong to when its details were read (YouTube id → its key, and
/// `ACCOUNT_CHANGES` then: "0" is someone else after a new sign-in): the only one a change is ever sent with.
static OWNERS: Mutex<BTreeMap<String, (String, u64)>> = Mutex::new(BTreeMap::new());

/// The account took the change and the library didn't: said, as the next sync brings it.
const NOT_HERE: &str = "Done on YouTube Music, not here";

/// Songs a YouTube playlist holds.
const MOST: usize = 5000;

/// The YouTube id of an imported playlist. Liked Music has no details to change.
fn youtube_id(state: &AppState, id: i64) -> CmdResult<String> {
    let playlists = state.lib().playlists().map_err(err)?;
    let found = playlists.into_iter().find(|p| p.id == id && p.source == Source::Youtube && !p.custom && !p.source_id.starts_with("LM"));
    found.map(|p| p.source_id).ok_or_else(|| "Not a YouTube Music playlist".into())
}

/// The account a playlist was seen to belong to, unless the accounts changed since.
fn owner_of(playlist: &str) -> Option<(String, u64)> {
    let owner = OWNERS.lock().unwrap().get(playlist).cloned();
    owner.filter(|(_, session)| same_account(*session).is_ok())
}

/// Sent by the account that owns the list (`owner`: its key, and `ACCOUNT_CHANGES` when it was seen to), or not at all.
async fn change_as_read(accounts: Vec<YouTubeMusic>, (key, session): &(String, u64), playlist: &str, change: &PlaylistChange) -> anyhow::Result<()> {
    let account = accounts.into_iter().find(|account| account.account_key() == *key).context("That Google account isn't synced any more")?;
    same_account(*session)?;
    account.change_playlist(playlist, change).await
}

/// `id`: the playlist's row in the library.
#[tauri::command]
pub async fn ytm_playlist_details(state: State<'_, AppState>, id: i64) -> CmdResult<PlaylistDetails> {
    let playlist = youtube_id(&state, id)?;
    let (list, session) = (playlist.as_str(), ACCOUNT_CHANGES.load(Ordering::Relaxed));
    let known = owner_of(list).map(|(key, _)| key);
    let known = known.as_deref();
    let (details, owner) = ask_quietly(with_ytm(&state, |accounts| async move { details_of_owner(&accounts, list, known).await })).await?;
    let mut owners = OWNERS.lock().unwrap();
    match owner {
        Some(key) => owners.insert(playlist, (key, session)),
        None => owners.remove(&playlist),
    };
    Ok(details)
}

#[tauri::command]
pub async fn ytm_playlist_save(state: State<'_, AppState>, id: i64, change: PlaylistChange) -> CmdResult<()> {
    if !change.valid() {
        return Err("Invalid playlist details".into());
    }
    let playlist = youtube_id(&state, id)?;
    let owner = owner_of(&playlist).ok_or("The YouTube Music account changed: open the page again")?;
    if !state.direction(&format!("youtube:{}", owner.0)).pushes() {
        return Err(NOT_SENT.into());
    }
    quietly(&LISTS_QUIET, with_ytm(&state, |accounts| change_as_read(accounts, &owner, &playlist, &change))).await.map_err(err)?;
    state.cache.ytm_pages.clear();
    state.cache.ytm_library.clear();
    if let Some(name) = &change.name {
        state.lib().rename_imported(id, name).map_err(|e| format!("{NOT_HERE}: {}", err(e)))?;
    }
    Ok(())
}

/// A private playlist on the first picked account with these library songs, then its row here: refused there, nothing is
/// made here. Songs past the first hundred that YouTube doesn't take stay here and are sent again at later syncs, as
/// songs added to any of its playlists.
#[tauri::command]
pub async fn ytm_playlist_create(state: State<'_, AppState>, name: String, track_ids: Vec<i64>) -> CmdResult<Created> {
    let name = name.trim();
    if !(PlaylistChange { name: Some(name.into()), ..Default::default() }).valid() {
        return Err("Invalid playlist details".into());
    }
    let (songs, left_out) = {
        let tracks: HashMap<i64, Track> = state.lib().tracks().map_err(err)?.into_iter().map(|t| (t.id, t.track)).collect();
        with_videos(&track_ids, &tracks)
    };
    if songs.len() > MOST {
        return Err("A YouTube Music playlist holds 5000 songs at most".into());
    }
    let videos: Vec<String> = songs.iter().map(|(_, video, _)| video.clone()).collect();
    let asked = videos.as_slice();
    let (list, taken) = change_account(&state, |account| async move { account.new_playlist(name, asked).await }).await?;
    state.cache.ytm_library.clear();
    let tracks: Vec<Track> = songs.iter().map(|(_, _, track)| track.clone()).collect();
    let id = state.lib().save_playlist_read(Source::Youtube, &list, name, &tracks, true).map_err(|e| format!("{NOT_HERE}: {}", err(e)))?;
    if let Some(reason) = taken.refused {
        let there: HashSet<String> = taken.added.into_iter().chain(taken.already).collect();
        let lost: Vec<i64> = songs.iter().filter(|(_, video, _)| !there.contains(video)).map(|(id, _, _)| *id).collect();
        push::keep_for_later(&state.lib(), id, &lost, &reason);
        push::failed(&state.app, push::Failed::new(push::Kind::Add, name.into(), lost.len(), reason));
    }
    Ok(Created { id, left_out })
}

/// The songs YouTube has, each video once, in the order given (id, video, song); and how many it hasn't.
fn with_videos(track_ids: &[i64], tracks: &HashMap<i64, Track>) -> (Vec<(i64, String, Track)>, usize) {
    let (mut seen, mut left_out) = (HashSet::new(), 0);
    let mut songs = Vec::new();
    for (id, track) in track_ids.iter().filter_map(|id| Some((*id, tracks.get(id)?))) {
        match track.ids.get(&Source::Youtube) {
            Some(video) if seen.insert(video.clone()) => songs.push((id, video.clone(), track.clone())),
            Some(_) => {}
            None => left_out += 1,
        }
    }
    (songs, left_out)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_change_never_goes_out_with_another_account_than_the_owner_seen() {
        let mut server = mockito::Server::new();
        let asked = server.mock("POST", "/browse/edit_playlist").match_query(mockito::Matcher::Any).with_body("{}").expect(0).create();
        let account = || vec![YouTubeMusic::with_api(&server.url(), "SAPISID=abc").unwrap()];
        let change = PlaylistChange { name: Some("Night drive".into()), ..Default::default() };
        let refused = |key: String, session| tauri::async_runtime::block_on(change_as_read(account(), &(key, session), "PL1", &change)).unwrap_err().to_string();
        // Signed in again since: "0" is someone else.
        assert!(refused(account()[0].account_key(), u64::MAX).contains("account changed"));
        assert!(refused("another".into(), ACCOUNT_CHANGES.load(Ordering::Relaxed)).contains("isn't synced"));
        asked.assert();
    }

    #[test]
    fn songs_without_a_video_are_counted_and_each_video_goes_once() {
        let song = |title: &str, video: Option<&str>| {
            let mut track = Track { title: title.into(), ..Default::default() };
            track.ids.extend(video.map(|video| (Source::Youtube, video.to_string())));
            track
        };
        let tracks = HashMap::from([(1, song("Paper", Some("v1"))), (2, song("File only", None)), (3, song("Low", Some("v3"))), (4, song("Paper again", Some("v1")))]);
        let (songs, left_out) = with_videos(&[3, 2, 1, 4, 99], &tracks);
        assert_eq!((songs.iter().map(|(id, video, _)| (*id, video.as_str())).collect::<Vec<_>>(), left_out), (vec![(3, "v3"), (1, "v1")], 1));
    }
}
