//! The remix file `.lmix` (plan-v2 › Remixes shared outside the app), YouTube-link form: a small JSON text holding a
//! YouTube video and the Live Editor's settings for it, never audio. Dropped on Legato, the song plays with the editor
//! open on those settings. A file from outside is untrusted: size-capped, every field checked, the settings clamped
//! (`Effects::clamped`), unknown fields refused, nothing in it is a path or a command.
//! Version 2 is the local-file form (docs/lmix.md): one line of JSON, then the song's own audio, for a file of the user's
//! own only. The YouTube form stays version 1, so an older Legato still opens every mix that carries no audio.

use crate::Effects;
use serde::{Deserialize, Serialize};

/// A file bigger than this is refused unread.
pub const MAX_BYTES: u64 = 64 << 10;
const FORMAT: &str = "lmix";
const VERSION: u32 = 1;
/// Longest name, title or artist, in characters.
const MAX_TEXT: usize = 200;

/// A remix: what to play and how to change it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct Lmix {
    /// The mix's name (a version name in the editor).
    pub name: String,
    /// The YouTube video id (11 characters); empty in the local-file form.
    pub video: String,
    pub title: String,
    pub artist: String,
    pub effects: Effects,
    /// Version 2 only: a path on this PC. Written: the library's local file to carry (the video is then empty). Read: the
    /// carried audio's copy in the cache, to play. Never in a file or a link.
    #[serde(default)]
    #[ts(optional)]
    pub audio: Option<String>,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct File {
    format: String,
    version: u32,
    name: String,
    video: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    artist: String,
    #[serde(default)]
    effects: Effects,
}

/// A YouTube video id: 11 characters of letters, digits, `-` and `_`.
pub fn video_id_ok(id: &str) -> bool {
    id.len() == 11 && id.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-' || b == b'_')
}

/// Text from the file kept as a short single line: no control characters, bounded.
fn line(s: &str) -> String {
    s.chars().filter(|c| !c.is_control()).take(MAX_TEXT).collect::<String>().trim().to_string()
}

/// A remix as a link: `legato://remix/` and the file's text (only what differs from a neutral editor) in base64.
pub const LINK: &str = "legato://remix/";

/// Entries of `v` that differ from `base`, nested objects the same way.
fn differing(v: &serde_json::Value, base: &serde_json::Value) -> serde_json::Value {
    match (v, base) {
        (serde_json::Value::Object(o), serde_json::Value::Object(b)) => o.iter().filter_map(|(k, x)| { let d = differing(x, b.get(k).unwrap_or(&serde_json::Value::Null)); (!d.as_object().is_some_and(|m| m.is_empty()) && d != *b.get(k).unwrap_or(&serde_json::Value::Null)).then(|| (k.clone(), d)) }).collect::<serde_json::Map<_, _>>().into(),
        _ => v.clone(),
    }
}

/// The compact link of a remix: short, since a remix changes a few settings.
pub fn to_link(m: &Lmix) -> Result<String, String> {
    use base64::Engine;
    let file = pack(m)?;
    let mut v: serde_json::Value = serde_json::from_str(&file).map_err(|e| e.to_string())?;
    let base = serde_json::to_value(Effects::default()).map_err(|e| e.to_string())?;
    v["effects"] = differing(&v["effects"], &base);
    Ok(format!("{LINK}{}", base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(serde_json::to_vec(&v).map_err(|e| e.to_string())?)))
}

/// A remix from its link: the same checks as a file (`unpack`), the settings left out being the neutral ones.
pub fn from_link(text: &str) -> Result<Lmix, String> {
    use base64::Engine;
    let body = text.trim().strip_prefix(LINK).ok_or("Not a Legato remix link")?;
    if body.len() as u64 > MAX_BYTES * 4 / 3 {
        return Err("This remix link is too big".into());
    }
    let bytes = base64::engine::general_purpose::URL_SAFE_NO_PAD.decode(body.as_bytes()).map_err(|_| "Not a Legato remix link".to_string())?;
    unpack(&String::from_utf8_lossy(&bytes))
}

