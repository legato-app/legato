use crate::model::Track;
use regex::Regex;
use std::sync::LazyLock;
use unicode_normalization::{UnicodeNormalization, char::is_combining_mark};

/// YouTube clip often has intro/outro audio lacks. Allow slack.
const DURATION_TOLERANCE_MS: u32 = 10_000;

/// What a bracketed tag may say that isn't part of the song's name.
const NOISE_WORDS: &str = r"feat|ft|with|official|lyrics?|audio|video|remaster(?:ed)?|hd|hq|explicit|clean|visuali[sz]er|mv";
/// What an upload at another speed or with another sound says of itself.
const EDIT_WORDS: &str = r"super\s+slowed|slowed|sped[\s-]*up|speed[\s-]*up|reverb(?:ed)?|nightcore|daycore|bass[\s-]*boost(?:ed)?|8d";
/// What tells one version of a song from another, and who else made it.
const VERSION_WORDS: &str = r"featuring|intro|outro|alternate|alt|version|remix|mix|edit|live|prod|acoustic|instrumental|demo|snippet|leak(?:ed)?|unreleased|cdq|extended";

static BRACKET_NOISE: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!(r"(?i)[(\[][^)\]]*\b(?:{NOISE_WORDS})\b[^)\]]*[)\]]")).unwrap());
/// A bracketed tag and what it says: "(Alternate intro)", "[prod. X]". A name's own brackets ("(G)I-DLE") hold none of
/// these words.
static TAG: LazyLock<Regex> = LazyLock::new(|| {
    Regex::new(&format!(r"(?i)[(\[{{]([^()\[\]{{}}]*\b(?:{NOISE_WORDS}|{EDIT_WORDS}|{VERSION_WORDS})\b[^()\[\]{{}}]*)[)\]}}]")).unwrap()
});
/// A tag naming who else is on the song.
static FEATURED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"(?i)^(?:featuring|feat|ft)\b\.?\s*(.+)$").unwrap());
static REMASTER: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"\s+-\s+(?:\d{4}\s+)?remaster(?:ed)?\b.*$").unwrap());
static FEAT: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"\s(?:feat|ft)\.?\s.*$").unwrap());
/// A slowed, sped up… upload's marker after a name, with what it opens: "doja cat *slowed*", "X (sped up + reverb)".
static EDIT_MARKER: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!(r"(?i)\s*[*(\[~|]*\s*\b(?:{EDIT_WORDS})\b.*$")).unwrap());
static ARTIST_SPLIT: LazyLock<Regex> =
    LazyLock::new(|| Regex::new(r"(?i),|&|;|/|\s(?:feat|ft)\.?\s|\sx\s|\svs\.?\s").unwrap());

/// Comparable form: lowercase, no accents, no "(Official Video)", no "feat.", no punctuation.
pub fn normalize(s: &str) -> String {
    let s: String = s.nfkd().filter(|c| !is_combining_mark(*c)).collect::<String>().to_lowercase();
    let s = BRACKET_NOISE.replace_all(&s, " ");
    let s = REMASTER.replace(&s, "");
    let s = FEAT.replace(&s, "").replace('&', " and ");
    s.split(|c: char| !c.is_alphanumeric()).filter(|w| !w.is_empty()).collect::<Vec<_>>().join(" ")
}

/// Artist names that contain a comma (or an "&" the split would also cut) and are ONE artist: kept whole when a credit is cut. Matched
/// whole, in any case and spacing, in any place of a credit; only names that are real artists' names, since a comma between two artists
/// ("Daft Punk, The Weeknd") must still split. Longest first. The front end keeps the same list (`COMMA_NAMES` in
/// ui/src/features/library/filter.ts, whose test reads this one): add a name to both. Report others as they turn up.
pub const COMMA_NAMES: &[&str] = &["Crosby, Stills, Nash & Young", "Emerson, Lake & Palmer", "Crosby, Stills & Nash", "Earth, Wind & Fire", "Tyler, The Creator"];

static PROTECTED: LazyLock<Regex> = LazyLock::new(|| {
    let loose = |n: &str| n.split(',').map(|part| part.trim().split(' ').map(regex::escape).collect::<Vec<_>>().join(r"\s+")).collect::<Vec<_>>().join(r",\s*");
    Regex::new(&format!(r"(?i)\b(?:{})\b", COMMA_NAMES.iter().map(|n| loose(n)).collect::<Vec<_>>().join("|"))).unwrap()
});

