//! A damaged file can say that a tag or a table is longer than the file itself, and the decoder sets that much memory
//! aside before it reads it. Those lengths are read here first, the way the decoder reads them, jumping over what they
//! hold. Anything else wrong in a file is left for the decoder to say.

use anyhow::{Result, ensure};
use std::collections::{HashMap, VecDeque};
use std::io::{BufReader, Error, ErrorKind, Read, Result as Io, Seek};

/// How far the decoder looks for the start of the sound.
const SEARCHED: u64 = 1 << 20;
/// The longest Ogg packet the decoder takes.
const PACKET: u64 = 16 << 20;
/// The most values a Vorbis song's codebooks unfold to: the reference decoder stops there for a single one.
const CODEBOOKS: u64 = 1 << 24;
/// What the decoder may set aside for nothing: it plays on past some lengths that are wrong.
const SPARE: u64 = 64 << 20;
/// The most frames of sound a decoder is asked for at once: 4096 as a rule.
const FRAMES: u64 = 1 << 20;
/// The parents that go by no name of their own: the file, a tag, a kind of sound.
const FILE: &[u8; 4] = b"file";
const TAG: &[u8; 4] = b"tag ";
const SOUND: &[u8; 4] = b"snd ";

/// `file` back at its start, once no length in it goes past what it holds.
pub(crate) fn checked<R: Read + Seek>(mut file: R) -> Result<R> {
    let size = file.seek(std::io::SeekFrom::End(0))?;
    file.rewind()?;
    let read = check(&mut Bytes { file: BufReader::with_capacity(4096, &mut file), at: 0, size });
    ensure!(!read.is_err_and(|e| e.kind() == ErrorKind::InvalidData), crate::DAMAGED);
    file.rewind()?;
    Ok(file)
}

/// `length`, unless it goes past `most`.
fn within(length: u32, most: u64) -> Io<u64> {
    let length = u64::from(length);
    if length > most { Err(ErrorKind::InvalidData.into()) } else { Ok(length) }
}

/// Nothing more to follow: the decoder stops there too.
fn end() -> Error {
    ErrorKind::UnexpectedEof.into()
}

/// The file, and where it is read.
struct Bytes<R> {
    file: BufReader<R>,
    at: u64,
    size: u64,
}

impl<R: Read + Seek> Bytes<R> {
    fn left(&self) -> u64 {
        self.size - self.at
    }

    /// The longest that a length the decoder plays past can be.
    fn longest(&self) -> u64 {
        self.size.max(SPARE)
    }

    fn go(&mut self, to: u64) -> Io<()> {
        if to > self.size {
            return Err(end());
        }
        self.file.seek_relative(to as i64 - self.at as i64)?;
        self.at = to;
        Ok(())
    }

    fn fill(&mut self, out: &mut [u8]) -> Io<()> {
        if out.len() as u64 > self.left() {
            return Err(end());
        }
        self.file.read_exact(out)?;
        self.at += out.len() as u64;
        Ok(())
    }

    fn read<const N: usize>(&mut self) -> Io<[u8; N]> {
        let mut out = [0; N];
        self.fill(&mut out)?;
        Ok(out)
    }
}

fn check<R: Read + Seek>(bytes: &mut Bytes<R>) -> Io<()> {
    let mut from = bytes.at;
    let mut window: [u8; 4] = bytes.read()?;
    while bytes.at - from <= SEARCHED {
        match &window {
            b"OggS" => {
                bytes.go(bytes.at - 4)?;
                return ogg(bytes);
            }
            b"fLaC" => return flac(bytes),
            [b'I', b'D', b'3', _] => {
                bytes.go(bytes.at - 1)?;
                id3(bytes)?;
                from = bytes.at;
                window = bytes.read()?;
                continue;
            }
            b"RIFF" => {
                let length = u32::from_le_bytes(bytes.read()?);
                return if &bytes.read::<4>()? == b"WAVE" { chunks(bytes, u64::from(length), false) } else { Ok(()) };
            }
            b"ftyp" => {
                bytes.go(bytes.at.checked_sub(8).ok_or_else(end)?)?;
                return atoms(bytes, FILE, bytes.left());
            }
            // MP3 or AAC frames: no length there is long.
            [0xff, second, ..] if second & 0xe0 == 0xe0 && second & 0x18 != 0x08 && (second & 6 != 0 || *second == 0xf1) => return Ok(()),
            _ => {}
        }
        let [next] = bytes.read()?;
        window = [window[1], window[2], window[3], next];
    }
    Ok(())
}

/// What a packet holds, wherever its pieces are in the file.
#[derive(Clone, Default)]
struct Packet {
    pieces: VecDeque<(u64, u64)>,
    left: u64,
}

