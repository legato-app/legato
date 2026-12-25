//! YouTube Music's pages in the app: home, an album, a list, an artist.

use super::*;
use std::collections::BTreeMap;
use std::sync::Weak;
use std::sync::atomic::{AtomicU64, Ordering};

/// YouTube Music's home shelves (its recommendations for the first picked account) and its mood chips; `mood` = a
/// chip's params, the home filtered to it. Empty when signed out.
#[tauri::command]
pub async fn ytm_home(state: State<'_, AppState>, mood: Option<String>) -> CmdResult<Home> {
    // Trust boundary: params go into a YouTube request.
    let key = mood.unwrap_or_default();
    if !key.is_empty() && !valid_mood(&key) {
        return Err("Invalid mood".into());
    }
    if let Some(hit) = state.cache.home.get(&key) {
        return Ok((*hit).clone());
    }
    if state.ytm().is_none() {
        return Ok(Home { shelves: Vec::new(), moods: Vec::new() });
    }
    // The account of this one's turn: it may change while another asks for the same page.
    let home = async { state.ytm().context(SIGN_IN)?.home((!key.is_empty()).then_some(key.as_str())).await };
    kept(&state.cache.home, &key, |_| false, ask_quietly(home)).await
}

/// One slot of an album page: catalog song, and your copy when you have it.
#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AlbumSlot {
    disc: u8,
    number: u16,
    track: Track,
    library_id: Option<i64>,
}

#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct AlbumInfo {
    year: Option<u16>,
    slots: Vec<AlbumSlot>,
}

/// Album page details from the Apple catalog: year, every song in order, which ones you have (`track_ids` = your songs
/// of this album). None = not found in the store, or with `kept_only` not asked lately: no request then.
#[tauri::command]
pub async fn album_info(state: State<'_, AppState>, artist: String, album: String, track_ids: Vec<i64>, country: String, kept_only: bool) -> CmdResult<Option<AlbumInfo>> {
    use music_connectors::itunes;
    // Trust boundary: names go into an Apple search.
    if artist.trim().is_empty() || album.trim().is_empty() || artist.len() > 300 || album.len() > 300 {
        return Err("Invalid album".into());
    }
    let country = store(&country);
    let key = format!("{artist}\0{album}\0{country}");
    let found = match state.cache.albums.get(&key) {
        Some(hit) => hit,
        None if kept_only => return Ok(None),
        None => state.cache.albums.put(&key, itunes::album(hosts::get().itunes, hosts::get().itunes_lookup, &artist, &album, &country).await.map_err(err)?),
    };
    let Some(a) = found.as_ref() else { return Ok(None) };
    let mine = library_rows(&state.lib(), &track_ids)?;
    let catalog: Vec<Track> = a.songs.iter().map(|s| s.track.clone()).collect();
    let copies: Vec<Track> = mine.iter().map(|t| t.track.clone()).collect();
    let slots = music_core::matching::album_slots(&catalog, &copies);
    Ok(Some(AlbumInfo {
        year: a.year,
        slots: a.songs.iter().zip(slots).map(|(s, j)| AlbumSlot { disc: s.disc, number: s.number, track: s.track.clone(), library_id: j.map(|j| mine[j].id) }).collect(),
    }))
}

/// Google refused a YouTube Music list lately: every list, radio and artist page asked from here waits (`searchpace::Quiet`),
/// Mixes' radios and a mix's related artists included.
pub(crate) static LISTS_QUIET: std::sync::Mutex<music_core::searchpace::Quiet> = std::sync::Mutex::new(music_core::searchpace::Quiet::new());

/// Moves when the YouTube Music account changes (`Caches::forget_account`).
pub(crate) static ACCOUNT_CHANGES: AtomicU64 = AtomicU64::new(0);

/// One read on YouTube Music, behind the refusal rule every read and change shares. An answer that lands after the
/// account changed was the last one's: an error, so no cache keeps it.
pub(crate) async fn ask_quietly<T>(ask: impl Future<Output = anyhow::Result<T>>) -> CmdResult<T> {
    let account = ACCOUNT_CHANGES.load(Ordering::Relaxed);
    let answer = music_connectors::ytmusic::quietly(&LISTS_QUIET, ask).await.map_err(err)?;
    if ACCOUNT_CHANGES.load(Ordering::Relaxed) != account {
        return Err("The YouTube Music account changed: try again".into());
    }
    Ok(answer)
}

