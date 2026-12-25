//! Sharing: share codes and links for a song or a playlist, the local network's send and receive, a shared item's preview and import.

use super::*;
use music_core::library::turn_video_only;

#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ShareCode {
    /// The website's page with the code in its fragment (`share::WEB_LINK`), for messages: any browser shows the
    /// playlist, Legato reads it pasted.
    link: String,
    /// QR modules: size, row-major "0"/"1". None = too big for a QR code.
    qr: Option<(usize, String)>,
    tracks: usize,
    bytes: usize,
}

pub fn shared_playlist(state: &AppState, id: i64) -> CmdResult<Shared> {
    // The profile first: it looks at the library too, and the lock is not held twice.
    let by = crate::discord_login::current(state);
    let lib = state.lib();
    let name = lib.playlists().map_err(err)?.into_iter().find(|p| p.id == id).ok_or("Playlist not found")?.name;
    let items = lib.playlist_tracks(id).map_err(err)?.iter().map(|t| Item::from_track(&t.track)).collect();
    let shared = Shared { name, items, by };
    shared.check_length().map_err(err)?;
    Ok(shared)
}

/// The playing song as a share for its card: link and QR modules (see `share_playlist`). The link carries the Discord
/// profile like a playlist's; the QR code never does (`to_qr_text` keeps ids only).
#[tauri::command]
pub async fn song_code(state: State<'_, AppState>, title: String, artist: String, youtube: Option<String>) -> CmdResult<ShareCode> {
    let shared = Shared { by: crate::discord_login::current(&state), ..share::song(&title, &artist, youtube.as_deref()) };
    let qr = share::qr_modules(&share::to_qr_text(&shared)).map(|(size, dark)| (size, dark.iter().map(|&d| if d { '1' } else { '0' }).collect()));
    Ok(ShareCode { link: share::to_web_link(&shared), qr, tracks: 1, bytes: share::encode(&shared).len() })
}

/// With a password: a link sealed with it, and no QR code.
#[tauri::command]
pub async fn share_playlist(state: State<'_, AppState>, id: i64, password: Option<String>) -> CmdResult<ShareCode> {
    let shared = shared_playlist(&state, id)?;
    if let Some(password) = password {
        let tracks = shared.items.len();
        let code = tauri::async_runtime::spawn_blocking(move || share::encode_locked(&shared, &password)).await.map_err(err)?.map_err(err)?;
        return Ok(ShareCode { link: share::web_link(&code), qr: None, tracks, bytes: code.len() });
    }
    let qr = share::qr_modules(&share::to_qr_text(&shared)).map(|(size, dark)| (size, dark.iter().map(|&d| if d { '1' } else { '0' }).collect()));
    Ok(ShareCode { link: share::to_web_link(&shared), qr, tracks: shared.items.len(), bytes: share::encode(&shared).len() })
}

#[derive(Clone, Serialize, ts_rs::TS)]
#[serde(tag = "state", rename_all = "camelCase")]
#[ts(export)]
pub enum NearbyState {
    Idle,
    Waiting { code: String },
    Sent,
    Failed { error: String },
}

/// Offer a playlist on the local network. Returns the 6-digit code to read out.
#[tauri::command]
pub async fn nearby_send(state: State<'_, AppState>, id: i64) -> CmdResult<String> {
    let payload = share::encode(&shared_playlist(&state, id)?);
    let code = music_connectors::nearby::new_code();
    nearby_stop(state.clone());
    *state.nearby.lock().unwrap() = NearbyState::Waiting { code: code.clone() };
    let (status, c) = (state.nearby.clone(), code.clone());
    let task = tauri::async_runtime::spawn(async move {
        let done = music_connectors::nearby::serve(&c, &payload).await;
        *status.lock().unwrap() = match done {
            Ok(()) => NearbyState::Sent,
            Err(e) => NearbyState::Failed { error: err(e) },
        };
    });
    *state.nearby_task.lock().unwrap() = Some(task);
    Ok(code)
}

#[tauri::command]
pub fn nearby_status(state: State<AppState>) -> NearbyState {
    state.nearby.lock().unwrap().clone()
}

/// Withdraws the offer (mDNS announce and listener dropped with the task).
#[tauri::command]
pub fn nearby_stop(state: State<AppState>) {
    if let Some(task) = state.nearby_task.lock().unwrap().take() {
        task.abort();
    }
    *state.nearby.lock().unwrap() = NearbyState::Idle;
}

/// 6-digit code → share link for the import dialog.
#[tauri::command]
pub async fn nearby_receive(code: String) -> CmdResult<String> {
    let code: String = code.chars().filter(|c| !c.is_whitespace()).collect();
    let bytes = music_connectors::nearby::receive(&code).await.map_err(err)?;
    Ok(share::to_link(&share::decode(&bytes).map_err(err)?))
}