impl Packet {
    fn push(&mut self, at: u64, length: u64) {
        self.left += length;
        match self.pieces.back_mut() {
            Some((start, held)) if *start + *held == at => *held += length,
            _ => self.pieces.push_back((at, length)),
        }
    }

    /// The next piece, `most` bytes of it at most, taken off.
    fn take(&mut self, most: u64) -> Io<(u64, u64)> {
        let (at, length) = self.pieces.pop_front().ok_or_else(end)?;
        let taken = length.min(most);
        if taken < length {
            self.pieces.push_front((at + taken, length - taken));
        }
        self.left -= taken;
        Ok((at, taken))
    }

    fn skip(&mut self, mut length: u64) -> Io<()> {
        while length > 0 {
            length -= self.take(length)?.1;
        }
        Ok(())
    }

    fn fill<R: Read + Seek>(&mut self, bytes: &mut Bytes<R>, mut out: &mut [u8]) -> Io<()> {
        while !out.is_empty() {
            let (at, length) = self.take(out.len() as u64)?;
            let (piece, rest) = out.split_at_mut(length as usize);
            bytes.go(at)?;
            bytes.fill(piece)?;
            out = rest;
        }
        Ok(())
    }

    fn read<const N: usize, R: Read + Seek>(&mut self, bytes: &mut Bytes<R>) -> Io<[u8; N]> {
        let mut out = [0; N];
        self.fill(bytes, &mut out)?;
        Ok(out)
    }

    /// `N` bytes further on, nothing taken off.
    fn peek<const N: usize, R: Read + Seek>(&self, bytes: &mut Bytes<R>, further: u64) -> Io<[u8; N]> {
        let mut ahead = self.clone();
        ahead.skip(further)?;
        ahead.read(bytes)
    }
}

/// The packets before the sound: comments and codebooks.
fn ogg<R: Read + Seek>(bytes: &mut Bytes<R>) -> Io<()> {
    // The streams of music, and whether each is FLAC.
    let mut music: HashMap<u32, bool> = HashMap::new();
    let mut open: HashMap<u32, Packet> = HashMap::new();
    loop {
        let head: [u8; 27] = bytes.read()?;
        if !head.starts_with(b"OggS") {
            return Ok(());
        }
        let serial = u32::from_le_bytes([head[14], head[15], head[16], head[17]]);
        let mut table = [0; 255];
        let segments = &mut table[..usize::from(head[26])];
        bytes.fill(segments)?;
        let mut at = bytes.at;
        for &segment in &*segments {
            let packet = open.entry(serial).or_default();
            packet.push(at, u64::from(segment));
            at += u64::from(segment);
            if packet.left > PACKET {
                return Ok(());
            }
            if segment == 255 {
                continue;
            }
            let packet = std::mem::take(packet);
            let start: [u8; 8] = packet.peek(bytes, 0).unwrap_or_default();
            let read = match (&start, music.get(&serial).copied()) {
                ([1, b'v', b'o', b'r', b'b', b'i', b's', _] | b"OpusHead", None) => {
                    music.insert(serial, false);
                    continue;
                }
                ([0x7f, b'F', b'L', b'A', b'C', ..], None) => {
                    music.insert(serial, true);
                    continue;
                }
                ([3, b'v', b'o', b'r', b'b', b'i', b's', _], Some(false)) => comments(bytes, packet, 7),
                ([5, b'v', b'o', b'r', b'b', b'i', b's', _], Some(false)) => codebooks(bytes, packet),
                (b"OpusTags", Some(false)) => comments(bytes, packet, 8),
                ([kind, ..], Some(true)) if *kind != 0xff => flac_block(bytes, kind & 0x7f, packet),
                // The sound.
                (_, Some(_)) => return Ok(()),
                // Another kind of stream, a video's.
                (_, None) => continue,
            };
            unless_cut(read)?;
        }
        bytes.go(at)?;
    }
}

/// The decoder plays on past what is only cut short.
fn unless_cut(read: Io<()>) -> Io<()> {
    read.or_else(|e| if e.kind() == ErrorKind::InvalidData { Err(e) } else { Ok(()) })
}

/// One of FLAC's blocks, its four first bytes included.
fn flac_block<R: Read + Seek>(bytes: &mut Bytes<R>, kind: u8, block: Packet) -> Io<()> {
    match kind {
        4 => comments(bytes, block, 4),
        6 => picture(bytes.longest(), |at| block.peek(bytes, 4 + at).map(u32::from_be_bytes)),
        _ => Ok(()),
    }
}