pub fn pack(m: &Lmix) -> Result<String, String> {
    if !video_id_ok(&m.video) {
        return Err("Not a YouTube video".into());
    }
    let file = File { format: FORMAT.into(), version: VERSION, name: line(&m.name), video: m.video.clone(), title: line(&m.title), artist: line(&m.artist), effects: m.effects.clamped() };
    serde_json::to_string_pretty(&file).map_err(|e| e.to_string())
}

pub fn unpack(text: &str) -> Result<Lmix, String> {
    if text.len() as u64 > MAX_BYTES {
        return Err("This remix file is too big".into());
    }
    let f: File = serde_json::from_str(text).map_err(|_| "Not a Legato remix file".to_string())?;
    if f.format != FORMAT {
        return Err("Not a Legato remix file".into());
    }
    if f.version != VERSION {
        return Err("This remix file comes from a newer Legato".into());
    }
    if !video_id_ok(&f.video) {
        return Err("This remix file names no YouTube video".into());
    }
    let name = line(&f.name);
    Ok(Lmix { name: if name.is_empty() { "Remix".into() } else { name }, video: f.video, title: line(&f.title), artist: line(&f.artist), effects: f.effects.clamped(), audio: None })
}

/// The local-file form: version 2.
const WITH_AUDIO: u32 = 2;
/// The most audio a file may carry (the owner's question "a size limit", decided 2026-12-16): a long song in FLAC fits.
pub const MAX_AUDIO: u64 = 50 << 20;
/// The most a remix file may weigh: the audio and its line of JSON.
pub const MAX_FILE: u64 = MAX_AUDIO + MAX_BYTES;

/// The audio kinds a file may carry, each told by its own first bytes (never by a name the file gives).
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum AudioKind {
    Mp3,
    Flac,
    Ogg,
    M4a,
    Wav,
}

impl AudioKind {
    const ALL: [AudioKind; 5] = [AudioKind::Mp3, AudioKind::Flac, AudioKind::Ogg, AudioKind::M4a, AudioKind::Wav];

    /// The name written in the file, also the copy's extension.
    pub fn ext(self) -> &'static str {
        match self {
            AudioKind::Mp3 => "mp3",
            AudioKind::Flac => "flac",
            AudioKind::Ogg => "ogg",
            AudioKind::M4a => "m4a",
            AudioKind::Wav => "wav",
        }
    }

    /// The kind its first bytes say, or None: not audio this form carries.
    pub fn sniff(b: &[u8]) -> Option<AudioKind> {
        let mpeg_frame = b.len() >= 2 && b[0] == 0xFF && b[1] & 0xE0 == 0xE0 && b[1] & 0x06 != 0;
        if b.starts_with(b"ID3") || mpeg_frame {
            Some(AudioKind::Mp3)
        } else if b.starts_with(b"fLaC") {
            Some(AudioKind::Flac)
        } else if b.starts_with(b"OggS") {
            Some(AudioKind::Ogg)
        } else if b.len() >= 12 && &b[4..8] == b"ftyp" {
            Some(AudioKind::M4a)
        } else if b.len() >= 12 && b.starts_with(b"RIFF") && &b[8..12] == b"WAVE" {
            Some(AudioKind::Wav)
        } else {
            None
        }
    }
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields, rename_all = "camelCase")]
struct AudioHead {
    format: String,
    version: u32,
    name: String,
    #[serde(default)]
    title: String,
    #[serde(default)]
    artist: String,
    #[serde(default)]
    effects: Effects,
    audio: AudioInfo,
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct AudioInfo {
    kind: String,
    bytes: u64,
}

/// A remix that carries a local file's audio: one line of JSON (its name, the song's names, the settings, the audio's
/// kind and length), a line feed, then the audio as it is on disk. Refused: audio this form doesn't carry, too long.
pub fn pack_with_audio(m: &Lmix, audio: &[u8]) -> Result<Vec<u8>, String> {
    let kind = AudioKind::sniff(audio).ok_or("This file is not a song a remix can carry")?;
    if audio.len() as u64 > MAX_AUDIO {
        return Err("This song is too big to share as a remix file".into());
    }
    let head = AudioHead { format: FORMAT.into(), version: WITH_AUDIO, name: line(&m.name), title: line(&m.title), artist: line(&m.artist), effects: m.effects.clamped(), audio: AudioInfo { kind: kind.ext().into(), bytes: audio.len() as u64 } };
    // Compact: the head is one line, its text escaped (a name can't hold a raw line feed).
    let mut out = serde_json::to_vec(&head).map_err(|e| e.to_string())?;
    out.push(b'\n');
    out.extend_from_slice(audio);
    Ok(out)
}

/// The audio a remix file carries, as its kind and its bytes within the file. None: the YouTube form.
pub type Carried<'a> = Option<(AudioKind, &'a [u8])>;

