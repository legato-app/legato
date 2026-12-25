//! MP4 (M4A, M4B): the atoms of `moov/udta/meta/ilst`, the rest of the file as it is but for the places in it that move.

use super::{Changes, Cover, DAMAGED, Field, ROOM, ROOM_KEPT, Splice, read_at};
use crate::chapters::header;
use anyhow::{Result, bail, ensure};
use std::io::{Read, Seek, SeekFrom};

type Name = [u8; 4];
const TEXT: u32 = 1;
const INTEGER: u32 = 21;
const ITUNES: &[u8] = b"com.apple.iTunes";

/// A box, its header included.
struct Atom {
    name: Name,
    bytes: Vec<u8>,
}

fn atom(name: Name, body: &[u8]) -> Result<Atom> {
    let length = u32::try_from(body.len() + 8)?;
    Ok(Atom { name, bytes: [&length.to_be_bytes()[..], &name, body].concat() })
}

impl Atom {
    fn body(&self) -> &[u8] {
        &self.bytes[if self.bytes[..4] == [0, 0, 0, 1] { 16 } else { 8 }..]
    }
}

/// The boxes end to end in `body`, and the few zeros that may close them.
fn split(mut body: &[u8]) -> Result<(Vec<Atom>, &[u8])> {
    let mut atoms = Vec::new();
    while body.len() >= 8 {
        let name = [body[4], body[5], body[6], body[7]];
        let length = match u32::from_be_bytes([body[0], body[1], body[2], body[3]]) {
            1 if body.len() >= 16 => u64::from_be_bytes([body[8], body[9], body[10], body[11], body[12], body[13], body[14], body[15]]),
            n => u64::from(n),
        };
        let smallest = if body[..4] == [0, 0, 0, 1] { 16 } else { 8 };
        ensure!((smallest..=body.len() as u64).contains(&length), DAMAGED);
        let (taken, rest) = body.split_at(length as usize);
        atoms.push(Atom { name, bytes: taken.to_vec() });
        body = rest;
    }
    ensure!(body.iter().all(|&b| b == 0), DAMAGED);
    Ok((atoms, body))
}

fn joined(atoms: &[Atom]) -> Vec<u8> {
    atoms.iter().flat_map(|a| &a.bytes).copied().collect()
}

pub(super) fn plan<R: Read + Seek>(file: &mut R, size: u64, changes: &Changes, has_tag: bool) -> Result<Vec<Splice>> {
    let mut at = 0;
    let (start, moov) = loop {
        file.seek(SeekFrom::Start(at))?;
        let (name, body) = header(file, size.saturating_sub(at)).ok_or_else(|| anyhow::anyhow!(DAMAGED))?;
        let length = file.stream_position()? - at + body;
        if &name == b"moov" {
            break (at, read_at(file, at, length)?);
        }
        at += length;
    };
    let end = start + moov.len() as u64;
    let moov = Atom { name: *b"moov", bytes: moov };
    let (mut atoms, tail) = split(moov.body())?;
    let holds = |a: &Atom| a.name == *b"udta" && split(a.body()).is_ok_and(|(inner, _)| inner.iter().any(|a| a.name == *b"meta"));
    let place = atoms.iter().position(holds).or_else(|| atoms.iter().position(|a| a.name == *b"udta"));
    let udta = with_udta(place.map_or(&[], |i| atoms[i].body()), changes, has_tag)?;
    put(&mut atoms, place, atom(*b"udta", &udta)?);
    let mut body = joined(&atoms);
    body.extend(tail);
    let moved = body.len() as i64 + 8 - moov.bytes.len() as i64;
    if moved != 0 {
        // A file in fragments has its places written all over: only an edit that fits in the room it has.
        ensure!(atoms.iter().all(|a| a.name != *b"mvex"), "This file is made of fragments: its tags can't be edited safely");
        move_places(&mut body, &[b"trak", b"mdia", b"minf", b"stbl"], end, moved)?;
    }
    Ok(vec![Splice { at: start, length: moov.bytes.len() as u64, bytes: atom(*b"moov", &body)?.bytes }])
}

fn put(atoms: &mut Vec<Atom>, place: Option<usize>, new: Atom) {
    match place {
        Some(i) => atoms[i] = new,
        None => atoms.push(new),
    }
}

fn with_udta(udta: &[u8], changes: &Changes, has_tag: bool) -> Result<Vec<u8>> {
    let (mut atoms, tail) = split(udta)?;
    let place = atoms.iter().position(|a| a.name == *b"meta");
    let meta = match place {
        Some(i) => with_meta(atoms[i].body(), changes, has_tag)?,
        None => {
            ensure!(!has_tag, DAMAGED);
            let handler = atom(*b"hdlr", b"\0\0\0\0\0\0\0\0mdirappl\0\0\0\0\0\0\0\0\0")?;
            with_meta(&[&[0; 4][..], &handler.bytes].concat(), changes, false)?
        }
    };
    put(&mut atoms, place, atom(*b"meta", &meta)?);
    let mut out = joined(&atoms);
    out.extend(tail);
    Ok(out)
}