/// Vorbis comments, the same in Ogg and FLAC, after the `before` first bytes of their packet.
fn comments<R: Read + Seek>(bytes: &mut Bytes<R>, mut packet: Packet, before: u64) -> Io<()> {
    const PICTURE: &[u8; 23] = b"metadata_block_picture=";
    packet.skip(before)?;
    let maker = u32::from_le_bytes(packet.read(bytes)?);
    packet.skip(u64::from(maker))?;
    for _ in 0..u32::from_le_bytes(packet.read(bytes)?) {
        let length = within(u32::from_le_bytes(packet.read(bytes)?), bytes.longest())?;
        if length > PICTURE.len() as u64 && packet.peek::<23, R>(bytes, 0)?.eq_ignore_ascii_case(PICTURE) {
            let read = picture(bytes.longest(), |at| {
                let group: [u8; 8] = packet.peek(bytes, PICTURE.len() as u64 + at / 3 * 4)?;
                from_base64(group).map(|six| u32::from_be_bytes([0, 1, 2, 3].map(|i| six[(at % 3) as usize + i])))
            });
            unless_cut(read)?;
        }
        packet.skip(length)?;
    }
    Ok(())
}

/// A cover's three lengths: its type's name, its description, its picture.
fn picture(most: u64, mut number_at: impl FnMut(u64) -> Io<u32>) -> Io<()> {
    let mut at = 4;
    // Before the last: width, height, depth and colours.
    for before in [0, 0, 16] {
        at += before;
        at += 4 + within(number_at(at)?, most)?;
    }
    Ok(())
}

fn from_base64(letters: [u8; 8]) -> Io<[u8; 6]> {
    let mut value = 0u64;
    for letter in letters {
        let six = match letter {
            b'A'..=b'Z' => letter - b'A',
            b'a'..=b'z' => letter - b'a' + 26,
            b'0'..=b'9' => letter - b'0' + 52,
            b'+' => 62,
            b'/' => 63,
            _ => return Err(end()),
        };
        value = value << 6 | u64::from(six);
    }
    let [_, _, six @ ..] = value.to_be_bytes();
    Ok(six)
}

/// Bits, the lowest of each byte first.
struct Bits {
    bytes: Vec<u8>,
    at: u64,
}

impl Bits {
    fn take(&mut self, count: u32) -> Io<u32> {
        let mut value = 0;
        for i in 0..count {
            let byte = self.bytes.get((self.at / 8) as usize).ok_or_else(end)?;
            value |= u32::from(byte >> (self.at % 8) & 1) << i;
            self.at += 1;
        }
        Ok(value)
    }
}

/// Vorbis' codebooks (Vorbis I, 3.2.1): a few bits can stand for millions of values.
fn codebooks<R: Read + Seek>(bytes: &mut Bytes<R>, mut packet: Packet) -> Io<()> {
    packet.skip(7)?;
    let mut held = vec![0; packet.left as usize];
    packet.fill(bytes, &mut held)?;
    let mut bits = Bits { bytes: held, at: 0 };
    let mut values = 0;
    for _ in 0..=bits.take(8)? {
        if bits.take(24)? != 0x56_4342 {
            return Ok(());
        }
        let (dimensions, entries) = (bits.take(16)?, bits.take(24)?);
        values += u64::from(entries) * u64::from(dimensions.max(1));
        if values > CODEBOOKS {
            return Err(ErrorKind::InvalidData.into());
        }
        if bits.take(1)? == 1 {
            // Ordered: how many entries of each length.
            bits.take(5)?;
            let mut left = entries;
            while left > 0 {
                left = left.checked_sub(bits.take(32 - left.leading_zeros())?).ok_or_else(end)?;
            }
        } else if bits.take(1)? == 1 {
            for _ in 0..entries {
                if bits.take(1)? == 1 {
                    bits.at += 5;
                }
            }
        } else {
            bits.at += 5 * u64::from(entries);
        }
        let numbers = match bits.take(4)? {
            0 => continue,
            1 => root(entries, dimensions),
            2 => u64::from(entries) * u64::from(dimensions),
            _ => return Ok(()),
        };
        bits.at += 64;
        let width = u64::from(bits.take(4)? + 1);
        bits.at += 1 + width * numbers;
    }
    Ok(())
}

/// The largest number that, to the power of `dimensions`, is not over `entries`.
fn root(entries: u32, dimensions: u32) -> u64 {
    let dimensions = dimensions.max(1);
    let mut found = f64::from(entries).powf(1.0 / f64::from(dimensions)).round() as u64;
    while found.saturating_pow(dimensions) > u64::from(entries) {
        found -= 1;
    }
    found
}

/// FLAC's blocks before the sound.
fn flac<R: Read + Seek>(bytes: &mut Bytes<R>) -> Io<()> {
    loop {
        let start = bytes.at;
        let [kind, a, b, c]: [u8; 4] = bytes.read()?;
        let length = 4 + u64::from(u32::from_be_bytes([0, a, b, c]));
        // What the sound is, empty: a file still being copied, zeros up to its end. The decoder stops there too.
        if kind & 0x7f == 0 && length == 4 {
            return Ok(());
        }
        let mut block = Packet::default();
        block.push(start, length.min(bytes.size - start));
        flac_block(bytes, kind & 0x7f, block)?;
        if kind & 0x80 != 0 {
            return Ok(());
        }
        bytes.go(start + length)?;
    }
}

