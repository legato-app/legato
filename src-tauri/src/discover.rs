//! Home's "New from your artists" (a Home section, off until the user turns it on): albums, EPs and singles of the
//! last two months by the ten artists listened to most, and ten of those followed on YouTube Music, others each day,
//! from MusicBrainz. Only then does the app talk to musicbrainz.org: each artist's name and a date, one request a
//! second (its rule), once a day; the answer kept in this PC's library with the account it was found for. A refusal or a network error stops the round;
//! the next try waits an hour.

use crate::ytm_follow::{account_key, followed};
use crate::{AppState, unix_now};
use music_connectors::musicbrainz::{MusicBrainz, Release};
use music_core::discover::{ARTISTS, DAYS, day, followed_today, top_artists};
use music_core::matching::primary_artist;
use serde::{Deserialize, Serialize};
use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::Duration;
use tauri::State;

const KEY: &str = "newReleases";
const FRESH_S: i64 = 86_400;
const RETRY_S: i64 = 3_600;
/// MusicBrainz allows one request a second for each address.
const GAP: Duration = Duration::from_millis(1_100);

#[derive(Serialize, Deserialize)]
struct Saved {
    at: i64,
    /// Whose followed artists were asked about (`account_key`); empty: nobody's, signed out or an older version.
    #[serde(default)]
    account: String,
    releases: Vec<Release>,
}

impl Saved {
    /// What `account` may see: another one's finds only by the artists `played` here.
    fn seen_by(self, account: &str, played: &HashSet<String>) -> Vec<Release> {
        let theirs = self.account != account;
        self.releases.into_iter().filter(|release| !theirs || played.contains(&primary_artist(&release.artist))).collect()
    }
}

/// One round at a time: Home opened again while one runs would ask MusicBrainz twice a second.
static ROUND: AtomicBool = AtomicBool::new(false);

struct Round;

impl Round {
    fn start() -> Option<Self> {
        (!ROUND.swap(true, Ordering::SeqCst)).then_some(Self)
    }
}

impl Drop for Round {
    fn drop(&mut self) {
        ROUND.store(false, Ordering::SeqCst);
    }
}

/// An artist's page › Find links on MusicBrainz (one click, two requests): the artist's name goes there, nothing else.
#[tauri::command]
pub async fn artist_links(name: String) -> Result<Vec<music_connectors::musicbrainz::ArtistLink>, String> {
    MusicBrainz::default().artist_links(&name).await.map_err(|e| e.to_string())
}

/// An artist's page › Short bio (a click, after the links): the opening paragraph of the Wikipedia page MusicBrainz named.
#[tauri::command]
pub async fn artist_bio(page: String) -> Result<music_connectors::wikipedia::Bio, String> {
    music_connectors::wikipedia::Wikipedia::default().bio(&page).await.map_err(|e| e.to_string())
}

/// Right-click › Credits… (opening it is the click, two requests): who wrote, produced and played on the song.
#[tauri::command]
pub async fn song_credits(title: String, artist: String, duration_ms: Option<u64>) -> Result<Vec<music_connectors::musicbrainz::SongCredit>, String> {
    MusicBrainz::default().song_credits(&title, &artist, duration_ms).await.map_err(|e| e.to_string())
}