/// Library probe for a shared entry: by id, or by title + artist.
pub fn probe(item: &Item) -> Track {
    match item {
        Item::Youtube { id, .. } => Track { ids: [(Source::Youtube, id.clone())].into(), ..Default::default() },
        Item::Apple(n) => Track { ids: [(Source::Apple, n.to_string())].into(), ..Default::default() },
        Item::Text { artist, title } => Track { artist: artist.clone(), title: title.clone(), ..Default::default() },
    }
}

#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SharePreview {
    name: String,
    tracks: usize,
    /// Already in this library.
    known: usize,
    /// Of the others, videos named by the sender: they come in as they are, nothing to look up.
    ready: usize,
    /// The sender's Discord profile when the link carries one. NOT verified: anyone can write a link by hand.
    by: Option<share::Profile>,
    /// The sender's picture on Discord's CDN, built by `Profile::avatar_url` alone (None: no picture, or one that is not valid). Shown through the `art` scheme.
    avatar_url: Option<String>,
}

/// The share a code holds. None: it is protected, and no password or not its own was given. Off the async threads: a
/// protected one costs a key derivation.
async fn read_share(code: String, password: Option<String>) -> CmdResult<Option<Shared>> {
    tauri::async_runtime::spawn_blocking(move || match share::parse_with(&code, password.as_deref()) {
        Ok(shared) => Ok(Some(shared)),
        Err(e) if e.is::<share::Locked>() || e.is::<share::WrongPassword>() => Ok(None),
        Err(e) => Err(err(e)),
    })
    .await
    .map_err(err)?
}

/// None: a protected share, ask for its password (or ask again).
#[tauri::command]
pub async fn share_preview(state: State<'_, AppState>, code: String, password: Option<String>) -> CmdResult<Option<SharePreview>> {
    let Some(shared) = read_share(code, password).await? else { return Ok(None) };
    let lib = state.lib();
    let rows = shared.items.iter().map(|i| lib.find(&probe(i))).collect::<anyhow::Result<Vec<_>>>().map_err(err)?;
    let ready = shared.items.iter().zip(&rows).filter(|(i, row)| row.is_none() && i.ready().is_some()).count();
    Ok(Some(SharePreview { name: shared.name, tracks: shared.items.len(), known: rows.iter().flatten().count(), ready, avatar_url: shared.by.as_ref().and_then(share::Profile::avatar_url), by: shared.by }))
}

/// QR code from a dropped screenshot or photo → share text.
#[tauri::command]
pub async fn share_read_image(path: String) -> CmdResult<String> {
    // Trust boundary: absolute PNG / JPEG path from drop event.
    let p = PathBuf::from(&path);
    let ok = p.is_absolute() && p.extension().and_then(|e| e.to_str()).is_some_and(|e| ["png", "jpg", "jpeg"].contains(&e.to_lowercase().as_str()));
    if !ok {
        return Err("PNG or JPEG image expected".into());
    }
    tauri::async_runtime::spawn_blocking(move || share::read_picture(&p)).await.map_err(err)?.map_err(err)
}

/// While nothing is searched, a song lands on the import screen every this long: 2.5 s in all at most.
pub fn landing(songs: usize) -> std::time::Duration {
    std::time::Duration::from_millis((2500 / songs.max(1) as u64).clamp(10, 120))
}

/// Videos known by their id alone, 8 at a time: those oEmbed names, by place, and what each one left without an answer
/// got instead (after Google's refusal nothing more is sent: `google::ask`). None: stopped.
async fn named_by_oembed(videos: &[(usize, String)], oembed: &str, artists: &Arc<HashSet<String>>) -> Option<(Vec<(usize, Track)>, Vec<String>)> {
    let (mut named, mut unsearched) = (Vec::new(), Vec::new());
    for chunk in videos.chunks(8) {
        if links::stopped() {
            return None;
        }
        let jobs: Vec<_> = chunk
            .iter()
            .map(|(place, video)| {
                let (place, link, oembed, artists) = (*place, format!("https://youtu.be/{video}"), oembed.to_string(), artists.clone());
                tauri::async_runtime::spawn(async move { (place, music_connectors::youtube::track_from_link(&link, &oembed, |key| artists.contains(key)).await) })
            })
            .collect();
        for job in jobs {
            match job.await {
                Ok((place, Ok(song))) => named.push((place, song)),
                // Private, gone: not found.
                Ok((_, Err(e))) if music_connectors::youtube::no_such_video(&e.to_string()) => {}
                Ok((_, Err(e))) => unsearched.push(err(e)),
                Err(e) => unsearched.push(err(e)),
            }
        }
    }
    Some((named, unsearched))
}