/// An ID3v2 tag's bytes. `padded` (its unsynchronisation, before 2.4): each zero that follows a 255 is not one of them.
struct Tag<'a, R> {
    bytes: &'a mut Bytes<R>,
    end: u64,
    padded: bool,
    last: u8,
}

impl<R: Read + Seek> Tag<'_, R> {
    fn left(&self) -> u64 {
        self.end.saturating_sub(self.bytes.at)
    }

    fn byte(&mut self) -> Io<u8> {
        let [mut byte] = self.bytes.read()?;
        if self.padded && self.last == 0xff && byte == 0 {
            [byte] = self.bytes.read()?;
        }
        self.last = byte;
        Ok(byte)
    }

    fn number<const N: usize>(&mut self, bits_each: u32) -> Io<u32> {
        let mut value = 0;
        for _ in 0..N {
            value = value << bits_each | u32::from(self.byte()?) & ((1 << bits_each) - 1);
        }
        Ok(value)
    }

    fn skip(&mut self, length: u64) -> Io<()> {
        if self.padded { (0..length).try_for_each(|_| self.byte().map(drop)) } else { self.bytes.go(self.bytes.at + length) }
    }
}

/// An ID3v2 tag, from after its "ID3" to its end.
fn id3<R: Read + Seek>(bytes: &mut Bytes<R>) -> Io<()> {
    let [version, _, flags, a, b, c, d]: [u8; 7] = bytes.read()?;
    let end = bytes.at + [a, b, c, d].iter().fold(0, |size, &seven| size << 7 | u64::from(seven & 0x7f));
    let mut tag = Tag { end: end.min(bytes.size), padded: flags & 0x80 != 0 && version < 4, last: 0, bytes };
    if flags & 0x40 != 0 {
        match version {
            3 => {
                let length = tag.number::<4>(8)?;
                let has_checksum = tag.number::<2>(8)? & 0x8000 != 0;
                tag.skip(if length == 10 && has_checksum { 8 } else { 4 })?;
            }
            _ => {
                tag.skip(5)?;
                let extra = tag.byte()?;
                tag.skip([(0x40, 1), (0x20, 6), (0x10, 2)].iter().filter(|(flag, _)| extra & flag != 0).map(|(_, length)| length).sum())?;
            }
        }
    }
    let name = if version == 2 { 3 } else { 4 };
    while tag.left() >= if version == 2 { 6 } else { 10 } {
        for _ in 0..name {
            if !matches!(tag.byte()?, b'0'..=b'9' | b'A'..=b'Z') {
                // The empty room after the last one.
                return bytes.go(end);
            }
        }
        let length = match version {
            2 => tag.number::<3>(8)?,
            3 => tag.number::<4>(8)?,
            _ => tag.number::<4>(7)?,
        };
        if version > 2 {
            tag.skip(2)?;
        }
        tag.skip(within(length, tag.left())?)?;
    }
    bytes.go(end)
}

/// WAV's chunks before the sound, `length` bytes of them, or the texts of an INFO list.
fn chunks<R: Read + Seek>(bytes: &mut Bytes<R>, length: u64, texts: bool) -> Io<()> {
    let mut used = 0;
    while used + 8 <= length {
        let name: [u8; 4] = bytes.read()?;
        let held = u32::from_le_bytes(bytes.read()?);
        let held = if texts { within(held, bytes.left())? } else { u64::from(held) };
        let start = bytes.at;
        if !texts && &name == b"data" {
            return Ok(());
        }
        if !texts && &name == b"LIST" && &bytes.read::<4>()? == b"INFO" {
            chunks(bytes, held.saturating_sub(4), true)?;
        }
        let padded = held.next_multiple_of(2);
        bytes.go(start + padded)?;
        used += 8 + padded;
    }
    Ok(())
}

/// The atoms in `length` bytes of the atom `parent` (none: the file itself). Only the way to the tables and the tags is
/// followed, so they never nest without end.
fn atoms<R: Read + Seek>(bytes: &mut Bytes<R>, parent: &[u8; 4], length: u64) -> Io<()> {
    let start = bytes.at;
    let mut next = start;
    loop {
        bytes.go(next)?;
        if next - start >= length {
            return Ok(());
        }
        let short = u64::from(u32::from_be_bytes(bytes.read()?));
        let name: [u8; 4] = bytes.read()?;
        let size = if short == 1 { u64::from_be_bytes(bytes.read()?) } else { short };
        // None said: up to the end.
        next = if size == 0 { start + length } else { next.checked_add(size).ok_or_else(end)? };
        let held = next.checked_sub(bytes.at).ok_or_else(end)?;
        atom(bytes, parent, &name, held)?;
        if bytes.at > next {
            return Err(end());
        }
    }
}