/// The credit with the separators inside a protected name ("," and "&") turned into "_", byte for byte (same length, same offsets), so
/// a split looking for them passes over the name. Borrowed when there is none.
pub fn shield(artist: &str) -> std::borrow::Cow<'_, str> {
    let spans: Vec<std::ops::Range<usize>> = PROTECTED.find_iter(artist).map(|m| m.range()).collect();
    if spans.is_empty() {
        return artist.into();
    }
    let mut bytes = artist.as_bytes().to_vec();
    for span in spans {
        for b in &mut bytes[span] {
            if *b == b',' || *b == b'&' {
                *b = b'_';
            }
        }
    }
    // Only ASCII bytes were replaced by ASCII ones: still UTF-8.
    String::from_utf8(bytes).unwrap_or_else(|_| artist.to_string()).into()
}

/// First credited artist as written ("A, B & C feat. D" → "A"; "Tyler, The Creator, X" → "Tyler, The Creator").
pub fn first_artist(artist: &str) -> &str {
    let shielded = shield(artist);
    let end = ARTIST_SPLIT.find(&shielded).map_or(artist.len(), |m| m.start());
    artist[..end].trim()
}

/// Every credited artist as written, cut where `first_artist` cuts.
pub fn credits(artist: &str) -> Vec<&str> {
    let shielded = shield(artist);
    let (mut names, mut from) = (Vec::new(), 0);
    for separator in ARTIST_SPLIT.find_iter(&shielded) {
        names.push(artist[from..separator.start()].trim());
        from = separator.end();
    }
    names.push(artist[from..].trim());
    names.retain(|name| !name.is_empty());
    names
}

/// A video titled "A - B" is read "Artist - Title"; reupload channels often write it the other way. (artist, title)
/// when the left side is no artist `known` (by `primary_artist`) and the whole right side is one, an edit marker after
/// the name aside: it stays with the title. Without a known name the order can't be told: "Artist - Song (slowed)" has the
/// marker too.
pub fn reversed_credit(left: &str, right: &str, known: impl Fn(&str) -> bool) -> Option<(String, String)> {
    let marker = EDIT_MARKER.find(right).map_or(right.len(), |found| found.start());
    let (name, edit) = (right[..marker].trim(), right[marker..].trim());
    let is_artist = |key: String| !key.is_empty() && known(&key);
    // The right side whole, not its first credit: it may well be a title ("Love & Hate" with an artist called Love).
    (!left.trim().is_empty() && !is_artist(primary_artist(left)) && is_artist(normalize(name))).then(|| (name.to_string(), format!("{left} {edit}").trim_end().to_string()))
}

/// The versions a title's bracketed tags name ("(Live)", "[Instrumental Audio]", "(slowed + reverb)"), lower case, as a set,
/// whatever else those tags say. `normalize` drops a whole tag that holds "official", "video" or "audio", the version in it with
/// it: this tells "Get Lucky (Official Live Video)" from "Get Lucky".
pub fn bracketed_versions(title: &str) -> std::collections::BTreeSet<String> {
    static BRACKETED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[(\[{]([^()\[\]{}]*)[)\]}]").unwrap());
    static VERSION: LazyLock<Regex> = LazyLock::new(|| Regex::new(&format!(r"(?i)\b(?:{EDIT_WORDS}|{VERSION_WORDS}|cover|karaoke)\b")).unwrap());
    BRACKETED.captures_iter(title).flat_map(|tag| VERSION.find_iter(&tag[1]).map(|word| word.as_str().to_lowercase()).collect::<Vec<_>>()).collect()
}

/// Whether a name carries a bracketed tag (`read_credit` takes it out).
pub fn has_tag(name: &str) -> bool {
    TAG.is_match(name)
}

/// Whether one side of "A - B" is only bracketed tags, between spaces and dashes: no song's name ("Song - ( Best Part ) -
/// ( Slowed )", the owner's report of 2026-12-12). Two of them, or one that says what it is ("[Sped Up]"); a single
/// plain one is a title written in brackets ("Artist - (Title)").
pub fn only_tags(side: &str) -> bool {
    static BRACKETED: LazyLock<Regex> = LazyLock::new(|| Regex::new(r"[(\[{][^()\[\]{}]*[)\]}]").unwrap());
    let between = BRACKETED.replace_all(side, "");
    let tags = BRACKETED.find_iter(side).count();
    between.chars().all(|c| c.is_whitespace() || matches!(c, '-' | '–' | '—')) && (tags >= 2 || (tags == 1 && TAG.is_match(side)))
}

