//! Vorbis comments: `KEY=value` entries, in a FLAC's metadata blocks here, in an Ogg's second packet (`ogg`).

use super::{Changes, Cover, DAMAGED, Field, ROOM, ROOM_KEPT, Splice, TAG_MAX, id3, numbered, read_at};
use anyhow::{Result, ensure};
use base64::{Engine, engine::general_purpose::STANDARD};
use lofty::picture::{MimeType, Picture, PictureInformation, PictureType};
use std::io::{Read, Seek};

const PADDING: u8 = 1;
const COMMENTS: u8 = 4;
const PICTURE: u8 = 6;
/// The picture type of a front cover.
const FRONT: u32 = 3;
const PICTURE_KEY: &str = "METADATA_BLOCK_PICTURE";

/// Each field's names, the one a new entry takes first. The others hold the same thing, written by other programs.
const NAMES: [(Field, &[&str]); 9] = [
    (Field::Title, &["TITLE"]),
    (Field::Artist, &["ARTIST"]),
    (Field::Album, &["ALBUM"]),
    (Field::AlbumArtist, &["ALBUMARTIST", "ALBUM ARTIST"]),
    (Field::Genre, &["GENRE"]),
    (Field::Year, &["DATE", "YEAR"]),
    (Field::Disc, &["DISCNUMBER"]),
    (Field::Tempo, &["BPM"]),
    (Field::Key, &["INITIALKEY", "KEY"]),
];

#[derive(Default)]
pub(super) struct Comments {
    vendor: Vec<u8>,
    entries: Vec<Vec<u8>>,
    /// What follows the last entry: Vorbis' closing bit, data other programs keep in an Opus file.
    rest: Vec<u8>,
}

/// An entry's name and value; one without `=` has no name.
fn parts(entry: &[u8]) -> (&[u8], &[u8]) {
    entry.iter().position(|&b| b == b'=').map_or((&[], entry), |at| (&entry[..at], &entry[at + 1..]))
}

fn is(entry: &[u8], name: &str) -> bool {
    parts(entry).0.eq_ignore_ascii_case(name.as_bytes())
}

fn sized(bytes: &mut &[u8]) -> Result<Vec<u8>> {
    let length = number(bytes)?;
    ensure!(length <= bytes.len(), DAMAGED);
    let (taken, rest) = bytes.split_at(length);
    *bytes = rest;
    Ok(taken.to_vec())
}

fn number(bytes: &mut &[u8]) -> Result<usize> {
    let (taken, rest) = bytes.split_first_chunk::<4>().ok_or_else(|| anyhow::anyhow!(DAMAGED))?;
    *bytes = rest;
    Ok(u32::from_le_bytes(*taken) as usize)
}

impl Comments {
    pub(super) fn read(mut bytes: &[u8]) -> Result<Comments> {
        let vendor = sized(&mut bytes)?;
        let mut entries = Vec::new();
        for _ in 0..number(&mut bytes)? {
            entries.push(sized(&mut bytes)?);
        }
        Ok(Comments { vendor, entries, rest: bytes.to_vec() })
    }

    pub(super) fn bytes(&self) -> Vec<u8> {
        let length = |n: usize| (n as u32).to_le_bytes();
        let mut out = [&length(self.vendor.len())[..], &self.vendor, &length(self.entries.len())].concat();
        for entry in &self.entries {
            out.extend(length(entry.len()));
            out.extend(entry);
        }
        out.extend(&self.rest);
        out
    }

    /// Under each of these names that is there, one entry with the value; none of them there: a new one, under the first.
    fn set(&mut self, names: &[&str], value: Option<&str>) {
        let mut set = false;
        for name in names {
            let Some(at) = self.entries.iter().position(|e| is(e, name)) else { continue };
            let written = value.map(|v| [parts(&self.entries[at]).0, b"=", v.as_bytes()].concat());
            self.entries.retain(|e| !is(e, name));
            if let Some(entry) = written {
                self.entries.insert(at, entry);
                set = true;
            }
        }
        if let Some(value) = value.filter(|_| !set) {
            self.entries.push(format!("{}={value}", names[0]).into_bytes());
        }
    }