type Turn = tokio::sync::Mutex<()>;

/// The turn of what `page` asks: held by whoever asks for it now.
fn turn(page: String) -> Arc<Turn> {
    static TURNS: Mutex<BTreeMap<String, Weak<Turn>>> = Mutex::new(BTreeMap::new());
    let mut turns = TURNS.lock().unwrap();
    turns.retain(|_, turn| turn.strong_count() > 0);
    if let Some(turn) = turns.get(&page).and_then(Weak::upgrade) {
        return turn;
    }
    let turn = Arc::default();
    turns.insert(page, Arc::downgrade(&turn));
    turn
}

/// The answer kept, else `ask`'s: one request however many want it at once (Home then Explore, two windows). `empty`:
/// nothing in it, or a shape nobody knows: asked again next time.
pub(crate) async fn kept<T: Clone>(answers: &Ttl<T>, key: &str, empty: fn(&T) -> bool, ask: impl Future<Output = CmdResult<T>>) -> CmdResult<T> {
    // Its cache's address: the same key in another cache is another page.
    let turn = turn(format!("{answers:p}/{key}"));
    let _mine = turn.lock().await;
    if let Some(hit) = answers.get(key) {
        return Ok((*hit).clone());
    }
    let answer = ask.await?;
    Ok((*answers.put_unless(empty(&answer), key, answer)).clone())
}

/// Asked just before a change goes out, a session refreshed in between included. `session`: `ACCOUNT_CHANGES` when the
/// account was looked at.
pub(crate) fn same_account(session: u64) -> anyhow::Result<()> {
    anyhow::ensure!(ACCOUNT_CHANGES.load(Ordering::Relaxed) == session, "The YouTube Music account changed: try again");
    Ok(())
}

const SIGN_IN: &str = "Sign in to YouTube Music first (Settings › Accounts)";

/// `ask_quietly` with the first picked account, its session refreshed once when it went stale. Signed out: an error.
pub(crate) async fn ask_account<T, F, Fut>(state: &AppState, ask: F) -> CmdResult<T>
where
    F: Fn(YouTubeMusic) -> Fut,
    Fut: Future<Output = anyhow::Result<T>>,
{
    ask_quietly(as_first(state, ask)).await
}

async fn as_first<T, F, Fut>(state: &AppState, ask: F) -> anyhow::Result<T>
where
    F: Fn(YouTubeMusic) -> Fut,
    Fut: Future<Output = anyhow::Result<T>>,
{
    let first = |accounts: Vec<YouTubeMusic>| {
        let asked = accounts.into_iter().next().map(&ask);
        async move { asked.context(SIGN_IN)?.await }
    };
    with_ytm(state, first).await
}

/// The same for a change the user makes (done is done, whatever the account is by then): refused when that account's direction (Settings › Accounts › Sync) sends nothing.
pub(crate) async fn change_account<T, F, Fut>(state: &AppState, change: F) -> CmdResult<T>
where
    F: Fn(YouTubeMusic) -> Fut,
    Fut: Future<Output = anyhow::Result<T>>,
{
    let session = ACCOUNT_CHANGES.load(Ordering::Relaxed);
    let account = state.ytm().ok_or(SIGN_IN)?;
    if !state.direction(&ytm_key(&account)).pushes() {
        return Err(NOT_SENT.into());
    }
    let change = |account| {
        let sent = same_account(session).map(|()| change(account));
        async move { sent?.await }
    };
    music_connectors::ytmusic::quietly(&LISTS_QUIET, as_first(state, change)).await.map_err(err)
}

/// Songs of a home card's playlist, album or radio: played without importing it.
#[tauri::command]
pub async fn ytm_list(state: State<'_, AppState>, list: ListRef) -> CmdResult<Vec<Track>> {
    // Trust boundary: ids go into YouTube requests.
    if !list.valid() {
        return Err("Invalid list".into());
    }
    // Signed out: public lists (an artist's albums and playlists) still open.
    kept(&state.cache.lists, &list.key(), |_| false, ask_quietly(async { state.ytm_or_public().list_tracks(&list).await })).await
}