/// The two sides of a video titled "A - B" as (artist, title). No bracketed tag stays in the artist's name: a featured
/// artist stays credited ("A feat. B"); any other tag goes after the title ("Long Time (Alternate intro)"), as does one
/// the title began with. The order is judged without them (`reversed_credit`, by the artists `known`).
pub fn read_credit(left: &str, right: &str, known: impl Fn(&str) -> bool) -> (String, String) {
    let mut tags: Vec<&str> = TAG.captures_iter(left).map(|found| found.get(1).map_or("", |said| said.as_str().trim())).collect();
    let name = TAG.replace_all(left, " ").split_whitespace().collect::<Vec<_>>().join(" ");
    // Nothing but tags on the left: no name to read there.
    if name.is_empty() {
        return (left.to_string(), right.to_string());
    }
    let mut song = right.trim();
    while let Some(found) = TAG.captures(song) {
        let (Some(whole), Some(said)) = (found.get(0), found.get(1)) else { break };
        let rest = song[whole.end()..].trim_start();
        // A tag alone is the song's whole name.
        if whole.start() != 0 || rest.is_empty() {
            break;
        }
        tags.push(said.as_str().trim());
        song = rest;
    }
    let (mut artist, mut title) = reversed_credit(&name, song, known).unwrap_or_else(|| (name.clone(), song.to_string()));
    for tag in tags {
        if let Some(featured) = FEATURED.captures(tag) {
            artist = format!("{artist} feat. {}", &featured[1]);
        } else if !title.to_lowercase().contains(&tag.to_lowercase()) {
            title = format!("{title} ({tag})");
        }
    }
    (artist, title)
}

/// First credited artist, normalized ("A, B & C feat. D" → "a").
pub fn primary_artist(artist: &str) -> String {
    normalize(first_artist(artist))
}

pub fn match_key(title: &str, artist: &str) -> String {
    format!("{}|{}", normalize(title), primary_artist(artist))
}

/// "56K plays", "1.2M views", "56K": what a byline counts, never who made the song. A bare number stays a name ("311"
/// is a band). YouTube is asked in English (`hl`), so only its English words.
pub fn is_count(text: &str) -> bool {
    let unworded = [" plays", " views", " play", " view"].iter().find_map(|word| text.strip_suffix(word));
    if unworded == Some("No") {
        return true;
    }
    let number = unworded.unwrap_or(text);
    let unscaled = number.strip_suffix(['K', 'M', 'B']);
    let digits = unscaled.unwrap_or(number);
    (unworded.is_some() || unscaled.is_some()) && digits.starts_with(|c: char| c.is_ascii_digit()) && digits.chars().all(|c| c.is_ascii_digit() || c == '.' || c == ',')
}

fn artists_overlap(a: &str, b: &str) -> bool {
    let (pa, pb) = (primary_artist(a), primary_artist(b));
    if pa.is_empty() || pb.is_empty() {
        return false;
    }
    format!(" {} ", normalize(a)).contains(&format!(" {pb} ")) || format!(" {} ", normalize(b)).contains(&format!(" {pa} "))
}

/// Same recording? Shared id or ISRC first (different ISRC = different recording), else title + artist + duration.
pub fn same_track(a: &Track, b: &Track) -> bool {
    if a.ids.iter().any(|(s, id)| b.ids.get(s) == Some(id)) {
        return true;
    }
    if let (Some(x), Some(y)) = (&a.isrc, &b.isrc) {
        return x.eq_ignore_ascii_case(y);
    }
    if normalize(&a.title) != normalize(&b.title) || !artists_overlap(&a.artist, &b.artist) {
        return false;
    }
    match (a.duration_ms, b.duration_ms) {
        (Some(x), Some(y)) => x.abs_diff(y) <= DURATION_TOLERANCE_MS,
        _ => true,
    }
}

/// Another upload of the same song (any channel): same title once cleaned, same length. For videos whose owner
/// blocks embedding: the uploader often differs, so artists aren't compared.
pub fn same_song_upload(a: &Track, b: &Track) -> bool {
    if same_track(a, b) {
        return true;
    }
    normalize(&a.title) == normalize(&b.title) && a.duration_ms.zip(b.duration_ms).is_none_or(|(x, y)| x.abs_diff(y) <= DURATION_TOLERANCE_MS)
}

