//! The name of a file another device lists or sends, made safe before anything is written under it. One rule for every
//! system (a file received on Linux may go on to Windows): a path that could leave its folder, name a device, open a
//! stream or hide in the bidi controls is refused, a character Windows forbids is replaced, never trusted.

use crate::local::is_audio;
use std::collections::HashSet;
use std::path::Path;
use unicode_normalization::UnicodeNormalization;

/// Bytes in one name, in the whole path, and folders deep (the file's own name included).
pub const MAX_COMPONENT: usize = 120;
pub const MAX_PATH: usize = 240;
pub const MAX_DEPTH: usize = 16;

/// Why a name is refused: the file is not received and the list says so.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Refused {
    /// Nothing, or an empty name between two slashes.
    Empty,
    /// A root: a leading slash, a UNC path's two included (a Windows drive trips `Colon`).
    Absolute,
    /// `.`, `..`, a name of dots and spaces only, or a name that starts with a dot (AppleDouble's `._Song.mp3`; a phone's
    /// media store renames a name like that, and the file would come back as a second one).
    Dots,
    /// A colon: a drive, or an NTFS stream.
    Colon,
    /// NUL or another control character.
    Control,
    /// A bidirectional control or a zero-width character: the name would read as another one.
    Invisible,
    TooLong,
    TooDeep,
    /// Not an audio file, nor a `.lrc` (that one is judged beside its song, by the census).
    NotMusic,
}

const INVISIBLE: [char; 15] = ['\u{200E}', '\u{200F}', '\u{061C}', '\u{202A}', '\u{202B}', '\u{202C}', '\u{202D}', '\u{202E}', '\u{2066}', '\u{2067}', '\u{2068}', '\u{2069}', '\u{200B}', '\u{2060}', '\u{FEFF}'];

/// What Windows keeps for its devices, with or without an extension: `CON.mp3` is the console.
fn is_device(stem: &str) -> bool {
    let upper = stem.trim_end_matches(' ').to_uppercase();
    let numbered = |prefix: &str| upper.strip_prefix(prefix).is_some_and(|rest| matches!(rest.chars().collect::<Vec<_>>()[..], [digit] if matches!(digit, '0'..='9' | '¹' | '²' | '³')));
    matches!(upper.as_str(), "CON" | "PRN" | "AUX" | "NUL" | "CONIN$" | "CONOUT$") || numbered("COM") || numbered("LPT")
}

fn component(raw: &str) -> Result<String, Refused> {
    if raw.is_empty() {
        return Err(Refused::Empty);
    }
    if raw.starts_with('.') {
        return Err(Refused::Dots);
    }
    if raw.contains(':') {
        return Err(Refused::Colon);
    }
    if raw.chars().any(char::is_control) {
        return Err(Refused::Control);
    }
    if raw.chars().any(|c| INVISIBLE.contains(&c)) {
        return Err(Refused::Invisible);
    }
    let replaced: String = raw.chars().map(|c| if "<>\"\\|?*".contains(c) { '_' } else { c }).collect();
    // Windows drops a trailing dot or space: two names would become one.
    let trimmed = replaced.trim_end_matches(['.', ' ']);
    if trimmed.is_empty() {
        return Err(Refused::Dots);
    }
    let name = if is_device(trimmed.split('.').next().unwrap_or_default()) { format!("_{trimmed}") } else { trimmed.to_string() };
    if name.len() > MAX_COMPONENT {
        return Err(Refused::TooLong);
    }
    Ok(name)
}