/// Library setting holding the channels found for artists that are no catalogue artist (`music_core::channels`).
const CHANNELS: &str = "ytChannels";

/// The artist's page: the channel kept for the name, else the catalogue's by name checked against `titles`, else, with `video` (one of
/// its songs, on YouTube), the channel that song's byline links (an uploader such as a small producer's channel), kept for next time.
/// Public pages, asked without the account. Same pacing as before: the callers' (`artist_picture`'s turn, its 6-hour miss, a refusal ends it).
pub(crate) async fn artist_page_for(state: &AppState, name: &str, titles: &[String], video: Option<String>) -> anyhow::Result<Option<Artist>> {
    let channels = |lib: &Library| lib.setting_as::<BTreeMap<String, String>>(CHANNELS).unwrap_or_default();
    let id = channels(&state.lib()).remove(&music_core::channels::key(name));
    let (page, found) = public_ytm().artist_or_channel(name, titles, id.as_deref(), video.as_deref()).await?;
    if let Some(found) = found {
        // Read again: another artist's may have been kept while this one was asked.
        let lib = state.lib();
        let mut kept = channels(&lib);
        if music_core::channels::remember(&mut kept, name, &found)
            && let Ok(v) = serde_json::to_value(&kept)
        {
            let _ = lib.set_setting(CHANNELS, &v);
        }
    }
    Ok(page)
}

/// An artist's YouTube Music page (top songs, albums, singles, playlists); None: no artist of that name there. Public
/// page: asked without the account, signed in or not.
#[tauri::command]
pub async fn ytm_artist(state: State<'_, AppState>, name: String, titles: Option<Vec<String>>, video: Option<String>) -> CmdResult<Option<Artist>> {
    // Trust boundary: free text goes into a YouTube search.
    let name = name.trim().to_string();
    if name.is_empty() || name.chars().count() > 200 {
        return Err("Invalid artist".into());
    }
    let key = name.to_lowercase();
    let titles = crate::song_titles(titles);
    let page = async { music_connectors::ytmusic::quietly(&LISTS_QUIET, artist_page_for(&state, &name, &titles, video)).await.map_err(err) };
    kept(&state.cache.artists, &key, |_| false, page).await
}

/// An artist's page by its channel (`UC…`, from another page's "Fans might also like"): one `browse`, no search by name.
/// Public page, asked without the account; quiet after a refusal like the lists.
#[tauri::command]
pub async fn ytm_channel(state: State<'_, AppState>, id: String) -> CmdResult<Option<Artist>> {
    // Trust boundary: the id goes into a YouTube request.
    if !music_connectors::ytmusic::valid_channel(&id) {
        return Err("Invalid channel".into());
    }
    let key = format!("channel:{id}");
    let page = async { music_connectors::ytmusic::quietly(&LISTS_QUIET, public_ytm().channel(&id)).await.map_err(err) };
    kept(&state.cache.artists, &key, |_| false, page).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_wanted_twice_at_once_is_asked_once() {
        let answers = Ttl::new(Duration::from_secs(60), 4);
        let asked = AtomicU32::new(0);
        let read = |key: &'static str, answer: Vec<u8>| {
            kept(&answers, key, |found: &Vec<u8>| found.is_empty(), async {
                asked.fetch_add(1, Ordering::Relaxed);
                tokio::task::yield_now().await;
                Ok(answer)
            })
        };
        tauri::async_runtime::block_on(async {
            let (home, explore) = tokio::join!(read("one", vec![1]), read("one", vec![2]));
            assert_eq!((home, explore, asked.load(Ordering::Relaxed)), (Ok(vec![1]), Ok(vec![1]), 1));
            let (first, second) = tokio::join!(read("empty", vec![]), read("empty", vec![3]));
            assert_eq!((first, second, asked.load(Ordering::Relaxed)), (Ok(vec![]), Ok(vec![3]), 3), "nothing found isn't kept");
        });
    }
}