/// Shared playlist → new custom playlist, on the import screen (`spotify-import` events, as a Spotify list). Known songs
/// reused, videos named by the sender taken as they are (no request), Apple ids in one lookup, bare video ids (QR code,
/// older Legato) by oEmbed, artist + title searched on YouTube at its pace like any import. `import_link_stop` ends it
/// with "canceled", nothing made.
#[tauri::command]
pub async fn share_import(app: tauri::AppHandle, state: State<'_, AppState>, code: String, country: String, password: Option<String>) -> CmdResult<SpotifyLibraryImport> {
    use music_connectors::itunes;
    let shared = read_share(code, password).await?.ok_or(share::WRONG_PASSWORD)?;
    let _running = links::begin()?;
    let country = store(&country);
    let name: String = if shared.name.trim().is_empty() { "Shared playlist".into() } else { shared.name.trim().chars().take(100).collect() };
    let total = shared.items.len();
    let say = |done: usize, playable: usize, (searched, to_search): (usize, usize), wait_secs: u32, song: Option<&Track>| {
        let p = SpotifyProgress { name: name.clone(), list: 1, lists: 1, matching: to_search > 0, done, total, all_done: done, all_total: total, playable, searched, to_search, wait_secs, song: song.map(SpotifySong::from) };
        let _ = app.emit_to("main", "spotify-import", p);
    };
    say(0, 0, (0, 0), 0, None);
    let artists = Arc::new(state.lib().artist_keys().unwrap_or_default());
    let mut songs: Vec<Option<Track>> = {
        let lib = state.lib();
        let rows = shared.items.iter().map(|i| lib.find(&probe(i))).collect::<anyhow::Result<Vec<_>>>().map_err(err)?;
        let known: HashMap<i64, Track> = if rows.iter().any(Option::is_some) { lib.tracks().map_err(err)?.into_iter().map(|t| (t.id, t.track)).collect() } else { HashMap::new() };
        shared.items.iter().zip(rows).map(|(item, row)| row.and_then(|r| known.get(&r).cloned()).or_else(|| arrived(item, &artists))).collect()
    };

    // Apple: one batched lookup.
    let apple: Vec<u64> = shared.items.iter().zip(&songs).filter_map(|(item, s)| if let (Item::Apple(n), None) = (item, s) { Some(*n) } else { None }).collect();
    let apple_found = if apple.is_empty() { Vec::new() } else { itunes::lookup(hosts::get().itunes_lookup, &apple, &country).await.unwrap_or_default() };
    // Bare video ids: keyless oEmbed per video.
    let bare: Vec<(usize, String)> = shared.items.iter().zip(&songs).enumerate().filter_map(|(i, (item, s))| if let (Item::Youtube { id, .. }, None) = (item, s) { Some((i, id.clone())) } else { None }).collect();
    let (named, unnamed) = named_by_oembed(&bare, hosts::get().youtube_oembed, &artists).await.ok_or("canceled")?;
    let mut unsearched = unnamed.len();
    let mut why_unsearched = unnamed.into_iter().find(|e| !music_connectors::refused(e));
    for (i, song) in named {
        songs[i] = Some(song);
    }
    for (item, s) in shared.items.iter().zip(songs.iter_mut()) {
        if let Item::Apple(n) = item
            && s.is_none()
        {
            *s = apple_found.iter().find(|t| t.ids.get(&Source::Apple) == Some(&n.to_string())).cloned();
        }
    }

    // Everything but the songs to search lands on the deck, one by one.
    let to_find: Vec<usize> = (0..total).filter(|&i| songs[i].is_none() && matches!(shared.items[i], Item::Text { .. })).collect();
    let pause = landing(total - to_find.len());
    let (mut done, mut playable) = (0, 0);
    for (i, song) in songs.iter().enumerate() {
        if to_find.contains(&i) {
            continue;
        }
        if links::stopped() {
            return Err("canceled".into());
        }
        done += 1;
        playable += usize::from(song.is_some());
        say(done, playable, (0, 0), 0, song.as_ref());
        if song.is_some() {
            tokio::time::sleep(pause).await;
        }
    }

    // Artist + title: YouTube at its pace; what the library knows and songs not found lately aren't searched.
    if !to_find.is_empty() {
        let wanted: Vec<Track> = to_find.iter().map(|&i| probe(&shared.items[i])).collect();
        let step = |s: links::Searched| say(done + s.done, playable + s.found, (s.done, wanted.len()), s.wait_secs, s.song);
        let found = links::find_on_youtube(&app, &wanted, step).await?.ok_or("canceled")?;
        for (&i, t) in to_find.iter().zip(found.tracks) {
            songs[i] = links::has_version(&t).then_some(t);
        }
        unsearched += found.unsearched;
        why_unsearched = why_unsearched.or(found.why_unsearched);
    }

    let found: Vec<Track> = songs.into_iter().flatten().collect();
    let playlist_id = if found.is_empty() {
        None
    } else {
        let lib = state.lib();
        Some(lib.playlist_with(&name, found.iter().map(|t| lib.add_by_hand(t))).map_err(err)?)
    };
    Ok(SpotifyLibraryImport { playlist_id, lists: 0, songs: total, playable: found.len(), failed: Vec::new(), unsearched, why_unsearched })
}