fn atom<R: Read + Seek>(bytes: &mut Bytes<R>, parent: &[u8; 4], name: &[u8; 4], held: u64) -> Io<()> {
    // How many bytes each line of a table takes.
    let line = match (parent, name) {
        (FILE, b"moov") | (b"moov", b"trak" | b"udta") | (b"trak", b"mdia") | (b"mdia", b"minf") | (b"minf", b"stbl") | (b"meta", b"ilst") => return atoms(bytes, name, held),
        (b"ilst", _) => return atoms(bytes, TAG, held),
        (FILE | b"udta", b"meta") => {
            bytes.go(bytes.at + 4)?;
            return atoms(bytes, name, held.saturating_sub(4));
        }
        (b"stbl", b"stsd") => return described(bytes),
        (SOUND, b"alac") => {
            bytes.go(bytes.at + 4)?;
            return within(u32::from_be_bytes(bytes.read()?), FRAMES).map(drop);
        }
        (TAG, b"data" | b"mean" | b"name") | (b"mdia", b"hdlr") => return within(held.try_into().unwrap_or(u32::MAX), bytes.left()).map(drop),
        (b"stbl", b"stsz") => return sizes(bytes),
        (b"stbl", b"stco") => 4,
        (b"stbl", b"stts" | b"co64") => 8,
        (b"stbl", b"stsc") => 12,
        _ => return Ok(()),
    };
    bytes.go(bytes.at + 4)?;
    let lines = u32::from_be_bytes(bytes.read()?);
    within(lines, bytes.left() / line).map(drop)
}

/// The size of each piece of sound: one for all, or a table.
fn sizes<R: Read + Seek>(bytes: &mut Bytes<R>) -> Io<()> {
    bytes.go(bytes.at + 4)?;
    let same = u32::from_be_bytes(bytes.read()?);
    let pieces = u32::from_be_bytes(bytes.read()?);
    within(same, bytes.longest())?;
    if same != 0 {
        return Ok(());
    }
    within(pieces, bytes.left() / 4)?;
    let mut left = pieces as usize * 4;
    let mut block = vec![0; left.min(64 << 10)];
    while left > 0 {
        let read = left.min(block.len());
        bytes.fill(&mut block[..read])?;
        for size in block[..read].as_chunks().0 {
            within(u32::from_be_bytes(*size), bytes.longest())?;
        }
        left -= read;
    }
    Ok(())
}

/// What the sound is: ALAC and plain samples say how many frames come at once.
fn described<R: Read + Seek>(bytes: &mut Bytes<R>) -> Io<()> {
    bytes.go(bytes.at + 8)?;
    let start = bytes.at;
    let size = u64::from(u32::from_be_bytes(bytes.read()?));
    let name: [u8; 4] = bytes.read()?;
    bytes.go(start + 16)?;
    let version = u16::from_be_bytes(bytes.read()?);
    let fields = match version {
        0 => 36,
        1 => 52,
        _ => 72,
    };
    // Plain samples only: a text's or a video's description has something else there.
    if version == 2 && matches!(&name, b"lpcm" | b"raw " | b"sowt" | b"twos" | b"in24" | b"in32" | b"fl32" | b"fl64") {
        bytes.go(start + 68)?;
        within(u32::from_be_bytes(bytes.read()?), FRAMES)?;
    }
    bytes.go(start + fields)?;
    atoms(bytes, SOUND, size.saturating_sub(fields))
}

#[cfg(test)]
mod tests {
    use super::*;
    use rodio::Decoder;
    use std::io::Cursor;

    const VORBIS: &[u8] = include_bytes!("../fixtures/vorbis.ogg");
    const FLAC: &[u8] = include_bytes!("../fixtures/flac.flac");
    const MP4: &[u8] = include_bytes!("../fixtures/alac.m4a");
    /// Where its second page is, the packets of that page and the sound.
    const HEADERS: usize = 58;
    const COMMENTS: usize = 96;
    const CODEBOOKS: usize = 158;
    const SOUND_PAGE: usize = 2634;
    /// More than any file here holds, and little enough for a test that fails.
    const TOO_LONG: u32 = 80 << 20;

    fn opened(bytes: &[u8]) -> Result<usize> {
        let song = Decoder::builder().with_data(checked(Cursor::new(bytes.to_vec()))?).with_byte_len(bytes.len() as u64).with_seekable(true);
        Ok(song.build()?.count())
    }

    fn refused(bytes: &[u8]) {
        assert_eq!(opened(bytes).unwrap_err().to_string(), crate::DAMAGED);
    }