/// A match to check by eye after an import (Against Liner 9): no id or ISRC in common, its length unknown on one side
/// or more than 3 s off (same_track lets 10 s through).
pub fn doubtful(track: &Track, hit: &Track) -> bool {
    let ids = track.ids.iter().any(|(s, id)| hit.ids.get(s) == Some(id));
    let isrc = track.isrc.as_ref().zip(hit.isrc.as_ref()).is_some_and(|(x, y)| x.eq_ignore_ascii_case(y));
    !ids && !isrc && track.duration_ms.zip(hit.duration_ms).is_none_or(|(x, y)| x.abs_diff(y) > 3_000)
}

/// Best candidate: exact ISRC first, then fuzzy. By names alone, a candidate of unknown length is a doubt, not a match,
/// when the song's own length is known.
pub fn best_match<'a>(track: &Track, candidates: &'a [Track]) -> Option<&'a Track> {
    track
        .isrc
        .as_ref()
        .and_then(|isrc| candidates.iter().find(|c| c.isrc.as_ref().is_some_and(|x| x.eq_ignore_ascii_case(isrc))))
        .or_else(|| candidates.iter().find(|c| (c.duration_ms.is_some() || track.duration_ms.is_none()) && same_track(track, c)))
}

/// Merge two views of same track. `a` wins on filled fields.
pub fn merge_tracks(a: &Track, b: &Track) -> Track {
    let mut ids = b.ids.clone();
    ids.extend(a.ids.clone());
    Track {
        title: a.title.clone(),
        artist: a.artist.clone(),
        album: a.album.clone().or_else(|| b.album.clone()),
        duration_ms: a.duration_ms.or(b.duration_ms),
        isrc: a.isrc.clone().or_else(|| b.isrc.clone()),
        ids,
        art: crate::model::pick_art(a.art.clone(), b.art.clone()),
        musicness: crate::musicness::Musicness::merge(b.musicness, a.musicness),
        explicit: false,
    }
}

/// Album page: which of your songs fills each catalog slot (index into `mine`), each used once. Same recording first,
/// then the same title (same album already: a video's longer intro doesn't make it another song).
pub fn album_slots(catalog: &[Track], mine: &[Track]) -> Vec<Option<usize>> {
    let mut used = vec![false; mine.len()];
    let mut slots = vec![None; catalog.len()];
    let same_title = |a: &Track, b: &Track| normalize(&a.title) == normalize(&b.title);
    for strict in [true, false] {
        let pass = |a: &Track, b: &Track| if strict { same_track(a, b) } else { same_title(a, b) };
        for (slot, c) in slots.iter_mut().zip(catalog) {
            if slot.is_some() {
                continue;
            }
            if let Some(j) = (0..mine.len()).find(|&j| !used[j] && pass(c, &mine[j])) {
                used[j] = true;
                *slot = Some(j);
            }
        }
    }
    slots
}

#[cfg(test)]
mod tests {
    #[test]
    fn a_tag_leaves_the_artists_name_and_a_names_own_brackets_stay() {
        let read = |left: &str, right: &str| read_credit(left, right, |_| false);
        let pair = |artist: &str, title: &str| (artist.to_string(), title.to_string());
        assert_eq!(read("[Alternate intro] Playboi Carti", "Long Time"), pair("Playboi Carti", "Long Time (Alternate intro)"));
        assert_eq!(read("Playboi Carti (slowed + reverb)", "Long Time"), pair("Playboi Carti", "Long Time (slowed + reverb)"));
        assert_eq!(read("Playboi Carti [prod. Someone]", "(sped up) Long Time"), pair("Playboi Carti", "Long Time (prod. Someone) (sped up)"));
        // Who is featured stays credited; a tag the title already says isn't said twice.
        assert_eq!(read("Playboi Carti (ft. Someone)", "Long Time"), pair("Playboi Carti feat. Someone", "Long Time"));
        assert_eq!(read("Playboi Carti [Live]", "Long Time (live)"), pair("Playboi Carti", "Long Time (live)"));
        for name in ["(G)I-DLE", "Sunn O)))", "[Alternate intro]"] {
            assert_eq!(read(name, "Song"), pair(name, "Song"));
        }
    }

