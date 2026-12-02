//! Where a received file waits and where it lands, the rules that need no disk. A file is written under the name of its
//! place plus `.legato-part` (a name the census skips and `names` never lets in, so it is never mistaken for music), and
//! only when its hash is the offered one does it take its final name: one nobody else has, `create_new` and never an
//! overwrite. The disk has the last word on what is taken (NTFS and APFS fold the case by their own tables, which
//! `to_lowercase` is not: `ſ`), so a name `Names` thinks free is still tried with `create_new`, and the next one asked for
//! when the disk says no.

use super::names::Taken;
use std::path::Path;

/// The end of the name of a file that is still being received.
pub const PART: &str = ".legato-part";

/// What tells one file's part from another's and one device's from another's: eight digits of the hash and of the
/// device's id, so that two files of one place, or two devices receiving into one folder, never share a part.
pub fn tag_of(hash: &str, peer: &str) -> String {
    let digits = |text: &str| text.chars().filter(char::is_ascii_alphanumeric).take(8).collect::<String>();
    format!("{}{}", digits(hash.strip_prefix("s2:").unwrap_or(hash)), digits(peer))
}

/// The name a file waits under while it is received: its place, the tag, then `.legato-part`.
pub fn part_for(rel: &str, tag: &str) -> String {
    format!("{rel}.{tag}{PART}")
}

/// Is this one of our own half-received files? A part is only ever deleted when the state names it: this says what the
/// name looks like, not whether it is ours.
pub fn is_part(path: &Path) -> bool {
    path.file_name().and_then(|name| name.to_str()).is_some_and(|name| name.ends_with(PART))
}

/// The place a part waits at, for the place it was made for: the part's name without its tag and its end.
pub fn final_of(part: &str) -> Option<&str> {
    let (place, tag) = part.strip_suffix(PART)?.rsplit_once('.')?;
    (!tag.is_empty() && !tag.contains('/')).then_some(place)
}

/// The names of one receiving folder in use: what it holds (from the last census) and what this session has promised.
/// Two names that differ by case only, or by a character a safe name replaced, are one, as on Windows and macOS.
pub struct Names(Taken);

impl Names {
    /// The folder's own files are taken from the start.
    pub fn holding<'a>(known: impl IntoIterator<Item = &'a str>) -> Names {
        let mut taken = Taken::default();
        for rel in known {
            taken.unique(rel);
        }
        Names(taken)
    }

    /// `placed` itself when nothing holds that name, else the first free `Title (2).mp3`, `Title (3).mp3`: and it is held
    /// from now on. Asked again for the same `placed`, it gives the next one: that is how a name the disk refused is passed.
    pub fn next(&mut self, placed: &str) -> String {
        self.0.unique(placed)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_part_is_its_places_name_with_the_end_and_is_never_music() {
        let tag = tag_of(&format!("s2:{}", "ab12".repeat(16)), "fedcba9876543210fedcba9876543210");
        assert_eq!(tag, "ab12ab12fedcba98");
        assert_eq!(part_for("Album/01 Song.mp3", &tag), "Album/01 Song.mp3.ab12ab12fedcba98.legato-part");
        assert_eq!(final_of("Album/01 Song.mp3.ab12ab12fedcba98.legato-part"), Some("Album/01 Song.mp3"));
        assert_eq!(final_of("Album/01 Song.mp3.ab12ab12fedcba98-2.legato-part"), Some("Album/01 Song.mp3"));
        assert_eq!(final_of("Album/01 Song.mp3"), None);
        assert_eq!(final_of("Album.d/01 Song.legato-part"), None, "no tag in the name");
        assert!(is_part(Path::new("Album/01 Song.mp3.ab12.legato-part")));
        assert!(!is_part(Path::new("Album/01 Song.mp3")));
        // The census and the names both leave a part alone.
        assert!(super::super::names::safe_relative(&part_for("a.mp3", &tag)).is_err());
    }

    #[test]
    fn what_the_folder_holds_and_what_was_promised_are_taken_by_any_case() {
        let mut names = Names::holding(["Album/Song.mp3", "Other/a.mp3"]);
        assert_eq!(names.next("Album/SONG.mp3"), "Album/SONG (2).mp3", "held by the folder, case apart");
        assert_eq!(names.next("Album/song.MP3"), "Album/song (3).MP3", "and now by the promise");
        assert_eq!(names.next("New/Song.mp3"), "New/Song.mp3");
        // Asked again for the name the disk refused, the next one comes.
        assert_eq!(names.next("New/Song.mp3"), "New/Song (2).mp3");
    }
}