    fn change(&mut self, changes: &Changes) {
        for (field, names) in NAMES {
            if let Some(value) = changes.of(field) {
                // "1/2", a disc and its total in one entry: the total stays.
                let disc = self.entries.iter().find(|e| field == Field::Disc && is(e, names[0])).map(|e| String::from_utf8_lossy(parts(e).1).into_owned());
                match disc.filter(|d| d.contains('/')) {
                    Some(old) => self.set(names, numbered(&old, Some(value), None).as_deref()),
                    None => self.set(names, value),
                }
            }
        }
        // YEAR alone is not where players look, this app among them.
        if let Some(Some(year)) = changes.of(Field::Year)
            && !self.entries.iter().any(|e| is(e, "DATE"))
        {
            self.set(&["DATE"], Some(year));
        }
        self.set_track(changes.of(Field::Track), changes.of(Field::TrackTotal));
        if let Some(value) = changes.of(Field::Lyrics) {
            // The one the app shows; another one (the plain text beside a timed one) stays.
            let name = if !self.entries.iter().any(|e| is(e, "LYRICS")) && self.entries.iter().any(|e| is(e, "UNSYNCEDLYRICS")) { "UNSYNCEDLYRICS" } else { "LYRICS" };
            self.set(&[name], value);
        }
    }

    fn set_track(&mut self, number: Option<Option<&str>>, total: Option<Option<&str>>) {
        const TOTALS: [&str; 2] = ["TRACKTOTAL", "TOTALTRACKS"];
        let old = self.entries.iter().find(|e| is(e, "TRACKNUMBER")).map(|e| String::from_utf8_lossy(parts(e).1).into_owned());
        let has_total = self.entries.iter().any(|e| TOTALS.iter().any(|t| is(e, t)));
        // "3/12" in one entry stays one.
        if let Some(old) = old.filter(|o| o.contains('/')) {
            if number.is_some() || total.is_some() {
                self.set(&["TRACKNUMBER"], numbered(&old, number, total).as_deref());
            }
            if let Some(total) = total.filter(|_| has_total) {
                self.set(&TOTALS, total);
            }
            return;
        }
        if let Some(number) = number {
            self.set(&["TRACKNUMBER"], number);
        }
        if let Some(total) = total {
            self.set(&TOTALS, total);
        }
    }

    /// Where each picture kept as an entry is, and its type.
    fn pictures(&self) -> Vec<(usize, u32)> {
        let kind = |entry: &[u8]| {
            if is(entry, PICTURE_KEY) { Some(picture_type(&STANDARD.decode(parts(entry).1).unwrap_or_default())) } else { is(entry, "COVERART").then_some(0) }
        };
        self.entries.iter().enumerate().filter_map(|(at, e)| Some((at, kind(e)?))).collect()
    }

    /// An Ogg's changes, its cover among them.
    pub(super) fn change_all(&mut self, changes: &Changes) {
        self.change(changes);
        let Some(cover) = &changes.cover else { return };
        let pictures = self.pictures();
        let front = pictures.iter().find(|(_, kind)| *kind == FRONT);
        match cover {
            Some(cover) => {
                let entry = picture_entry(cover);
                match front {
                    Some((at, _)) => self.entries[*at] = entry,
                    // Before the others: many players show the first picture, whatever its kind.
                    None => self.entries.insert(pictures.first().map_or(self.entries.len(), |(at, _)| *at), entry),
                }
            }
            None => {
                if let Some((at, _)) = front.or(pictures.first()) {
                    self.entries.remove(*at);
                }
            }
        }
    }
}

fn picture_type(block: &[u8]) -> u32 {
    block.first_chunk::<4>().map_or(0, |kind| u32::from_be_bytes(*kind))
}

fn flac_picture(cover: &Cover, encoded: bool) -> Vec<u8> {
    let picture = Picture::unchecked(cover.bytes.clone()).pic_type(PictureType::CoverFront).mime_type(MimeType::from_str(cover.mime)).build();
    // Its size in pixels, where it can be read (PNG, JPEG).
    picture.as_flac_bytes(PictureInformation::from_picture(&picture).unwrap_or_default(), encoded)
}

fn picture_entry(cover: &Cover) -> Vec<u8> {
    [PICTURE_KEY.as_bytes(), b"=", &flac_picture(cover, true)].concat()
}

