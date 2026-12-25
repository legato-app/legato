//! WAV: the ID3 tag's chunk, every other chunk (INFO, cue points, broadcast data) where and as it was.

use super::{Changes, DAMAGED, Splice, id3, read_at};
use anyhow::{Result, ensure};
use std::io::{Read, Seek};

pub(super) fn plan<R: Read + Seek>(file: &mut R, size: u64, changes: &Changes, has_tag: bool) -> Result<Vec<Splice>> {
    ensure!(size >= 12, DAMAGED);
    let head = read_at(file, 0, 12)?;
    ensure!(&head[..4] == b"RIFF" && &head[8..] == b"WAVE", DAMAGED);
    let riff = u64::from(u32::from_le_bytes([head[4], head[5], head[6], head[7]]));
    let end = riff + 8;
    // A recording cut short says no size.
    ensure!((12..=size).contains(&end), DAMAGED);
    let mut found = None;
    let mut at = 12;
    while at + 8 <= end {
        let chunk = read_at(file, at, 8)?;
        let length = u64::from(u32::from_le_bytes([chunk[4], chunk[5], chunk[6], chunk[7]]));
        ensure!(at + 8 + length <= end, DAMAGED);
        // The last chunk's filler byte is sometimes missing.
        let whole = (8 + length + length % 2).min(end - at);
        if chunk[..4].eq_ignore_ascii_case(b"id3 ") {
            ensure!(found.is_none(), DAMAGED);
            found = Some((at, whole, [chunk[0], chunk[1], chunk[2], chunk[3]], read_at(file, at + 8, length)?));
        }
        at += whole;
    }
    ensure!(found.is_some() || !has_tag, DAMAGED);
    let (at, length, name, old) = found.unwrap_or((end, 0, *b"id3 ", Vec::new()));
    let (old, filler) = old.split_at(id3::length(&old)?);
    ensure!(filler.iter().all(|&b| b == 0), DAMAGED);
    let tag = id3::edited(old, changes, false)?;
    let mut bytes = Vec::new();
    if !tag.is_empty() {
        // A chunk starts at an even place.
        if at % 2 == 1 {
            bytes.push(0);
        }
        bytes.extend(name);
        bytes.extend((tag.len() as u32).to_le_bytes());
        bytes.extend(&tag);
        bytes.resize(bytes.len() + tag.len() % 2, 0);
    }
    let riff = u32::try_from(riff - length + bytes.len() as u64)?;
    Ok(vec![Splice { at: 4, length: 4, bytes: riff.to_le_bytes().to_vec() }, Splice { at, length, bytes }])
}