/// The path a listed file may be placed at under the receiving folder: relative, `/` between names, NFC, each name safe
/// and the file an audio file (or a `.lrc`). The receiving disk (`filesdisk`) still checks, before opening, that no
/// folder on the way is a link, and never overwrites.
pub fn safe_relative(raw: &str) -> Result<String, Refused> {
    let normal: String = raw.nfc().collect();
    if normal.is_empty() {
        return Err(Refused::Empty);
    }
    if normal.starts_with('/') {
        return Err(Refused::Absolute);
    }
    let parts: Vec<&str> = normal.split('/').collect();
    if parts.len() > MAX_DEPTH {
        return Err(Refused::TooDeep);
    }
    let cleaned = parts.into_iter().map(component).collect::<Result<Vec<_>, _>>()?;
    let path = cleaned.join("/");
    if path.len() > MAX_PATH {
        return Err(Refused::TooLong);
    }
    let file = Path::new(cleaned.last().map_or("", String::as_str));
    if !is_audio(file) && !file.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("lrc")) {
        return Err(Refused::NotMusic);
    }
    Ok(path)
}

/// The paths already placed in one receiving folder: two that differ by case only (or by a character replaced) are one
/// name on Windows and macOS, so the later one is renamed `Title (2).mp3`, never written over the first.
#[derive(Default)]
pub struct Taken(HashSet<String>);

impl Taken {
    fn key(path: &str) -> String {
        path.to_lowercase().nfc().collect()
    }