/// A shared code with ONE song, ready to play: the library's own row when it has it, else the song as the sender has it, an Apple
/// id looked up, a bare video named by oEmbed, a title searched on YouTube (one search). Nothing is written to the library.
#[derive(Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct SharedSong {
    track: Track,
    /// Library row, when the song is already there.
    library_id: Option<i64>,
    /// The sender's Discord profile when the link carries one. NOT verified: anyone can write a link by hand.
    by: Option<share::Profile>,
}

/// A shared video as the code names it, put right on arrival: an older version may send title and artist swapped.
fn arrived(item: &Item, artists: &HashSet<String>) -> Option<Track> {
    let mut track = item.ready()?;
    turn_video_only(&mut track, artists);
    Some(track)
}

#[tauri::command]
pub async fn share_song(state: State<'_, AppState>, code: String, country: String, password: Option<String>) -> CmdResult<SharedSong> {
    use music_connectors::itunes;
    let shared = read_share(code, password).await?.ok_or(share::WRONG_PASSWORD)?;
    let [item] = shared.items.as_slice() else { return Err("A shared song has exactly one song".into()) };
    let known = {
        let lib = state.lib();
        lib.find(&probe(item)).map_err(err)?.map(|id| lib.tracks().map(|all| all.into_iter().find(|t| t.id == id)))
    };
    let by = shared.by.clone();
    if let Some(row) = known.transpose().map_err(err)?.flatten() {
        return Ok(SharedSong { track: row.track, library_id: Some(row.id), by });
    }
    let artists = state.lib().artist_keys().unwrap_or_default();
    let track = match item {
        Item::Youtube { id, .. } => match arrived(item, &artists) {
            Some(t) => t,
            None => youtube_link(&state, &format!("https://youtu.be/{id}")).await.map_err(err)?,
        },
        Item::Apple(n) => itunes::lookup(hosts::get().itunes_lookup, &[*n], &store(&country)).await.map_err(err)?.into_iter().next().ok_or("This song was not found on Apple Music")?,
        Item::Text { .. } => playable_hit(&state, probe(item)).await?,
    };
    Ok(SharedSong { track, library_id: None, by })
}

#[cfg(test)]
mod tests {
    use super::*;
    use mockito::{Matcher, Server};

    #[test]
    fn videos_google_refused_to_name_are_unsearched_not_lost() {
        tauri::async_runtime::block_on(async {
            let mut server = Server::new_async().await;
            // The first is named, the second is gone; Google refuses from the third on.
            for (video, status, body) in [("aaaaaaaaaaa", 200, r#"{"title":"Glass Harbour - Paper Lanterns","author_name":"Some Channel"}"#), ("bbbbbbbbbbb", 404, "Not Found"), ("ccccccccccc", 429, "Sorry")] {
                server.mock("GET", "/").match_query(Matcher::UrlEncoded("url".into(), format!("https://www.youtube.com/watch?v={video}"))).with_status(status).with_body(body).create_async().await;
            }
            let videos: Vec<_> = ["aaaaaaaaaaa", "bbbbbbbbbbb"].into_iter().chain(["ccccccccccc"; 9]).map(String::from).enumerate().collect();
            let (named, unsearched) = named_by_oembed(&videos, &server.url(), &Arc::default()).await.unwrap();
            assert_eq!(named.iter().map(|(place, song)| (*place, song.title.as_str())).collect::<Vec<_>>(), [(0, "Paper Lanterns")]);
            assert_eq!(unsearched.len(), 9);
            assert!(unsearched.iter().all(|e| music_connectors::refused(e)));
            // Nothing listens there: no network, not a video gone.
            let (named, unsearched) = named_by_oembed(&videos[..1], "http://127.0.0.1:1", &Arc::default()).await.unwrap();
            assert!(named.is_empty() && unsearched.len() == 1 && !music_connectors::refused(&unsearched[0]));
        });
    }
}