/// A remix file's bytes: the YouTube form (version 1, as `unpack`), or the local-file form with its audio, checked: the
/// length the head gives is the length there, and the kind it names is the one the audio's own bytes say.
pub fn read(bytes: &[u8]) -> Result<(Lmix, Carried<'_>), String> {
    if bytes.len() as u64 > MAX_FILE {
        return Err("This remix file is too big".into());
    }
    let head_end = bytes.iter().take(MAX_BYTES as usize).position(|&b| b == b'\n');
    if let Some(head) = head_end.and_then(|end| serde_json::from_slice::<AudioHead>(&bytes[..end]).ok().map(|h| (h, end))) {
        let (h, end) = head;
        return with_audio(h, &bytes[end + 1..]);
    }
    if bytes.len() as u64 > MAX_BYTES {
        return Err("This remix file is too big".into());
    }
    unpack(&String::from_utf8_lossy(bytes)).map(|m| (m, None))
}

fn with_audio(h: AudioHead, audio: &[u8]) -> Result<(Lmix, Carried<'_>), String> {
    if h.format != FORMAT {
        return Err("Not a Legato remix file".into());
    }
    if h.version != WITH_AUDIO {
        return Err("This remix file comes from a newer Legato".into());
    }
    let named = AudioKind::ALL.into_iter().find(|k| k.ext() == h.audio.kind);
    if h.audio.bytes != audio.len() as u64 || h.audio.bytes > MAX_AUDIO || named.is_none() || named != AudioKind::sniff(audio) {
        return Err("This remix file is damaged".into());
    }
    let name = line(&h.name);
    let mix = Lmix { name: if name.is_empty() { "Remix".into() } else { name }, video: String::new(), title: line(&h.title), artist: line(&h.artist), effects: h.effects.clamped(), audio: None };
    Ok((mix, named.map(|k| (k, audio))))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mix() -> Lmix {
        Lmix { name: "Slowed".into(), video: "dQw4w9WgXcQ".into(), title: "Song".into(), artist: "Band".into(), effects: Effects { speed: 0.8, ..Effects::default() }, audio: None }
    }

    /// The start of a real MP3 (an ID3 tag) and of a FLAC, enough for `sniff`.
    fn mp3() -> Vec<u8> {
        let mut b = b"ID3\x04\x00\x00\x00\x00\x00\x00".to_vec();
        b.extend((0..3000u32).map(|i| (i * 7) as u8));
        b
    }

    #[test]
    fn a_local_file_remix_carries_its_audio_and_reads_back() {
        let song = Lmix { video: String::new(), ..mix() };
        let file = pack_with_audio(&song, &mp3()).unwrap();
        let (back, audio) = read(&file).unwrap();
        assert_eq!(back, song);
        assert_eq!(audio, Some((AudioKind::Mp3, mp3().as_slice())));
        // A name with a line feed in it stays inside the head's one line.
        let odd = Lmix { name: "a\nb".into(), ..song.clone() };
        assert_eq!(read(&pack_with_audio(&odd, &mp3()).unwrap()).unwrap().0.name, "ab");
    }

    #[test]
    fn the_youtube_form_is_still_version_1_and_still_reads() {
        let file = pack(&mix()).unwrap();
        assert!(file.contains("\"version\": 1"), "an older Legato reads it");
        assert_eq!(read(file.as_bytes()).unwrap(), (mix(), None));
        // One line, as a hand-written file might be, with a line feed after it.
        let compact = format!("{}\n", serde_json::to_string(&serde_json::from_str::<serde_json::Value>(&file).unwrap()).unwrap());
        assert_eq!(read(compact.as_bytes()).unwrap().0, mix());
    }

    #[test]
    fn audio_is_told_by_its_own_bytes() {
        assert_eq!(AudioKind::sniff(b"fLaC\0\0\0\x22"), Some(AudioKind::Flac));
        assert_eq!(AudioKind::sniff(b"OggS\0\x02"), Some(AudioKind::Ogg));
        assert_eq!(AudioKind::sniff(b"\0\0\0\x20ftypM4A "), Some(AudioKind::M4a));
        assert_eq!(AudioKind::sniff(b"RIFF\x24\0\0\0WAVEfmt "), Some(AudioKind::Wav));
        assert_eq!(AudioKind::sniff(&[0xFF, 0xFB, 0x90, 0x64]), Some(AudioKind::Mp3));
        for not in [&b"MZ\x90\0"[..], b"%PDF-1.7", b"\x89PNG\r\n\x1a\n", b"", b"ID", b"RIFF\0\0\0\0AVI LIST"] {
            assert_eq!(AudioKind::sniff(not), None, "{not:?}");
        }
        assert!(pack_with_audio(&mix(), b"MZ\x90\0 not a song").is_err());
    }

    #[test]
    fn a_hostile_audio_remix_is_refused() {
        let file = pack_with_audio(&mix(), &mp3()).unwrap();
        let nl = file.iter().position(|&b| b == b'\n').unwrap();
        let head = String::from_utf8(file[..nl].to_vec()).unwrap();
        let body = &file[nl + 1..];
        let with = |h: &str, b: &[u8]| [h.as_bytes(), b"\n", b].concat();
        // Cut short, longer than said, a kind that isn't what the bytes are, a kind not carried, a field not known, newer.
        assert!(read(&with(&head, &body[..body.len() - 1])).is_err());
        assert!(read(&with(&head, &[body, b"x"].concat())).is_err());
        assert!(read(&with(&head.replace("\"mp3\"", "\"flac\""), body)).is_err());
        assert!(read(&with(&head.replace("\"mp3\"", "\"exe\""), body)).is_err());
        assert!(read(&with(&head.replace("\"audio\":", "\"path\":\"C:/x.exe\",\"audio\":"), body)).is_err());
        assert_eq!(read(&with(&head.replace("\"version\":2", "\"version\":3"), body)).unwrap_err(), "This remix file comes from a newer Legato");
        // Executable bytes named as a song.
        let exe = [b"MZ\x90\0".as_slice(), &body[4..]].concat();
        assert!(read(&with(&head, &exe)).is_err());
    }

    #[test]
    fn damaged_audio_remixes_never_panic() {
        let good = pack_with_audio(&mix(), &mp3()).unwrap();
        let mut x: u64 = 0x0DDB_A11C_AFE5_7EED;
        for _ in 0..3_000 {
            let mut b = good.clone();
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            let i = (x % 200) as usize;
            b[i] = (x >> 8) as u8;
            if x.is_multiple_of(4) {
                b.truncate((x % b.len() as u64) as usize);
            }
            if let Ok((m, audio)) = read(&b) {
                assert!(m.name.chars().count() <= MAX_TEXT);
                if let Some((kind, bytes)) = audio {
                    assert_eq!(AudioKind::sniff(bytes), Some(kind));
                }
            }
        }
    }

    #[test]
    fn a_remix_round_trips() {
        assert_eq!(unpack(&pack(&mix()).unwrap()).unwrap(), mix());
    }

    #[test]
    fn a_remix_link_is_short_and_round_trips() {
        let link = to_link(&mix()).unwrap();
        assert!(link.starts_with(LINK) && link.len() < 320, "{}", link.len());
        assert_eq!(from_link(&link).unwrap(), mix());
        // Neutral settings: nothing but the song in the link.
        let plain = Lmix { effects: Effects::default(), ..mix() };
        assert_eq!(from_link(&to_link(&plain).unwrap()).unwrap(), plain);
        assert!(to_link(&plain).unwrap().len() < link.len());
    }

    #[test]
    fn a_hostile_link_is_refused_and_a_damaged_one_never_panics() {
        for bad in ["", "legato://playlist/AAAA", "legato://remix/", "legato://remix/!!!!", "legato://remix/e30", &format!("{LINK}{}", "A".repeat(100_000))] {
            assert!(from_link(bad).is_err(), "{bad:.30}");
        }
        let good = to_link(&mix()).unwrap().into_bytes();
        let mut x: u64 = 0x9E37_79B9_7F4A_7C15;
        for _ in 0..4_000 {
            let mut b = good.clone();
            x ^= x << 13;
            x ^= x >> 7;
            x ^= x << 17;
            let i = LINK.len() + (x % (b.len() - LINK.len()) as u64) as usize;
            b[i] = (x >> 8) as u8;
            if let Ok(m) = from_link(&String::from_utf8_lossy(&b)) {
                assert!(video_id_ok(&m.video));
            }
        }
    }

    #[test]
    fn a_hostile_file_is_refused_or_made_harmless() {
        let ok = |extra: &str| format!(r#"{{"format":"lmix","version":1,"name":"n","video":"dQw4w9WgXcQ"{extra}}}"#);
        assert!(unpack(&ok("")).is_ok());
        // Not ours, not this version, not a video, unknown fields (a path, a command), too big.
        assert!(unpack(r#"{"format":"x","version":1,"name":"n","video":"dQw4w9WgXcQ"}"#).is_err());
        assert!(unpack(&ok("").replace("\"version\":1", "\"version\":2")).is_err());
        assert!(unpack(&ok("").replace("dQw4w9WgXcQ", "../../etc/pw")).is_err());
        assert!(unpack(&ok(r#","path":"C:\\Windows\\x.exe""#)).is_err());
        assert!(unpack(&format!("{} ", ok("")).repeat(5_000)).is_err());
        // Numbers out of range are clamped, text is cut and cleaned.
        let m = unpack(&ok(r#","effects":{"speed":99,"pitch":-500},"title":"a\u0007b""#)).unwrap();
        assert_eq!((m.effects.speed, m.effects.pitch, m.title.as_str()), (2.5, -24.0, "ab"));
        assert_eq!(unpack(&ok("").replace("\"n\"", &format!("\"{}\"", "x".repeat(900)))).unwrap().name.chars().count(), MAX_TEXT);
    }

    #[test]
    fn damaged_files_never_panic() {
        let good = pack(&mix()).unwrap().into_bytes();
        let mut x: u64 = 0x1234_5678_9ABC_DEF1;
        for _ in 0..4_000 {
            let mut b = good.clone();
            for _ in 0..1 + (x % 6) {
                x ^= x << 13;
                x ^= x >> 7;
                x ^= x << 17;
                let i = (x % b.len() as u64) as usize;
                b[i] = (x >> 8) as u8;
            }
            if x.is_multiple_of(3) {
                b.truncate((x % b.len() as u64) as usize);
            }
            if let Ok(m) = unpack(&String::from_utf8_lossy(&b)) {
                assert!(video_id_ok(&m.video) && m.name.chars().count() <= MAX_TEXT);
            }
        }
    }
}
