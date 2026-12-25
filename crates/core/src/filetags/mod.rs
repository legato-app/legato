//! The fields Edit song info and the lyrics change in a song's own file, and nothing else: each format's tag is taken
//! apart into its raw fields, the ones asked for are replaced, every other one goes back byte for byte, whatever wrote it
//! (lofty's own writer drops or rewrites what it doesn't know). A tag that can't be read to its last byte is refused,
//! never guessed. The editors only plan (`Splice`); `local::rewrite` applies the plan to a copy.

mod id3;
mod mp4;
mod ogg;
mod vorbis;
pub(crate) mod wav;
#[cfg(test)]
pub(crate) mod tests;

use anyhow::{Result, bail, ensure};
use lofty::file::FileType;
use std::io::{Read, Seek, SeekFrom, Write};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum Field {
    Title,
    Artist,
    Album,
    AlbumArtist,
    Genre,
    Year,
    Track,
    TrackTotal,
    Disc,
    Tempo,
    Key,
    Lyrics,
}

/// A new front cover, its kind known.
pub(crate) struct Cover {
    pub bytes: Vec<u8>,
    pub mime: &'static str,
}

/// What changes in a file. A field's None = taken off.
#[derive(Default)]
pub(crate) struct Changes {
    pub fields: Vec<(Field, Option<String>)>,
    /// None = as it is, Some(None) = the cover shown (the front one, else the first) taken off.
    pub cover: Option<Option<Cover>>,
}

/// `length` bytes at `at` in the file as it is, replaced by `bytes`.
#[derive(Debug)]
pub(crate) struct Splice {
    pub at: u64,
    pub length: u64,
    pub bytes: Vec<u8>,
}

/// Said when a tag isn't what its format allows: nothing is written.
pub(crate) const DAMAGED: &str = "This file's tags are damaged or of a kind Legato can't edit without losing some of them";

const MISWRITTEN: &str = "The edited file didn't read back as written: the original is left as it was";

/// The biggest tag held in memory (covers included).
const TAG_MAX: u64 = 256 << 20;
/// Room left after a tag that grew, for the next edit. Room kept from a tag that shrank, at most.
const ROOM: usize = 1024;
const ROOM_KEPT: usize = 64 * 1024;
/// Read at once when two files are compared.
const BLOCK: usize = 64 * 1024;

/// The empty room that follows a tag of `used` bytes that had `available`: the file keeps its size when it can.
fn room(used: usize, available: usize) -> usize {
    available.checked_sub(used).filter(|&left| left <= ROOM_KEPT).unwrap_or(ROOM)
}

/// The changes as splices, in file order, those that would write what is already there left out. `has_tag`: the reader found the format's main tag, so the editor must too.
pub(crate) fn plan<R: Read + Seek>(file: &mut R, kind: FileType, changes: &Changes, has_tag: bool) -> Result<Vec<Splice>> {
    let size = file.seek(SeekFrom::End(0))?;
    file.rewind()?;
    let splices = match kind {
        FileType::Mpeg | FileType::Aac => id3::plan(file, size, changes, has_tag),
        FileType::Wav => wav::plan(file, size, changes, has_tag),
        FileType::Flac => vorbis::plan_flac(file, size, changes),
        FileType::Vorbis | FileType::Opus | FileType::Speex => ogg::plan(file, size, changes),
        FileType::Mp4 => mp4::plan(file, size, changes, has_tag),
        _ => bail!("Tags can't be edited in this kind of file"),
    }?;
    let mut changed = Vec::new();
    for splice in splices {
        if splice.length != splice.bytes.len() as u64 || read_at(file, splice.at, splice.length)? != splice.bytes {
            changed.push(splice);
        }
    }
    Ok(changed)
}

/// The original with its splices applied, written from the first one on: `copy` holds the original's bytes already. Leaves
/// `copy` at its new end.
pub(crate) fn apply<R: Read + Seek, W: Write + Seek>(original: &mut R, copy: &mut W, splices: &[Splice]) -> Result<()> {
    let Some(first) = splices.first() else { return Ok(()) };
    let mut at = first.at;
    copy.seek(SeekFrom::Start(at))?;
    for splice in splices {
        ensure!(splice.at >= at, DAMAGED);
        original.seek(SeekFrom::Start(at))?;
        ensure!(std::io::copy(&mut original.by_ref().take(splice.at - at), copy)? == splice.at - at, DAMAGED);
        copy.write_all(&splice.bytes)?;
        at = splice.at + splice.length;
    }
    original.seek(SeekFrom::Start(at))?;
    std::io::copy(original, copy)?;
    Ok(())
}

/// Reads the copy back from the disk before it takes the original's place: every byte outside the splices, the sound first
/// of all, is the original's, the splices are as planned, and the tags read to their end once more.
pub(crate) fn prove<R: Read + Seek>(original: &mut R, copy: &mut R, splices: &[Splice], kind: FileType) -> Result<()> {
    let size = original.seek(SeekFrom::End(0))?;
    original.rewind()?;
    copy.rewind()?;
    let mut at = 0;
    for splice in splices {
        ensure!(same(original, copy, splice.at - at)?, MISWRITTEN);
        ensure!(same(&mut &splice.bytes[..], copy, splice.bytes.len() as u64)?, MISWRITTEN);
        at = splice.at + splice.length;
        original.seek(SeekFrom::Start(at))?;
    }
    ensure!(same(original, copy, size - at)? && copy.read(&mut [0])? == 0, MISWRITTEN);
    ensure!(plan(copy, kind, &Changes::default(), false)?.is_empty(), DAMAGED);
    Ok(())
}

/// Whether the next `length` bytes of both are the same.
fn same(one: &mut impl Read, other: &mut impl Read, mut length: u64) -> Result<bool> {
    let mut left = vec![0; length.min(BLOCK as u64) as usize];
    let mut right = left.clone();
    while length > 0 {
        let block = length.min(BLOCK as u64) as usize;
        one.read_exact(&mut left[..block])?;
        other.read_exact(&mut right[..block])?;
        if left[..block] != right[..block] {
            return Ok(false);
        }
        length -= block as u64;
    }
    Ok(true)
}

fn read_at<R: Read + Seek>(file: &mut R, at: u64, length: u64) -> Result<Vec<u8>> {
    ensure!(length <= TAG_MAX, DAMAGED);
    file.seek(SeekFrom::Start(at))?;
    let mut bytes = Vec::new();
    ensure!(file.by_ref().take(length).read_to_end(&mut bytes)? as u64 == length, DAMAGED);
    Ok(bytes)
}

/// "3/12" (a number and its total in one field) with one of the two changed. None = nothing left.
fn numbered(old: &str, number: Option<Option<&str>>, total: Option<Option<&str>>) -> Option<String> {
    let (old_number, old_total) = old.split_once('/').unwrap_or((old, ""));
    let number = number.unwrap_or(Some(old_number)).unwrap_or("");
    let total = total.unwrap_or(Some(old_total)).unwrap_or("");
    match (number, total) {
        ("", "") => None,
        (_, "") => Some(number.to_string()),
        ("", _) => Some(format!("0/{total}")),
        _ => Some(format!("{number}/{total}")),
    }
}

impl Changes {
    /// The change asked of a field: None = left alone, Some(None) = taken off.
    pub(crate) fn of(&self, field: Field) -> Option<Option<&str>> {
        self.fields.iter().find(|(f, _)| *f == field).map(|(_, value)| value.as_deref())
    }
}