fn with_meta(meta: &[u8], changes: &Changes, has_tag: bool) -> Result<Vec<u8>> {
    // QuickTime's has no version before its boxes.
    let version = if meta.get(4..8) == Some(b"hdlr") { 0 } else { 4 };
    ensure!(meta.len() >= version, DAMAGED);
    let (mut atoms, tail) = split(&meta[version..])?;
    // Another program's kind of data.
    ensure!(atoms.iter().all(|a| a.name != *b"hdlr" || a.body().get(8..12) == Some(b"mdir")), DAMAGED);
    let place = atoms.iter().position(|a| a.name == *b"ilst");
    ensure!(place.is_some() || !has_tag, DAMAGED);
    let (mut items, end) = split(place.map_or(&[], |i| atoms[i].body()))?;
    ensure!(end.is_empty(), DAMAGED);
    change(&mut items, changes)?;
    let list = atom(*b"ilst", &joined(&items))?;
    let used = list.bytes.len();
    let place = place.unwrap_or(atoms.len());
    let mut available = atoms.get(place).map_or(0, |a| a.bytes.len());
    if atoms.get(place + 1).is_some_and(|a| a.name == *b"free") {
        available += atoms.remove(place + 1).bytes.len();
    }
    let old = (place < atoms.len()).then_some(place);
    put(&mut atoms, old, list);
    match available.checked_sub(used) {
        Some(0) => {}
        Some(left) if (8..=ROOM_KEPT).contains(&left) => atoms.insert(place + 1, atom(*b"free", &vec![0; left - 8])?),
        _ => atoms.insert(place + 1, atom(*b"free", &[0; ROOM])?),
    }
    Ok([&meta[..version], &joined(&atoms), tail].concat())
}

/// The places of the sound (and of a book's chapter titles) after `end` in the file, moved by as much as the tags grew.
/// `path`: the boxes that lead to them from here. No deeper: a made-up file could go down until the stack is full.
fn move_places(body: &mut [u8], path: &[&Name], end: u64, moved: i64) -> Result<()> {
    let mut at = 0;
    while body.len() - at >= 8 {
        let length = u32::from_be_bytes([body[at], body[at + 1], body[at + 2], body[at + 3]]) as usize;
        if length == 0 {
            // Zeros close a list. Anything else after them could hold places left behind.
            ensure!(body[at..].iter().all(|&b| b == 0), DAMAGED);
            break;
        }
        // One with a long header could hold places we'd get wrong.
        ensure!(length >= 8 && length <= body.len() - at, DAMAGED);
        let name = [body[at + 4], body[at + 5], body[at + 6], body[at + 7]];
        let inner = &mut body[at + 8..at + length];
        match (path.split_first(), &name) {
            (Some((next, path)), name) if *next == name => move_places(inner, path, end, moved)?,
            // Protected sound: places of another kind.
            (None, b"saio") => bail!(DAMAGED),
            (None, b"stco") => move_table(inner, 4, end, moved)?,
            (None, b"co64") => move_table(inner, 8, end, moved)?,
            _ => {}
        }
        at += length;
    }
    Ok(())
}

/// A table of places, each `width` bytes long.
fn move_table(table: &mut [u8], width: usize, end: u64, moved: i64) -> Result<()> {
    ensure!(table.len() >= 8, DAMAGED);
    let count = u32::from_be_bytes([table[4], table[5], table[6], table[7]]) as usize;
    let places = &mut table[8..];
    ensure!(count <= places.len() / width, DAMAGED);
    for entry in places[..count * width].chunks_exact_mut(width) {
        let place = entry.iter().fold(0u64, |n, &b| n << 8 | u64::from(b));
        if place >= end {
            let place = place.checked_add_signed(moved).filter(|p| width == 8 || *p <= u64::from(u32::MAX));
            let place = place.ok_or_else(|| anyhow::anyhow!(DAMAGED))?;
            entry.copy_from_slice(&place.to_be_bytes()[8 - width..]);
        }
    }
    Ok(())
}

fn data(kind: u32, value: &[u8]) -> Result<Atom> {
    atom(*b"data", &[&kind.to_be_bytes()[..], &[0; 4], value].concat())
}

/// The first of these items becomes `new` and the others go; none there: added at the end.
fn set(items: &mut Vec<Atom>, which: impl Fn(&Atom) -> bool, new: Option<Atom>) {
    let at = items.iter().position(&which).unwrap_or(items.len());
    items.retain(|a| !which(a));
    if let Some(new) = new {
        items.insert(at, new);
    }
}

fn named(name: Name) -> impl Fn(&Atom) -> bool {
    move |a| a.name == name
}