#[tauri::command]
pub async fn new_releases(state: State<'_, AppState>) -> Result<Vec<Release>, String> {
    let now = unix_now();
    let account = account_key(&state);
    let (_round, mut artists, played, earlier) = {
        let lib = state.lib();
        let saved = lib.setting_as::<Saved>(KEY);
        if let Some(saved) = saved.as_ref().filter(|saved| saved.account == account && now - saved.at < FRESH_S) {
            return Ok(saved.releases.clone());
        }
        let stats = lib.play_stats().map_err(|e| e.to_string())?;
        let tracks = lib.tracks().map_err(|e| e.to_string())?;
        let artists = top_artists(tracks.iter().map(|t| (t.track.artist.as_str(), stats.get(&t.id).map_or(0, |s| s.0))), ARTISTS);
        let played: HashSet<String> = artists.iter().map(|name| primary_artist(name)).collect();
        let earlier = saved.map(|saved| saved.seen_by(&account, &played)).unwrap_or_default();
        // Nothing played: nobody is asked about, the followed artists neither. A round under way: what is kept.
        let Some(round) = (!artists.is_empty()).then(Round::start).flatten() else { return Ok(earlier) };
        (round, artists, played, earlier)
    };
    let since = day(now - DAYS * 86_400);
    // Signed out, or a list that can't be read: the artists you play, as before.
    let read = followed(&state).await;
    let unreadable = read.is_err() && state.ytm().is_some();
    let followed: Vec<String> = read.unwrap_or_default().into_iter().map(|artist| artist.name).collect();
    let yours: HashSet<String> = followed.iter().map(|name| primary_artist(name)).chain(played.iter().cloned()).collect();
    let earlier = still_yours(earlier, &since, |artist| unreadable || yours.contains(&primary_artist(artist)));
    artists.extend(followed_today(followed, &artists, now.div_euclid(86_400), ARTISTS));
    let mb = MusicBrainz::default();
    let mut releases = Vec::new();
    let mut complete = true;
    for (i, artist) in artists.iter().enumerate() {
        if i > 0 {
            tokio::time::sleep(GAP).await;
        }
        match mb.new_releases(artist, &since).await {
            Ok(found) => releases.extend(found),
            // No detail: a request's error can hold its address, the artist's name in it.
            Err(_) => {
                crate::diag::warn("discover", "MusicBrainz stopped the new releases", "");
                complete = false;
                break;
            }
        }
    }
    let releases = with_earlier(releases, earlier);
    let saved = Saved { at: if complete { now } else { now - FRESH_S + RETRY_S }, account, releases };
    if let Ok(json) = serde_json::to_value(&saved) {
        let _ = state.lib().set_setting(KEY, &json);
    }
    // The account may have changed during the round.
    Ok(saved.seen_by(&account_key(&state), &played))
}

/// Of what earlier rounds found, what is still new and by an artist you play most or follow: another account's, or one no
/// longer followed, goes.
fn still_yours(mut earlier: Vec<Release>, since: &str, yours: impl Fn(&str) -> bool) -> Vec<Release> {
    earlier.retain(|release| release.date.as_str() >= since && yours(&release.artist));
    earlier
}

/// Newest first, with what earlier rounds found: the followed artists take turns.
fn with_earlier(mut found: Vec<Release>, earlier: Vec<Release>) -> Vec<Release> {
    for release in earlier {
        if !found.iter().any(|known| known.id == release.id) {
            found.push(release);
        }
    }
    found.sort_by(|a, b| b.date.cmp(&a.date));
    found
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn what_an_earlier_round_found_stays_while_it_is_new_and_yours() {
        let release = |id: &str, artist: &str, date: &str| Release { id: id.into(), title: "Salt Maps".into(), artist: artist.into(), kind: "Album".into(), date: date.into() };
        let earlier = vec![
            release("a", "Tidewater", "2026-12-01"),
            release("b", "Tidewater", "2026-12-20"),
            release("old", "Tidewater", "2026-09-01"),
            release("unfollowed", "Undertow", "2026-12-10"),
        ];
        let kept = with_earlier(vec![release("a", "Tidewater", "2026-12-01")], still_yours(earlier, "2026-10-20", |artist| artist == "Tidewater"));
        assert_eq!(kept.iter().map(|release| release.id.as_str()).collect::<Vec<_>>(), ["b", "a"]);
    }

    #[test]
    fn another_account_never_sees_the_artists_the_last_one_follows() {
        let kept = r#"{"at":1,"account":"youtube:one","releases":[{"id":"a","title":"Salt Maps","artist":"Tidewater","kind":"Album","date":"2026-12-01"},{"id":"b","title":"Low Light","artist":"Undertow","kind":"Album","date":"2026-12-02"}]}"#;
        let played = HashSet::from([primary_artist("Tidewater")]);
        let seen = |json: &str, account: &str| {
            let saved: Saved = serde_json::from_str(json).unwrap();
            saved.seen_by(account, &played).into_iter().map(|release| release.id).collect::<Vec<_>>()
        };
        assert_eq!(seen(kept, "youtube:one"), ["a", "b"]);
        assert_eq!([seen(kept, "youtube:two"), seen(kept, "")], [["a"], ["a"]]);
        // Saved by an older version: the artists played, no account.
        assert_eq!(seen(&kept.replace(r#""account":"youtube:one","#, ""), ""), ["a", "b"]);
    }

    #[test]
    fn one_round_at_a_time() {
        let first = Round::start();
        assert!(first.is_some() && Round::start().is_none());
        drop(first);
        assert!(Round::start().is_some());
    }
}