    /// `song` with other bytes at `at`.
    fn with(song: &[u8], at: usize, bytes: &[u8]) -> Vec<u8> {
        [&song[..at], bytes, &song[at + bytes.len()..]].concat()
    }

    /// The only page of `page` with its checksum right again.
    fn sealed(mut page: Vec<u8>) -> Vec<u8> {
        page[22..26].fill(0);
        let sum = page.iter().fold(0u32, |sum, &byte| (0..8).fold(sum ^ u32::from(byte) << 24, |sum, _| sum << 1 ^ if sum >> 31 == 1 { 0x04c1_1db7 } else { 0 }));
        page[22..26].copy_from_slice(&sum.to_le_bytes());
        page
    }

    /// The Vorbis song with other bytes at `at` in its headers.
    fn vorbis(at: usize, bytes: &[u8]) -> Vec<u8> {
        let page = sealed(with(&VORBIS[HEADERS..SOUND_PAGE], at - HEADERS, bytes));
        [&VORBIS[..HEADERS], &page, &VORBIS[SOUND_PAGE..]].concat()
    }

    /// The Vorbis song with these comments, each in the file's own pages.
    fn commented(comments: &[Vec<u8>]) -> Vec<u8> {
        let mut packet = b"\x03vorbis\0\0\0\0".to_vec();
        packet.extend((comments.len() as u32).to_le_bytes());
        for comment in comments {
            packet.extend((comment.len() as u32).to_le_bytes());
            packet.extend(comment);
        }
        packet.push(1);
        let mut pieces: Vec<&[u8]> = Vec::new();
        for packet in [&packet, &VORBIS[CODEBOOKS..SOUND_PAGE]] {
            pieces.extend(packet.chunks(255));
            if packet.len() % 255 == 0 {
                pieces.push(&[]);
            }
        }
        let mut song = VORBIS[..HEADERS].to_vec();
        let mut number = 0u32;
        for page in pieces.chunks(255) {
            number += 1;
            let mut bytes = VORBIS[HEADERS..HEADERS + 27].to_vec();
            bytes[5] = 0;
            bytes[18..22].copy_from_slice(&number.to_le_bytes());
            bytes[26] = page.len() as u8;
            bytes.extend(page.iter().map(|piece| piece.len() as u8));
            bytes.extend(page.concat());
            song.extend(sealed(bytes));
        }
        let mut sound = VORBIS[SOUND_PAGE..].to_vec();
        sound[18..22].copy_from_slice(&(number + 1).to_le_bytes());
        song.extend(sealed(sound));
        song
    }