    #[test]
    fn brackets_alone_after_a_dash_are_no_title() {
        for side in ["( Best Part ) - ( Slowed )", "(Best Part) (Slowed)", "[Sped Up]", " (Official Video) "] {
            assert!(only_tags(side), "{side}");
        }
        // A title written in brackets, a title with a tag, a name's own brackets, nothing.
        for side in ["(Title)", "Song (Slowed)", "(G)I-DLE", "Sunn O)))", "", " - "] {
            assert!(!only_tags(side), "{side}");
        }
    }

    #[test]
    fn album_slots_take_each_song_once() {
        let t = |title: &str, ms: u32| Track { title: title.into(), artist: "Daft Punk".into(), album: Some("Discovery".into()), duration_ms: Some(ms), isrc: None, ids: Default::default(), art: None, musicness: None, explicit: false };
        let catalog = [t("One More Time", 320_000), t("Aerodynamic", 212_000), t("Digital Love", 301_000)];
        let mine = [t("Digital Love (Official Video)", 340_000), t("One More Time", 321_000), t("Bonus", 100_000)];
        assert_eq!(album_slots(&catalog, &mine), [Some(1), None, Some(0)]);
    }

    use super::*;
    use crate::model::Source;

    fn t(title: &str, artist: &str) -> Track {
        Track { title: title.into(), artist: artist.into(), ..Default::default() }
    }

    #[test]
    fn a_hit_of_unknown_length_is_no_match_for_a_song_whose_length_is_known() {
        let song = Track { duration_ms: Some(290_000), ..t("Beyond", "Daft Punk") };
        let hit = |ms: Option<u32>| Track { duration_ms: ms, ids: [(Source::Youtube, "v".into())].into(), ..t("Beyond", "Daft Punk") };
        assert_eq!(best_match(&song, &[hit(None)]), None);
        assert!(best_match(&song, &[hit(None), hit(Some(291_000))]).is_some_and(|found| found.duration_ms.is_some()));
        // Asked by name alone (a song list): nothing to compare, matched as before.
        assert!(best_match(&t("Beyond", "Daft Punk"), &[hit(Some(291_000))]).is_some());
    }

    #[test]
    fn doubtful_when_the_length_says_nothing_or_is_off_never_on_an_isrc() {
        let song = Track { duration_ms: Some(200_000), ..t("Nightcall", "Kavinsky") };
        let video = |ms: Option<u32>| Track { duration_ms: ms, ids: [(Source::Youtube, "v".into())].into(), ..t("Nightcall", "Kavinsky") };
        assert!(!doubtful(&song, &video(Some(201_500))));
        assert!(doubtful(&song, &video(Some(207_000))), "within same_track's 10 s, still off");
        assert!(doubtful(&song, &video(None)));
        let isrc = |t: Track| Track { isrc: Some("FR6V81200001".into()), ..t };
        assert!(!doubtful(&isrc(song.clone()), &isrc(video(None))));
    }

    #[test]
    fn other_upload_same_title_and_length_any_channel() {
        let blocked = Track { duration_ms: Some(200_000), ..t("DO4LOVE (Slowed + Reverbed)", "Capt. Slowed") };
        let copy = Track { duration_ms: Some(201_000), ..t("DO4LOVE (Slowed + Reverbed)", "slowed vibes") };
        let longer = Track { duration_ms: Some(260_000), ..t("DO4LOVE (Slowed + Reverbed)", "slowed vibes") };
        assert!(same_song_upload(&blocked, &copy));
        assert!(!same_song_upload(&blocked, &longer));
        assert!(!same_song_upload(&blocked, &t("GREEDY", "Capt. Slowed")));
    }

    #[test]
    fn a_count_has_a_counts_shape() {
        for count in ["56K plays", "1.2M views", "1,234 views", "1 play", "No views", "56K", "3B"] {
            assert!(is_count(count), "{count}");
        }
        // Artists named by a number, or ending like a count.
        for name in ["311", "702", "112", "1975", "MK", "Ocean Views", "Replay plays", "Maroon 5", ""] {
            assert!(!is_count(name), "{name:?}");
        }
    }

