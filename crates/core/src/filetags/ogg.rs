//! Ogg (Vorbis, Opus, Speex): the comments are the stream's second packet, laid in pages of their own before the sound.

use super::{Changes, DAMAGED, Splice, TAG_MAX, read_at, vorbis::Comments};
use anyhow::{Result, bail, ensure};
use std::io::{Read, Seek};

const HEAD: u64 = 27;
/// Most segments of a page, most bytes of a segment.
const SEGMENTS: usize = 255;
const CONTINUED: u8 = 1;
/// The page that opens a stream.
const FIRST: u8 = 2;

struct Page {
    /// Header, segment table and content.
    bytes: Vec<u8>,
    serial: u32,
    sequence: u32,
    segments: usize,
}

fn page<R: Read + Seek>(file: &mut R, at: u64) -> Result<Page> {
    let head = read_at(file, at, HEAD)?;
    ensure!(head.starts_with(b"OggS\0"), DAMAGED);
    let segments = usize::from(head[26]);
    let content: u64 = read_at(file, at + HEAD, segments as u64)?.iter().map(|&s| u64::from(s)).sum();
    let number = |i: usize| u32::from_le_bytes([head[i], head[i + 1], head[i + 2], head[i + 3]]);
    Ok(Page { bytes: read_at(file, at, HEAD + segments as u64 + content)?, serial: number(14), sequence: number(18), segments })
}

const CHECKSUMS: [u32; 256] = {
    let mut table = [0; 256];
    let mut i = 0;
    while i < 256 {
        let (mut sum, mut bit) = ((i as u32) << 24, 0);
        while bit < 8 {
            sum = (sum << 1) ^ if sum & 0x8000_0000 != 0 { 0x04c1_1db7 } else { 0 };
            bit += 1;
        }
        table[i] = sum;
        i += 1;
    }
    table
};

/// The page's number and its checksum written into its header.
fn seal(page: &mut [u8], sequence: u32) {
    page[18..22].copy_from_slice(&sequence.to_le_bytes());
    let sum = checksum(page);
    page[22..26].copy_from_slice(&sum);
}

/// Over the whole page, its own four bytes taken as zeros.
fn checksum(page: &[u8]) -> [u8; 4] {
    let bytes = page[..22].iter().chain(&[0; 4]).chain(&page[26..]);
    bytes.fold(0u32, |sum, &byte| (sum << 8) ^ CHECKSUMS[usize::from((sum >> 24) as u8 ^ byte)]).to_le_bytes()
}

pub(super) fn plan<R: Read + Seek>(file: &mut R, size: u64, changes: &Changes) -> Result<Vec<Splice>> {
    let first = page(file, 0)?;
    let content = &first.bytes[HEAD as usize + first.segments..];
    // How many packets come before the sound, and what opens the comments.
    let (packets, mark): (usize, &[u8]) = match content {
        [1, b'v', b'o', b'r', b'b', b'i', b's', ..] => (2, b"\x03vorbis"),
        [b'O', b'p', b'u', b's', b'H', b'e', b'a', b'd', ..] => (1, b"OpusTags"),
        [b'S', b'p', b'e', b'e', b'x', b' ', ..] => (1, b""),
        _ => bail!(DAMAGED),
    };
    let start = first.bytes.len() as u64;
    let (mut at, mut pages) = (start, 0u32);
    let mut headers: Vec<Vec<u8>> = Vec::new();
    let mut open = Vec::new();
    while headers.len() < packets {
        let page = page(file, at)?;
        // Another stream among the headers (a video): not one of ours.
        ensure!(page.serial == first.serial && page.sequence == first.sequence.wrapping_add(pages + 1), DAMAGED);
        let mut content = &page.bytes[HEAD as usize + page.segments..];
        for &segment in &page.bytes[HEAD as usize..HEAD as usize + page.segments] {
            let (taken, rest) = content.split_at(usize::from(segment));
            open.extend(taken);
            content = rest;
            if usize::from(segment) < SEGMENTS {
                headers.push(std::mem::take(&mut open));
            }
        }
        pages += 1;
        at += page.bytes.len() as u64;
        ensure!(at - start <= TAG_MAX, DAMAGED);
    }
    // The sound starts on a page of its own.
    ensure!(headers.len() == packets && open.is_empty(), DAMAGED);
    let comments = headers[0].strip_prefix(mark).ok_or_else(|| anyhow::anyhow!(DAMAGED))?;
    let mut comments = Comments::read(comments)?;
    comments.change_all(changes);
    headers[0] = [mark, &comments.bytes()].concat();

    let (bytes, new_pages) = laid(&headers, first.serial, first.sequence);
    let mut splices = vec![Splice { at: start, length: at - start, bytes }];
    if new_pages == pages {
        return Ok(splices);
    }
    // Fewer or more pages: this stream's next ones are numbered again.
    while at < size {
        // Cut in the middle of its last page: no player reads that one.
        if size - at < HEAD {
            break;
        }
        let mut page = match page(file, at) {
            Ok(page) => page,
            Err(_) if read_at(file, at, 5)? == b"OggS\0" => break,
            Err(e) => return Err(e),
        };
        // Another file joined to this one: its pages have their own numbers, even under the same serial.
        if page.bytes[5] & FIRST != 0 {
            break;
        }
        // A damaged page keeps its wrong checksum: players skip it, a right one would let its noise through.
        if page.serial == first.serial && page.bytes[22..26] == checksum(&page.bytes) {
            seal(&mut page.bytes, page.sequence.wrapping_sub(pages).wrapping_add(new_pages));
            splices.push(Splice { at: at + 18, length: 8, bytes: page.bytes[18..26].to_vec() });
        }
        at += page.bytes.len() as u64;
    }
    Ok(splices)
}

/// The packets laid in pages, after the page `before`: the bytes and how many pages.
pub(super) fn laid(packets: &[Vec<u8>], serial: u32, before: u32) -> (Vec<u8>, u32) {
    // Each segment, and whether it closes its packet (an empty one closes a packet that fills its last).
    let segments: Vec<&[u8]> = packets.iter().flat_map(|p| (0..=p.len() / SEGMENTS).map(|i| &p[i * SEGMENTS..p.len().min((i + 1) * SEGMENTS)])).collect();
    let (mut out, mut count, mut continued) = (Vec::new(), 0, false);
    for chunk in segments.chunks(SEGMENTS) {
        count += 1;
        let ends = chunk.iter().any(|s| s.len() < SEGMENTS);
        let mut page = b"OggS\0".to_vec();
        page.push(if continued { CONTINUED } else { 0 });
        // The place in the sound: none yet; no packet ending here is said by -1.
        page.extend(if ends { 0i64 } else { -1 }.to_le_bytes());
        page.extend(serial.to_le_bytes());
        page.extend([0; 8]);
        page.push(chunk.len() as u8);
        page.extend(chunk.iter().map(|s| s.len() as u8));
        page.extend(chunk.concat());
        seal(&mut page, before.wrapping_add(count));
        out.extend(page);
        continued = chunk.last().is_some_and(|s| s.len() == SEGMENTS);
    }
    (out, count)
}