    /// How many bytes the lengths of `song` take to read.
    fn cost(song: &[u8]) -> u64 {
        struct Counted<'a>(Cursor<&'a [u8]>, &'a std::cell::Cell<u64>);
        impl Read for Counted<'_> {
            fn read(&mut self, out: &mut [u8]) -> Io<usize> {
                let read = self.0.read(out)?;
                self.1.set(self.1.get() + read as u64);
                Ok(read)
            }
        }
        impl Seek for Counted<'_> {
            fn seek(&mut self, to: std::io::SeekFrom) -> Io<u64> {
                self.0.seek(to)
            }
        }
        let read = std::cell::Cell::new(0);
        checked(Counted(Cursor::new(song), &read)).unwrap();
        read.get()
    }

    #[test]
    fn a_vorbis_comment_longer_than_the_song_is_refused() {
        assert!(opened(VORBIS).unwrap() > 2_000);
        // The comments: their name (7), the maker's (4 + 6), how many (4).
        refused(&vorbis(COMMENTS + 21, &TOO_LONG.to_le_bytes()));
        refused(&vorbis(COMMENTS + 21, &u32::MAX.to_le_bytes()));
        // After bytes that are no sound.
        refused(&[&b"no sound here"[..], &vorbis(COMMENTS + 21, &TOO_LONG.to_le_bytes())].concat());
    }

    #[test]
    fn a_damaged_song_is_refused_wherever_it_is_opened() {
        let song = vorbis(COMMENTS + 21, &TOO_LONG.to_le_bytes());
        let path = std::env::temp_dir().join(format!("legato-lengths-{}.ogg", std::process::id()));
        std::fs::write(&path, &song).unwrap();
        let [played, measured] = [crate::open_file(&path).map(drop), crate::level::analyse(&path).map(drop)].map(|opened| opened.unwrap_err().to_string());
        let _ = std::fs::remove_file(&path);
        assert_eq!([&played, &measured], [crate::DAMAGED; 2]);
        assert_eq!(crate::level::loudness_of(song.into()).unwrap_err().to_string(), crate::DAMAGED);
    }

    #[test]
    fn a_vorbis_songs_codebooks_too_big_for_any_player_are_refused() {
        // The first one: its name (3 bytes), its dimensions (2), its entries (3).
        refused(&vorbis(CODEBOOKS + 11, &[0xff, 0x0f, 0xff, 0x1f, 0]));
        refused(&vorbis(CODEBOOKS + 11, &[0xff; 5]));
    }

    #[test]
    fn a_cover_in_the_comments_plays_unless_its_length_goes_past_the_song() {
        let cover = |length: u32| {
            // A front cover: "image/png", no description, its size and colours; its base64 is all zeros after them.
            let mut block = [&[0, 0, 0, 3, 0, 0, 0, 9][..], b"image/png", &[0; 20], &length.to_be_bytes()].concat();
            block.push(0);
            let letters = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
            let mut comment = b"METADATA_BLOCK_PICTURE=".to_vec();
            for three in block.chunks(3) {
                let value = three.iter().fold(0, |value, &byte| value << 8 | usize::from(byte)) << (8 * (3 - three.len()));
                comment.extend([18, 12, 6, 0].map(|shift| letters[value >> shift & 63]));
            }
            comment.resize(comment.len() + 1_000_000, b'A');
            comment
        };
        let usual = commented(&[b"title=Tone".to_vec(), cover(750_000)]);
        assert!(opened(&usual).unwrap() > 2_000);
        assert!(cost(&usual) < 100_000, "{} bytes read", cost(&usual));
        // Cut short, or a comment past the others: left out, the song plays.
        assert!(opened(&vorbis(COMMENTS + 21, &1_000u32.to_le_bytes())).unwrap() > 2_000);
        assert!(opened(&commented(&[cover(800_000)])).unwrap() > 2_000);
        refused(&commented(&[cover(TOO_LONG)]));
    }

    #[test]
    fn a_codebook_of_nothing_is_read_to_its_end() {
        assert_eq!([root(0, 0), root(0, 2), root(5, 0), root(361, 2), root(360, 2)], [0, 0, 5, 19, 18]);
    }

    #[test]
    fn a_flac_song_still_being_copied_is_not_read_to_its_end() {
        // Its room is taken, the rest not written yet: zeros.
        let song = [&b"fLaC"[..], &[0; 1_000_000]].concat();
        assert!(cost(&song) < 20_000, "{} bytes read", cost(&song));
    }

    fn place(song: &[u8], mark: &[u8]) -> usize {
        song.windows(mark.len()).position(|w| w == mark).unwrap()
    }

    #[test]
    fn a_flac_tag_longer_than_the_song_is_refused() {
        assert!(opened(FLAC).unwrap() > 700);
        // After the maker's name and how many comments there are.
        let comment = place(FLAC, b"\x0a\0\0\0title=");
        refused(&with(FLAC, comment, &TOO_LONG.to_le_bytes()));
        let covered = |lengths: [u32; 3], picture: usize| {
            let [kind, words, data] = lengths.map(u32::to_be_bytes);
            let block = [&[0, 0, 0, 3][..], &kind, b"image/png", &words, b"Front", &[0; 16], &data, &vec![7; picture]].concat();
            let size = (block.len() as u32).to_be_bytes();
            // Between what the sound is and the comments.
            [&FLAC[..42], &[6], &size[1..], &block, &FLAC[42..]].concat()
        };
        let usual = covered([9, 5, 15_000_000], 15_000_000);
        assert!(opened(&usual).unwrap() > 700);
        assert!(cost(&usual) < 20_000, "{} bytes read", cost(&usual));
        refused(&covered([TOO_LONG, 5, 1_000], 1_000));
        refused(&covered([9, TOO_LONG, 1_000], 1_000));
        refused(&covered([9, 5, TOO_LONG], 1_000));
    }

    /// A tag of this version and flags before the song: the frame's length as it is said, and what it holds.
    fn tagged([version, flags]: [u8; 2], name: &[u8], length: &[u8], held: &[u8]) -> Vec<u8> {
        let flags_of_its_own: &[u8] = if version == 2 { &[] } else { &[0, 0] };
        let frame = [name, length, flags_of_its_own, held, &[0; 64]].concat();
        let size = [21, 14, 7, 0].map(|shift| (frame.len() >> shift & 0x7f) as u8);
        [&b"ID3"[..], &[version, 0, flags], &size, &frame, FLAC].concat()
    }

    #[test]
    fn an_id3_frame_longer_than_the_song_is_refused() {
        let text = b"\0Tone";
        assert!(opened(&tagged([2, 0], b"TT2", &[0, 0, 5], text)).unwrap() > 700);
        assert!(opened(&tagged([3, 0], b"TIT2", &[0, 0, 0, 5], text)).unwrap() > 700);
        assert!(opened(&tagged([4, 0], b"TIT2", &[0, 0, 0, 5], text)).unwrap() > 700);
        refused(&tagged([2, 0], b"TT2", &[0xff, 0, 0], text));
        refused(&tagged([3, 0], b"TIT2", &TOO_LONG.to_be_bytes(), text));
        refused(&tagged([4, 0], b"TIT2", &[0x20, 0, 0, 0], text));
        // A length written with a zero after each 255.
        assert!(opened(&tagged([3, 0x80], b"TIT2", &[0, 0, 0, 5], b"\0\xff\0one")).unwrap() > 700);
        refused(&tagged([3, 0x80], b"TIT2", &[0, 0xff, 0, 0xff, 0, 0xff, 0], text));
    }

    #[test]
    fn a_30_mb_cover_plays_and_is_jumped_over() {
        let mut picture = b"\0image/png\0\x03\0".to_vec();
        picture.resize(30_000_000, 7);
        let song = tagged([3, 0], b"APIC", &30_000_000u32.to_be_bytes(), &picture);
        assert!(opened(&song).unwrap() > 700);
        assert!(cost(&song) < 20_000, "{} bytes read", cost(&song));
    }

    #[test]
    fn a_wav_text_longer_than_the_song_is_refused() {
        // `list` and `text`: how long the list and its title say they are.
        let wav = |list: u32, text: u32| {
            let sound = [&b"fmt "[..], &[16, 0, 0, 0, 1, 0, 1, 0, 0x40, 0x1f, 0, 0, 0x80, 0x3e, 0, 0, 2, 0, 16, 0]].concat();
            [&b"RIFF"[..], &[0xff; 4], b"WAVE", &sound, b"LIST", &list.to_le_bytes(), b"INFOINAM", &text.to_le_bytes(), b"Tone\0\0", b"data", &1_600u32.to_le_bytes(), &[1; 1_600]].concat()
        };
        assert_eq!(opened(&wav(18, 5)).unwrap(), 800);
        refused(&wav(TOO_LONG + 12, TOO_LONG));
    }

    /// The MP4 song with other bytes `further` on from the atom `name`'s own.
    fn mp4(name: &[u8], further: usize, bytes: &[u8]) -> Vec<u8> {
        with(MP4, place(MP4, name) + 4 + further, bytes)
    }

    #[test]
    fn an_mp4_table_longer_than_the_song_is_refused() {
        assert!(opened(MP4).unwrap() > 4_000);
        let lines = (TOO_LONG / 16).to_be_bytes();
        refused(&mp4(b"stts", 4, &lines));
        refused(&mp4(b"stsc", 4, &lines));
        refused(&mp4(b"stco", 4, &lines));
        refused(&mp4(b"stsz", 8, &lines));
        // One piece of sound longer than the song, the same for all of them, the frames that come at once.
        refused(&mp4(b"stsz", 12, &TOO_LONG.to_be_bytes()));
        refused(&mp4(b"stsz", 4, &TOO_LONG.to_be_bytes()));
        let cookie = place(MP4, b"\0\0\0\x24alac");
        refused(&with(MP4, cookie + 12, &(TOO_LONG / 16).to_be_bytes()));
    }

    #[test]
    fn what_describes_a_text_in_an_mp4_is_not_taken_for_sound() {
        // After the table's count, the entry: its name (4 bytes on), its version (16), a sound's frames at once (68).
        let entry = place(MP4, b"stsd") + 12;
        let song = |name: &[u8]| with(&with(&with(MP4, entry + 4, name), entry + 16, &[0, 2]), entry + 68, b"stts");
        assert!(checked(Cursor::new(song(b"tx3g"))).is_ok());
        assert!(checked(Cursor::new(song(b"lpcm"))).is_err());
    }

    #[test]
    fn an_mp4_cover_plays_unless_it_is_longer_than_the_song() {
        // `said`: how long the cover's atom says it is.
        let covered = |said: Option<u32>, picture: usize| {
            let atom = |name: &[u8], held: &[u8]| [&(held.len() as u32 + 8).to_be_bytes(), name, held].concat();
            let mut data = atom(b"data", &[&[0, 0, 0, 13, 0, 0, 0, 0][..], &vec![7; picture]].concat());
            if let Some(said) = said {
                data[..4].copy_from_slice(&said.to_be_bytes());
            }
            let tags = atom(b"udta", &atom(b"meta", &[&[0; 4][..], &atom(b"ilst", &atom(b"covr", &data))].concat()));
            // The song's last atom, made longer by its tags.
            let moov = place(MP4, b"moov") - 4;
            let size = (MP4.len() - moov + tags.len()) as u32;
            [&with(MP4, moov, &size.to_be_bytes())[..], &tags].concat()
        };
        let usual = covered(None, 30_000_000);
        assert!(opened(&usual).unwrap() > 4_000);
        assert!(cost(&usual) < 40_000, "{} bytes read", cost(&usual));
        refused(&covered(Some(TOO_LONG), 1_000));
    }
}