    #[test]
    fn normalize_cases() {
        for (input, out) in [
            ("Get Lucky (feat. Pharrell Williams)", "get lucky"),
            ("Get Lucky feat. Pharrell", "get lucky"),
            ("Bohemian Rhapsody - Remastered 2011", "bohemian rhapsody"),
            ("Bohemian Rhapsody (Official Video) [HD]", "bohemian rhapsody"),
            ("Beyoncé", "beyonce"),
            ("Simon & Garfunkel", "simon and garfunkel"),
            ("Feather", "feather"),
            ("夜に駆ける", "夜に駆ける"),
            ("Live Forever (Live)", "live forever live"),
        ] {
            assert_eq!(normalize(input), out, "{input}");
        }
    }

    #[test]
    fn artist_names_with_a_comma_stay_one_artist() {
        // The same cases as the front end's filter.test.ts.
        assert_eq!(first_artist("Tyler, The Creator"), "Tyler, The Creator");
        assert_eq!(primary_artist("Tyler, The Creator"), "tyler the creator");
        assert_eq!(first_artist("Tyler, The Creator, Teezo Touchdown"), "Tyler, The Creator");
        assert_eq!(first_artist("Tyler, The Creator feat. Teezo Touchdown"), "Tyler, The Creator");
        assert_eq!(first_artist("Teezo Touchdown, Tyler, The Creator"), "Teezo Touchdown");
        assert_eq!(first_artist("tyler, the creator"), "tyler, the creator");
        assert_eq!(first_artist("TYLER,THE CREATOR, X"), "TYLER,THE CREATOR");
        assert_eq!(first_artist("Earth, Wind & Fire"), "Earth, Wind & Fire");
        assert_eq!(first_artist("Crosby, Stills, Nash & Young"), "Crosby, Stills, Nash & Young");
        assert_eq!(first_artist("Crosby, Stills & Nash"), "Crosby, Stills & Nash");
        assert_eq!(first_artist("Emerson, Lake & Palmer, Someone"), "Emerson, Lake & Palmer");
        // A comma between two real artists still splits, whatever follows it; only a whole name is protected.
        assert_eq!(first_artist("Daft Punk, The Weeknd"), "Daft Punk");
        assert_eq!(first_artist("Tyler, The Weeknd"), "Tyler");
        assert_eq!(first_artist("Tyler, The Creators"), "Tyler");
        assert_eq!(first_artist("Tylers, The Creator"), "Tylers");
        assert_eq!(first_artist("Crosby, Stills"), "Crosby");
        // The song is the same song whichever way it is credited.
        assert_eq!(match_key("Darling, I", "Tyler, The Creator"), match_key("Darling, I", "Tyler, The Creator, Teezo Touchdown"));
        // Non-ASCII around a protected name keeps its offsets.
        assert_eq!(first_artist("Beyoncé, Tyler, The Creator"), "Beyoncé");
        assert_eq!(first_artist("Tyler, The Creator, Beyoncé"), "Tyler, The Creator");
    }

    /// The front end keeps the same list (ui/src/features/library/filter.ts COMMA_NAMES): its test reads this file.
    #[test]
    fn the_comma_names_are_real_names_with_a_comma() {
        assert!(COMMA_NAMES.iter().all(|n| n.contains(',')));
        assert!(COMMA_NAMES.windows(2).all(|w| w[0].len() >= w[1].len()), "longest first");
    }

    #[test]
    fn a_video_titled_backwards_is_turned_round_for_a_known_artist_only() {
        let known = |key: &str| ["doja cat", "yeat"].contains(&key);
        let turned = |left: &str, right: &str| reversed_credit(left, right, known);
        let pair = |artist: &str, title: &str| Some((artist.to_string(), title.to_string()));
        assert_eq!(turned("like that", "doja cat *slowed*"), pair("doja cat", "like that *slowed*"));
        assert_eq!(turned("like that", "Doja Cat"), pair("Doja Cat", "like that"));
        assert_eq!(turned("liv like dis", "yeat (sped up + reverb)"), pair("yeat", "liv like dis (sped up + reverb)"));
        // The usual order stays, marker or not.
        assert_eq!(turned("Doja Cat", "Like That"), None);
        assert_eq!(turned("Doja Cat", "Like That *slowed*"), None);
        assert_eq!(turned("Doja Cat", "Yeat"), None);
        // A title that only starts with a known artist's name is no artist.
        assert_eq!(reversed_credit("New Band", "Love & Hate", |key| key == "love"), None);
        assert_eq!(turned("New Band", "Doja Cat & Friends"), None);
        assert_eq!(turned("New Band", "Yeat, Again"), None);
        // Neither side known: nothing to tell the order by.
        assert_eq!(turned("some song", "some one *slowed*"), None);
        assert_eq!(turned("like that", "*slowed*"), None);
        // Nothing on the left to make a title of.
        assert_eq!(turned("", "Doja Cat"), None);
    }