/// A FLAC: its comments and its cover among its metadata blocks, every other block as it is.
pub(super) fn plan_flac<R: Read + Seek>(file: &mut R, size: u64, changes: &Changes) -> Result<Vec<Splice>> {
    // An ID3 tag some programs put first stays there.
    let marker = id3::opening_tag(file, size)?.map_or(0, |tag| tag.len() as u64);
    ensure!(read_at(file, marker, 4)? == b"fLaC", DAMAGED);
    let start = marker + 4;
    let (mut at, mut blocks) = (start, Vec::new());
    loop {
        let head = read_at(file, at, 4)?;
        let length = u64::from(u32::from_be_bytes([0, head[1], head[2], head[3]]));
        let kind = head[0] & 0x7f;
        if kind == PADDING {
            ensure!(at + 4 + length <= size, DAMAGED);
        } else {
            blocks.push((kind, read_at(file, at + 4, length)?));
        }
        at += 4 + length;
        ensure!(at - start <= TAG_MAX, DAMAGED);
        if head[0] & 0x80 != 0 {
            break;
        }
    }
    // A block whose size lies (a picture over 16 MB) would have led elsewhere than to the sound.
    if at < size {
        ensure!(size - at >= 2 && matches!(read_at(file, at, 2)?[..], [0xff, 0xf8 | 0xf9]), DAMAGED);
    }
    let found = blocks.iter().position(|(kind, _)| *kind == COMMENTS);
    let mut comments = found.map_or_else(|| Ok(Comments::default()), |i| Comments::read(&blocks[i].1))?;
    comments.change(changes);
    let (mut cut, mut added) = (None, None);
    if let Some(cover) = &changes.cover {
        let entries = comments.pictures();
        let pictures: Vec<(usize, u32)> = blocks.iter().enumerate().filter(|(_, (kind, _))| *kind == PICTURE).map(|(i, (_, body))| (i, picture_type(body))).collect();
        let front = |list: &[(usize, u32)]| list.iter().find(|(_, kind)| *kind == FRONT).map(|(i, _)| *i);
        match (cover, front(&entries), front(&pictures)) {
            (Some(cover), Some(entry), _) => comments.entries[entry] = picture_entry(cover),
            (Some(cover), None, Some(block)) => blocks[block].1 = flac_picture(cover, false),
            (Some(cover), None, None) => added = Some((PICTURE, flac_picture(cover, false))),
            (None, Some(entry), _) => drop(comments.entries.remove(entry)),
            (None, None, Some(block)) => cut = Some(block),
            (None, None, None) => match (entries.first(), pictures.first()) {
                (Some((entry, _)), _) => drop(comments.entries.remove(*entry)),
                (None, block) => cut = block.map(|(i, _)| *i),
            },
        }
    }
    match found {
        Some(i) => blocks[i].1 = comments.bytes(),
        None if comments.entries.is_empty() => {}
        None => blocks.push((COMMENTS, comments.bytes())),
    }
    if let Some(block) = cut {
        blocks.remove(block);
    }
    if let Some(picture) = added {
        let first = blocks.iter().position(|(kind, _)| *kind == PICTURE).unwrap_or(blocks.len());
        blocks.insert(first, picture);
    }
    let used: usize = blocks.iter().map(|(_, body)| 4 + body.len()).sum();
    // The room after them grows or shrinks so the sound stays where it is, when it can.
    match ((at - start) as usize).checked_sub(used) {
        Some(0) => {}
        Some(left) if (4..=ROOM_KEPT).contains(&left) => blocks.push((PADDING, vec![0; left - 4])),
        _ => blocks.push((PADDING, vec![0; ROOM])),
    }
    let last = blocks.len() - 1;
    let mut bytes = Vec::new();
    for (i, (kind, body)) in blocks.iter().enumerate() {
        ensure!(body.len() < 1 << 24, "This is too big for a FLAC file's tags");
        bytes.push(kind | if i == last { 0x80 } else { 0 });
        bytes.extend(&(body.len() as u32).to_be_bytes()[1..]);
        bytes.extend(body);
    }
    Ok(vec![Splice { at: start, length: at - start, bytes }])
}
