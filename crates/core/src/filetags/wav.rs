//! WAV: the ID3 tag's chunk, and the same fields where an INFO block says them already; every other chunk (cue points,
//! broadcast data) and field where and as it was.

use super::{Changes, DAMAGED, Field, Splice, id3, numbered, read_at};
use crate::playfile;
use anyhow::{Result, ensure};
use std::borrow::Cow;
use std::io::{Read, Seek, SeekFrom};

/// An INFO block bigger than this isn't text: left as it is, not read.
const INFO_MAX: u64 = 1 << 20;
/// More chunks of tags than this: damaged.
const CHUNKS_MAX: usize = 1000;

/// A chunk that may hold tags. `whole`: its name, size and filler byte included.
struct Chunk {
    at: u64,
    whole: u64,
    length: u64,
    name: [u8; 4],
}

/// The file's `id3 ` and `LIST` chunks, those before a damaged one when there is one.
fn chunks<R: Read + Seek>(file: &mut R, end: u64, found: &mut Vec<Chunk>) -> Result<()> {
    let mut at = 12;
    while at + 8 <= end {
        let head = read_at(file, at, 8)?;
        let length = u64::from(u32::from_le_bytes([head[4], head[5], head[6], head[7]]));
        ensure!(at + 8 + length <= end, DAMAGED);
        // The last chunk's filler byte is sometimes missing.
        let whole = (8 + length + length % 2).min(end - at);
        let name = [head[0], head[1], head[2], head[3]];
        if name.eq_ignore_ascii_case(b"id3 ") || name == *b"LIST" {
            ensure!(found.len() < CHUNKS_MAX, DAMAGED);
            found.push(Chunk { at, whole, length, name });
        }
        at += whole;
    }
    Ok(())
}

/// One field of an INFO block: its name, its value up to the first zero, its bytes in the file.
struct Entry<'a> {
    name: [u8; 4],
    value: Cow<'a, [u8]>,
    raw: Cow<'a, [u8]>,
}

impl Entry<'_> {
    fn new(name: [u8; 4], value: Vec<u8>) -> Self {
        let mut raw = [&name[..], &(value.len() as u32 + 1).to_le_bytes(), &value, b"\0"].concat();
        raw.resize(raw.len() + raw.len() % 2, 0);
        Self { name, value: value.into(), raw: raw.into() }
    }

    fn field(&self) -> Option<Field> {
        Some(match &self.name {
            b"INAM" => Field::Title,
            b"IART" => Field::Artist,
            b"IPRD" => Field::Album,
            b"IGNR" => Field::Genre,
            b"ICRD" => Field::Year,
            b"IPRT" | b"ITRK" => Field::Track,
            b"IFRM" => Field::TrackTotal,
            _ => return None,
        })
    }
}

/// An INFO block's fields, and the zeros some programs end it with. None: no INFO block, or one not made of fields.
fn entries(list: &[u8]) -> Option<(Vec<Entry<'_>>, &[u8])> {
    let mut rest = list.strip_prefix(b"INFO")?;
    let mut entries = Vec::new();
    while rest.iter().any(|&byte| byte != 0) {
        let (name, after) = rest.split_first_chunk::<4>()?;
        let (length, after) = after.split_first_chunk::<4>()?;
        let length = u32::from_le_bytes(*length) as usize;
        let value = after.get(..length).filter(|_| name.iter().all(|byte| (b' '..=b'~').contains(byte)))?;
        let value = value.split(|&byte| byte == 0).next().unwrap_or_default();
        let (raw, next) = rest.split_at((8 + length + length % 2).min(rest.len()));
        entries.push(Entry { name: *name, value: value.into(), raw: raw.into() });
        rest = next;
    }
    Some((entries, rest))
}

/// What each field says. INFO names no encoding: the whole block decides, as any old text the app reads. Another code
/// page, or UTF-16: only plain letters are sure.
fn read(entries: &[Entry]) -> Vec<Option<String>> {
    let utf16 = |entry: &Entry| entry.value.starts_with(&[0xff, 0xfe]) || entry.value.starts_with(&[0xfe, 0xff]);
    let all = entries.iter().map(|entry| &entry.value[..]).collect::<Vec<_>>().join(&0);
    match playfile::decode(&all).filter(|_| !entries.iter().any(utf16)) {
        Some(text) => text.split('\0').map(|value| Some(value.to_string())).collect(),
        None => entries.iter().map(|entry| entry.value.is_ascii().then(|| String::from_utf8_lossy(&entry.value).into_owned())).collect(),
    }
}

/// What the file's INFO says, for what its ID3 tag doesn't. A damaged file or block says nothing.
pub(crate) fn info<R: Read + Seek>(file: &mut R) -> Vec<(Field, String)> {
    let mut found = Vec::new();
    if let Ok(size) = file.seek(SeekFrom::End(0)) {
        let _ = chunks(file, size, &mut found);
    }
    let mut said: Vec<(Field, String)> = Vec::new();
    let mut say = |field, value: &str| {
        let value = value.trim();
        if !value.is_empty() && said.iter().all(|(known, _)| *known != field) {
            said.push((field, value.to_string()));
        }
    };
    for chunk in found.iter().filter(|chunk| chunk.name == *b"LIST") {
        let Some(list) = info_block(file, chunk) else { continue };
        let Some((entries, _)) = entries(&list) else { continue };
        for (entry, value) in entries.iter().zip(read(&entries)) {
            match (entry.field(), value) {
                (Some(Field::Track), Some(value)) => {
                    let (number, total) = value.split_once('/').unwrap_or((&value, ""));
                    say(Field::Track, number);
                    say(Field::TrackTotal, total);
                }
                (Some(field), Some(value)) => say(field, &value),
                _ => {}
            }
        }
    }
    said
}