    #[test]
    fn primary_artist_and_key() {
        assert_eq!(primary_artist("Daft Punk, Pharrell Williams"), "daft punk");
        assert_eq!(primary_artist("Daft Punk ft. Pharrell"), "daft punk");
        assert_eq!(primary_artist("Calvin Harris x Dua Lipa"), "calvin harris");
        assert_eq!(match_key("Song (Lyrics)", "Simon & Garfunkel"), "song|simon");
    }

    #[test]
    fn isrc_rules() {
        let mut a = t("A", "X");
        let mut b = t("B", "X");
        a.isrc = Some("USUM71703861".into());
        b.isrc = Some("usum71703861".into());
        assert!(same_track(&a, &b));
        b.isrc = Some("GBAYE1100001".into());
        assert!(!same_track(&a, &b));
    }

    #[test]
    fn shared_source_id() {
        let mut a = t("A", "X");
        let mut b = t("B", "Y");
        a.ids.insert(Source::Spotify, "x".into());
        b.ids.insert(Source::Spotify, "x".into());
        assert!(same_track(&a, &b));
    }

    #[test]
    fn fuzzy_fallback() {
        let mut sp = t("Get Lucky (feat. Pharrell Williams)", "Daft Punk, Pharrell Williams");
        sp.duration_ms = Some(248_000);
        sp.isrc = Some("USQX91300108".into());
        let mut yt = t("Get Lucky (Official Audio) ft. Pharrell Williams", "Daft Punk");
        yt.duration_ms = Some(250_000);
        assert!(same_track(&sp, &yt));
        yt.duration_ms = Some(310_000);
        assert!(!same_track(&sp, &yt));
        yt.duration_ms = None;
        assert!(same_track(&sp, &yt));
        assert!(!same_track(&t("Hello", "Adele"), &t("Hello", "Muse")));
        assert!(!same_track(&t("Hello", "Adele"), &t("Hello (Live)", "Adele")));
    }

    #[test]
    fn best_match_prefers_isrc() {
        let mut fuzzy = t("Song", "Artist");
        fuzzy.ids.insert(Source::Spotify, "1".into());
        let mut exact = t("Other title", "Artist");
        exact.isrc = Some("FRZ111700001".into());
        let mut q = t("Song", "Artist");
        q.isrc = Some("FRZ111700001".into());
        let cands = [fuzzy.clone(), exact.clone()];
        assert_eq!(best_match(&q, &cands), Some(&exact));
        assert_eq!(best_match(&t("Song", "Artist"), &cands), Some(&fuzzy));
        assert_eq!(best_match(&t("Nope", "Artist"), &cands), None);
    }

    #[test]
    fn merge_keeps_a() {
        let mut a = t("A", "X");
        a.ids.insert(Source::Youtube, "y".into());
        a.duration_ms = Some(1);
        let mut b = t("B", "Y");
        b.ids.insert(Source::Spotify, "s".into());
        b.isrc = Some("I".into());
        b.album = Some("Al".into());
        b.duration_ms = Some(2);
        let m = merge_tracks(&a, &b);
        assert_eq!((m.title.as_str(), m.duration_ms, m.isrc.as_deref(), m.album.as_deref()), ("A", Some(1), Some("I"), Some("Al")));
        assert_eq!(m.ids.len(), 2);
    }

    #[test]
    fn a_tag_the_comparison_drops_still_names_its_version() {
        let versions = |title: &str| bracketed_versions(title).into_iter().collect::<Vec<_>>();
        assert_eq!(versions("Get Lucky (Official Live Video)"), ["live"]);
        assert_eq!(versions("Song [Instrumental Audio] (slowed + reverb)"), ["instrumental", "reverb", "slowed"]);
        // A word inside another is none of the versions.
        assert!(versions("Alive (Official Video)").is_empty());
        // A name's own brackets and a tag with no version say none.
        for title in ["(G)I-DLE", "Get Lucky (Official Video)", "Get Lucky (feat. Pharrell Williams)", "Get Lucky"] {
            assert!(bracketed_versions(title).is_empty(), "{title}");
        }
    }
}