/// iTunes' free items (`----`), by their name.
fn free(name: &'static str) -> impl Fn(&Atom) -> bool {
    move |a| {
        let Ok((parts, _)) = (if a.name == *b"----" { split(a.body()) } else { return false }) else { return false };
        let part = |kind: Name| parts.iter().find(|p| p.name == kind).and_then(|p| p.body().get(4..));
        part(*b"mean") == Some(ITUNES) && part(*b"name") == Some(name.as_bytes())
    }
}

fn free_item(name: &str, value: &str) -> Result<Atom> {
    let parts = [atom(*b"mean", &[&[0; 4], ITUNES].concat())?, atom(*b"name", &[&[0; 4], name.as_bytes()].concat())?, data(TEXT, value.as_bytes())?];
    atom(*b"----", &joined(&parts))
}

fn change(items: &mut Vec<Atom>, changes: &Changes) -> Result<()> {
    for (field, name) in [
        (Field::Title, *b"\xa9nam"),
        (Field::Artist, *b"\xa9ART"),
        (Field::Album, *b"\xa9alb"),
        (Field::AlbumArtist, *b"aART"),
        (Field::Genre, *b"\xa9gen"),
        (Field::Year, *b"\xa9day"),
        (Field::Lyrics, *b"\xa9lyr"),
    ] {
        if let Some(value) = changes.of(field) {
            let new = value.map(|v| atom(name, &data(TEXT, v.as_bytes())?.bytes)).transpose()?;
            set(items, named(name), new);
            if field == Field::Genre {
                // The same, as a number of an old list.
                items.retain(|a| a.name != *b"gnre");
            }
        }
    }
    if let Some(value) = changes.of(Field::Tempo) {
        let whole = value.map(|v| atom(*b"tmpo", &data(INTEGER, &v.parse::<u16>()?.to_be_bytes())?.bytes)).transpose()?;
        set(items, named(*b"tmpo"), whole);
        if items.iter().any(free("BPM")) {
            set(items, free("BPM"), value.map(|v| free_item("BPM", v)).transpose()?);
        }
    }
    if let Some(value) = changes.of(Field::Key) {
        set(items, free("initialkey"), value.map(|v| free_item("initialkey", v)).transpose()?);
    }
    set_numbers(items, *b"trkn", 8, changes.of(Field::Track), changes.of(Field::TrackTotal))?;
    set_numbers(items, *b"disk", 6, changes.of(Field::Disc), None)?;
    match &changes.cover {
        None => Ok(()),
        Some(cover) => set_cover(items, cover.as_ref()),
    }
}

/// A number and its total, two bytes each after two empty ones.
fn set_numbers(items: &mut Vec<Atom>, name: Name, length: usize, number: Option<Option<&str>>, total: Option<Option<&str>>) -> Result<()> {
    if number.is_none() && total.is_none() {
        return Ok(());
    }
    let mut value = vec![0; length];
    if let Some(item) = items.iter().find(|a| a.name == name)
        && let (parts, _) = split(item.body())?
        && let Some(old) = parts.iter().find(|p| p.name == *b"data").and_then(|p| p.body().get(8..))
    {
        value = old.to_vec();
        value.resize(old.len().max(6), 0);
    }
    for (at, asked) in [(2, number), (4, total)] {
        if let Some(asked) = asked {
            value[at..at + 2].copy_from_slice(&asked.map_or(Ok(0), str::parse::<u16>)?.to_be_bytes());
        }
    }
    let new = if value[2..6] == [0; 4] { None } else { Some(atom(name, &data(0, &value)?.bytes)?) };
    set(items, named(name), new);
    Ok(())
}

/// The first picture is the cover: this format doesn't say which is the front.
fn set_cover(items: &mut Vec<Atom>, cover: Option<&Cover>) -> Result<()> {
    let picture = match cover {
        None => None,
        Some(cover) => {
            let kind = match cover.mime {
                "image/png" => 14,
                "image/jpeg" => 13,
                "image/gif" => 12,
                _ => 0,
            };
            Some(data(kind, &cover.bytes)?)
        }
    };
    let Some(at) = items.iter().position(|a| a.name == *b"covr") else {
        if let Some(picture) = picture {
            items.push(atom(*b"covr", &picture.bytes)?);
        }
        return Ok(());
    };
    let (mut pictures, _) = split(items[at].body())?;
    set_first(&mut pictures, picture);
    if pictures.is_empty() {
        items.remove(at);
    } else {
        items[at] = atom(*b"covr", &joined(&pictures))?;
    }
    Ok(())
}

fn set_first(pictures: &mut Vec<Atom>, new: Option<Atom>) {
    let at = pictures.iter().position(|a| a.name == *b"data");
    match (at, new) {
        (Some(at), Some(new)) => pictures[at] = new,
        (Some(at), None) => drop(pictures.remove(at)),
        (None, Some(new)) => pictures.push(new),
        (None, None) => {}
    }
}