/// A LIST chunk's content when it is an INFO block of a believable size.
fn info_block<R: Read + Seek>(file: &mut R, chunk: &Chunk) -> Option<Vec<u8>> {
    if !(4..=INFO_MAX).contains(&chunk.length) || read_at(file, chunk.at + 8, 4).ok()? != b"INFO" {
        return None;
    }
    read_at(file, chunk.at + 8, chunk.length).ok()
}

/// The INFO block with the fields it already has changed: none is added, the others stay byte for byte. A value its
/// encoding can't hold is taken off, never written wrong. None: nothing to change.
fn edited_info(list: &[u8], changes: &Changes) -> Option<Vec<u8>> {
    let (mut entries, end) = entries(list)?;
    let utf8 = entries.iter().all(|entry| std::str::from_utf8(&entry.value).is_ok());
    let mut changed = false;
    let mut at = 0;
    let asked = |field| changes.of(field).is_some() || (field == Field::Track && changes.of(Field::TrackTotal).is_some());
    // Read again only after a change.
    let mut before = read(&entries);
    while at < entries.len() {
        if !entries[at].field().is_some_and(asked) {
            at += 1;
            continue;
        }
        let old = before[at].as_deref().unwrap_or_default().trim();
        let entry = &entries[at];
        let new = match entry.field() {
            Some(Field::Track) if old.contains('/') => {
                let (track, total) = (changes.of(Field::Track), changes.of(Field::TrackTotal));
                (track.is_some() || total.is_some()).then(|| numbered(old, track, total))
            }
            Some(field) => changes.of(field).map(|value| value.map(str::to_string)),
            None => None,
        };
        // Said already, the date's day and month kept with its year.
        let same = |new: &str| old == new || (entry.field() == Some(Field::Year) && old.starts_with(new));
        let Some(new) = new.filter(|new| !new.as_deref().is_some_and(same)) else {
            at += 1;
            continue;
        };
        changed = true;
        let name = entry.name;
        // Written twice: one says it from now on.
        let mut nth = 0;
        entries.retain(|entry| {
            nth += 1;
            nth <= at + 1 || entry.name != name
        });
        let mut wanted = read(&entries);
        let bytes = new.as_ref().and_then(|new| if utf8 { Some(new.clone().into_bytes()) } else { playfile::western_bytes(new) });
        if let Some(bytes) = bytes {
            let old = std::mem::replace(&mut entries[at], Entry::new(name, bytes));
            wanted[at] = new;
            // Every field reads as it should, the others too: a few letters can make the whole block pass for another code page.
            before = read(&entries);
            if before.iter().zip(&wanted).all(|(read, wanted)| wanted.is_none() || read == wanted) {
                at += 1;
                continue;
            }
            entries[at] = old;
        }
        entries.remove(at);
        before = read(&entries);
    }
    changed.then(|| [b"INFO", &entries.iter().map(|entry| &entry.raw[..]).collect::<Vec<_>>().concat()[..], end].concat())
}

pub(super) fn plan<R: Read + Seek>(file: &mut R, size: u64, changes: &Changes, has_tag: bool) -> Result<Vec<Splice>> {
    ensure!(size >= 12, DAMAGED);
    let head = read_at(file, 0, 12)?;
    ensure!(&head[..4] == b"RIFF" && &head[8..] == b"WAVE", DAMAGED);
    let riff = u64::from(u32::from_le_bytes([head[4], head[5], head[6], head[7]]));
    let end = riff + 8;
    // A recording cut short says no size.
    ensure!((12..=size).contains(&end), DAMAGED);
    let mut found = Vec::new();
    chunks(file, end, &mut found)?;
    let (lists, tags): (Vec<Chunk>, Vec<Chunk>) = found.into_iter().partition(|chunk| chunk.name == *b"LIST");
    ensure!(tags.len() == 1 || (tags.is_empty() && !has_tag), DAMAGED);
    let mut splices = Vec::new();
    for chunk in lists {
        if let Some(list) = info_block(file, &chunk).and_then(|list| edited_info(&list, changes)) {
            let mut bytes = [&b"LIST"[..], &u32::try_from(list.len())?.to_le_bytes(), &list].concat();
            bytes.resize(bytes.len() + bytes.len() % 2, 0);
            splices.push(Splice { at: chunk.at, length: chunk.whole, bytes });
        }
    }
    let (at, length, name, old) = match tags.first() {
        Some(tag) => (tag.at, tag.whole, tag.name, read_at(file, tag.at + 8, tag.length)?),
        None => (end, 0, *b"id3 ", Vec::new()),
    };
    let (old, filler) = old.split_at(id3::length(&old)?);
    ensure!(filler.iter().all(|&b| b == 0), DAMAGED);
    let tag = id3::edited(old, changes, false)?;
    let mut bytes = Vec::new();
    if !tag.is_empty() {
        // A chunk starts at an even place. A last INFO block rewritten has its filler byte.
        if at % 2 == 1 && splices.last().is_none_or(|info: &Splice| info.at + info.length != at) {
            bytes.push(0);
        }
        bytes.extend(name);
        bytes.extend((tag.len() as u32).to_le_bytes());
        bytes.extend(&tag);
        bytes.resize(bytes.len() + tag.len() % 2, 0);
    }
    splices.push(Splice { at, length, bytes });
    splices.sort_by_key(|splice| splice.at);
    let (gone, new) = splices.iter().fold((0, 0), |(gone, new), splice| (gone + splice.length, new + splice.bytes.len() as u64));
    let riff = u32::try_from(riff - gone + new)?;
    splices.insert(0, Splice { at: 4, length: 4, bytes: riff.to_le_bytes().to_vec() });
    Ok(splices)
}
