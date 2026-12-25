//! Spotify: a pasted link imported, the web page's window; YouTube Music's sign-in window.

use super::*;

/// Google sign-in window for YouTube Music (no keys), until it's gone: signed in, or closed by the user. add = sign in one more Google account.
#[tauri::command]
pub async fn ytm_sign_in(app: tauri::AppHandle, add: bool) -> CmdResult<()> {
    ytm::open(&app, add).map_err(err)?;
    ytm::closed(&app).await;
    Ok(())
}

#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SpotifyImport {
    playlist_id: i64,
    name: String,
    tracks: usize,
    /// Tracks with a YouTube version (they play in full).
    playable: usize,
    /// Tracks left unsearched.
    unsearched: usize,
    /// `links::Found`'s.
    #[serde(skip_serializing_if = "Option::is_none")]
    #[ts(optional)]
    why_unsearched: Option<String>,
    /// Only the embed's first 100 came in (a longer playlist).
    truncated: bool,
}

/// Public Spotify playlist or album link → imported playlist, no account. Each track gets its YouTube version (playback).
/// Progress and Cancel: `links::import_link`'s.
#[tauri::command]
pub async fn import_spotify_link(app: tauri::AppHandle, state: State<'_, AppState>, url: String) -> CmdResult<SpotifyImport> {
    use music_connectors::spotify_embed;
    // Trust boundary: clipboard / typed text.
    if url.len() > 2048 {
        return Err("Link too long".into());
    }
    let _running = links::begin()?;
    let list = spotify_embed::fetch(spotify_embed::EMBED, url.trim()).await.map_err(err)?;
    // The embed stops at 100.
    let truncated = list.kind == "playlist" && list.tracks.len() >= spotify_embed::EMBED_MAX;
    // Each song's YouTube version, signed in or not: YouTube Music's songs, then a music video (`youtube_version`). Signed
    // out, imports used to come in with nothing playable (2026-10-30).
    let together = songlist::Together::default();
    let total = list.tracks.len();
    let looks = list.tracks.into_iter().map(|t| {
        let (app, together) = (app.clone(), together.clone());
        async move { together.look(youtube_version(&app.state::<AppState>(), &t)).await.map(|answer| answer.song).map_err(|e| (t, e)) }
    });
    let (mut unsearched, mut why_unsearched) = (0, None);
    let answered = |done| {
        let _ = app.emit_to("main", "import-progress", [done, total]);
    };
    let answers = tokio::select! {
        answers = songlist::six_at_a_time(looks, answered) => answers?,
        () = links::until_stopped() => return Err("canceled".into()),
    };
    let tracks: Vec<Track> = answers
        .into_iter()
        .map(|answer| {
            answer.unwrap_or_else(|(song, e)| {
                unsearched += 1;
                if e != versions::REFUSED {
                    why_unsearched.get_or_insert(e);
                }
                song
            })
        })
        .collect();
    let playable = tracks.iter().filter(|t| t.ids.contains_key(&Source::Youtube)).count();
    // The id Connect Spotify and an older version's keyed sync use, so they update one playlist. Albums get their own prefix.
    let source_id = if list.kind == "album" { format!("album:{}", list.id) } else { list.id.clone() };
    let playlist_id = state.lib().save_playlist_read(Source::Spotify, &source_id, &list.name, &tracks, !truncated).map_err(err)?;
    Ok(SpotifyImport { playlist_id, name: list.name, tracks: tracks.len(), playable, unsearched, why_unsearched, truncated })
}

/// Spotify's page in an app window (no keys), for Connect Spotify to read.
#[tauri::command]
pub async fn spotify_web_open(app: tauri::AppHandle) -> CmdResult<()> {
    spotify_web::open(&app).map_err(err)
}

/// The sign-in on Spotify's page forgotten (Connect Spotify's "Sign out"). Async: WebView2's cookies.
#[tauri::command]
pub async fn spotify_web_sign_out(app: tauri::AppHandle) -> CmdResult<()> {
    spotify_web::sign_out(&app).map_err(err)
}

#[tauri::command]
pub async fn spotify_web_status(app: tauri::AppHandle) -> bool {
    spotify_web::signed_in(&app)
}