    /// `path` itself when no placed path clashes with it, else the first free `stem (2).ext`, `stem (3).ext`.
    pub fn unique(&mut self, path: &str) -> String {
        let (folder, name) = path.rsplit_once('/').map_or(("", path), |(folder, name)| (folder, name));
        let (stem, extension) = name.rsplit_once('.').map_or((name, ""), |(stem, extension)| (stem, extension));
        let with = |n: usize| {
            let name = if n == 1 { name.to_string() } else { format!("{stem} ({n}){}{extension}", if extension.is_empty() { "" } else { "." }) };
            if folder.is_empty() { name } else { format!("{folder}/{name}") }
        };
        let placed = (1..).map(with).find(|candidate| !self.0.contains(&Self::key(candidate))).unwrap_or_default();
        self.0.insert(Self::key(&placed));
        placed
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_name_that_could_leave_its_folder_or_hide_is_refused() {
        let refused = |raw: &str| safe_relative(raw).unwrap_err();
        assert_eq!(refused(""), Refused::Empty);
        assert_eq!(refused("a//b.mp3"), Refused::Empty);
        assert_eq!(refused("/etc/a.mp3"), Refused::Absolute);
        assert_eq!(refused("../a.mp3"), Refused::Dots);
        assert_eq!(refused("Album/../../a.mp3"), Refused::Dots);
        assert_eq!(refused("./a.mp3"), Refused::Dots);
        assert_eq!(refused("..."), Refused::Dots);
        assert_eq!(refused("C:/Music/a.mp3"), Refused::Colon);
        assert_eq!(refused("C:a.mp3"), Refused::Colon);
        assert_eq!(refused("a.mp3:stream"), Refused::Colon);
        assert_eq!(refused("//server/share/a.mp3"), Refused::Absolute);
        assert_eq!(refused("a\0b.mp3"), Refused::Control);
        assert_eq!(refused("a\nb.mp3"), Refused::Control);
        assert_eq!(refused("a\u{202E}3pm.mp3"), Refused::Invisible);
        // Zero-width characters make look-alike names.
        for hidden in ["a\u{200B}b.mp3", "a\u{2060}b.mp3", "a\u{FEFF}b.mp3", "\u{FEFF}a.mp3"] {
            assert_eq!(refused(hidden), Refused::Invisible, "{hidden:?}");
        }
        // A name that starts with a dot: AppleDouble's ._Song.mp3, or a name a phone's media store would rename.
        assert_eq!(refused("._Song.mp3"), Refused::Dots);
        assert_eq!(refused("Album/.hidden.mp3"), Refused::Dots);
        assert_eq!(refused("Album/.hidden/a.mp3"), Refused::Dots);
        assert_eq!(refused("song.txt"), Refused::NotMusic);
        assert_eq!(refused("Album/song"), Refused::NotMusic);
    }

    #[test]
    fn a_character_windows_forbids_is_replaced_and_a_trailing_dot_or_space_dropped() {
        assert_eq!(safe_relative("A<B>\"C\"|D?E*.mp3").unwrap(), "A_B__C__D_E_.mp3");
        assert_eq!(safe_relative("Back\\slash.mp3").unwrap(), "Back_slash.mp3");
        assert_eq!(safe_relative("Album. /Song .mp3").unwrap(), "Album/Song .mp3");
        assert_eq!(safe_relative("Album/Song.mp3. . ").unwrap(), "Album/Song.mp3");
    }

    #[test]
    fn a_device_name_is_prefixed_with_or_without_an_extension() {
        for device in ["CON", "con", "Nul", "PRN", "AUX", "COM1", "com9", "LPT3", "COM¹", "LPT²", "CONIN$", "CONOUT$", "NUL "] {
            assert_eq!(safe_relative(&format!("{device}.mp3")).unwrap(), format!("_{device}.mp3"), "{device}");
        }
        assert_eq!(safe_relative("CON/a.mp3").unwrap(), "_CON/a.mp3", "a folder too");
        assert_eq!(safe_relative("COM0.mp3").unwrap(), "_COM0.mp3");
        assert_eq!(safe_relative("lpt0.mp3").unwrap(), "_lpt0.mp3");
        assert_eq!(safe_relative("COM10.mp3").unwrap(), "COM10.mp3");
        assert_eq!(safe_relative("Console.mp3").unwrap(), "Console.mp3");
    }

    #[test]
    fn names_are_normalized_one_way_and_limited() {
        // "é" as e + a combining accent comes out as the one character.
        assert_eq!(safe_relative("Cafe\u{301}/a.mp3").unwrap(), "Caf\u{e9}/a.mp3");
        let name = |bytes: usize| format!("{}.mp3", "a".repeat(bytes - 4));
        assert!(safe_relative(&name(MAX_COMPONENT)).is_ok());
        assert_eq!(safe_relative(&name(MAX_COMPONENT + 1)), Err(Refused::TooLong));
        let deep = |levels: usize| format!("{}a.mp3", "d/".repeat(levels - 1));
        assert!(safe_relative(&deep(MAX_DEPTH)).is_ok());
        assert_eq!(safe_relative(&deep(MAX_DEPTH + 1)), Err(Refused::TooDeep));
        // Each name fits, the whole path does not.
        let wide = |names: usize| format!("{}a.mp3", format!("{}/", "b".repeat(70)).repeat(names));
        assert!(safe_relative(&wide(3)).is_ok());
        assert_eq!(safe_relative(&wide(4)), Err(Refused::TooLong));
    }

    #[test]
    fn audio_and_lyrics_files_pass() {
        assert_eq!(safe_relative("Artist/Album/01 Song.FLAC").unwrap(), "Artist/Album/01 Song.FLAC");
        assert_eq!(safe_relative("Artist/Album/01 Song.lrc").unwrap(), "Artist/Album/01 Song.lrc");
    }

    #[test]
    fn two_names_that_differ_by_case_only_do_not_share_a_place() {
        let mut taken = Taken::default();
        assert_eq!(taken.unique("Album/Song.mp3"), "Album/Song.mp3");
        assert_eq!(taken.unique("Album/SONG.mp3"), "Album/SONG (2).mp3");
        assert_eq!(taken.unique("album/song.MP3"), "album/song (3).MP3");
        assert_eq!(taken.unique("Other/Song.mp3"), "Other/Song.mp3", "another folder");
        // Lower case and NFC: an accent clashes with its capital.
        assert_eq!(taken.unique("Caf\u{e9}.mp3"), "Caf\u{e9}.mp3");
        assert_eq!(taken.unique("CAF\u{c9}.mp3"), "CAF\u{c9} (2).mp3");
    }
}
