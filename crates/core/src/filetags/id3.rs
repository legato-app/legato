//! ID3v2.2, v2.3 and v2.4 (MP3, AAC, WAV): the tag keeps its version, its frames their order and their bytes.

use super::{Changes, Cover, DAMAGED, Field, Splice, TAG_MAX, numbered, read_at, room};
use crate::chapters::{id3_text, syncsafe};
use anyhow::{Result, bail, ensure};
use std::borrow::Cow;
use std::io::{Read, Seek, SeekFrom};

const HEAD: usize = 10;
/// A v2.4 frame's own flags: what its body went through.
const GROUPED: u8 = 0x40;
const PACKED: u8 = 0x08 | 0x04;
const UNSYNCHRONISED: u8 = 0x02;
const LENGTH_GIVEN: u8 = 0x01;
/// The picture type of a front cover.
const FRONT: u8 = 3;

struct Frame {
    /// Three letters in v2.2, four after.
    id: Vec<u8>,
    flags: [u8; 2],
    body: Vec<u8>,
}

struct Tag {
    version: u8,
    revision: u8,
    /// v2.4 only: every frame is unsynchronised (each says it too). Older tags are read back to plain bytes.
    unsynchronised: bool,
    frames: Vec<Frame>,
}

/// An MP3 or an AAC: its tag opens the file.
pub(super) fn plan<R: Read + Seek>(file: &mut R, size: u64, changes: &Changes, has_tag: bool) -> Result<Vec<Splice>> {
    let old = opening_tag(file, size)?;
    ensure!(old.is_some() || !has_tag, DAMAGED);
    let old = old.unwrap_or_default();
    ensure!(!holds_other_tags(file, old.len() as u64)?, DAMAGED);
    Ok(vec![Splice { at: 0, length: old.len() as u64, bytes: edited(&old, changes, true)? }])
}

/// Whether what follows the tag is another format's file (the reader takes any file it doesn't know for an MP3 as soon as
/// two of its bytes look like one, and a tag put first would break it) or a second ID3 tag, read over the first.
fn holds_other_tags<R: Read + Seek>(file: &mut R, at: u64) -> Result<bool> {
    const OPENINGS: [&[u8]; 10] = [b"ID3", b"OggS", b"RIFF", b"RF64", b"fLaC", b"FORM", b"wvpk", b"MAC ", b"\x1a\x45\xdf\xa3", b"\x30\x26\xb2\x75"];
    let mut opening = Vec::new();
    file.seek(SeekFrom::Start(at))?;
    file.by_ref().take(8).read_to_end(&mut opening)?;
    Ok(OPENINGS.iter().any(|known| opening.starts_with(known)) || opening.get(4..8) == Some(b"ftyp"))
}

/// The ID3v2 tag at the start of a file, footer included.
pub(super) fn opening_tag<R: Read + Seek>(file: &mut R, size: u64) -> Result<Option<Vec<u8>>> {
    if size < HEAD as u64 {
        return Ok(None);
    }
    let head = read_at(file, 0, HEAD as u64)?;
    if !head.starts_with(b"ID3") {
        return Ok(None);
    }
    Ok(Some(read_at(file, 0, whole_length(&head)? as u64)?))
}

/// What a tag's header says it takes, itself and its footer included.
fn whole_length(head: &[u8]) -> Result<usize> {
    // Some programs wrote a plain number there: the tag would end too early.
    ensure!(head[6..10].iter().all(|b| b & 0x80 == 0), DAMAGED);
    let footer = if head[3] == 4 && head[5] & 0x10 != 0 { HEAD } else { 0 };
    Ok(HEAD + syncsafe(&head[6..10]) + footer)
}

/// The length of the tag that opens `bytes` (0: no bytes at all).
pub(super) fn length(bytes: &[u8]) -> Result<usize> {
    if bytes.is_empty() {
        return Ok(0);
    }
    ensure!(bytes.len() >= HEAD && bytes.starts_with(b"ID3"), DAMAGED);
    let length = whole_length(bytes)?;
    ensure!(length <= bytes.len(), DAMAGED);
    Ok(length)
}

/// The tag with the changes made (`old` empty: a new v2.4 one). Empty = no frame left. `padded`: with room after its frames.
pub(super) fn edited(old: &[u8], changes: &Changes, padded: bool) -> Result<Vec<u8>> {
    let mut tag = if old.is_empty() { Tag { version: 4, revision: 0, unsynchronised: false, frames: Vec::new() } } else { Tag::read(old)? };
    let was_empty = tag.frames.is_empty();
    tag.change(changes)?;
    if tag.frames.is_empty() {
        return Ok(if was_empty { old.to_vec() } else { Vec::new() });
    }
    let mut frames = Vec::new();
    for frame in &tag.frames {
        frames.extend(&frame.id);
        let length = frame.body.len() as u32;
        match tag.version {
            2 => {
                ensure!(length < 1 << 24, DAMAGED);
                frames.extend(&length.to_be_bytes()[1..]);
            }
            3 => frames.extend(length.to_be_bytes()),
            _ => frames.extend(to_syncsafe(length)?),
        }
        if tag.version > 2 {
            frames.extend(frame.flags);
        }
        frames.extend(&frame.body);
    }
    if padded {
        frames.resize(frames.len() + room(frames.len(), old.len().saturating_sub(HEAD)), 0);
    }
    let mut out = b"ID3".to_vec();
    out.extend([tag.version, tag.revision, if tag.unsynchronised { 0x80 } else { 0 }]);
    out.extend(to_syncsafe(frames.len() as u32)?);
    out.extend(frames);
    ensure!(out.len() as u64 <= TAG_MAX, DAMAGED);
    Ok(out)
}

fn to_syncsafe(n: u32) -> Result<[u8; 4]> {
    ensure!(n < 1 << 28, DAMAGED);
    Ok([(n >> 21) as u8 & 0x7f, (n >> 14) as u8 & 0x7f, (n >> 7) as u8 & 0x7f, n as u8 & 0x7f])
}

/// The zero put after each 0xFF taken off.
fn synchronised(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len());
    for (i, &byte) in bytes.iter().enumerate() {
        if byte != 0 || i == 0 || bytes[i - 1] != 0xff {
            out.push(byte);
        }
    }
    out
}

/// No 0xFF followed by what could pass for an MP3 frame, nor by a zero that reading would take off.
fn unsynchronised(bytes: &[u8]) -> Vec<u8> {
    let mut out = Vec::with_capacity(bytes.len());
    for (i, &byte) in bytes.iter().enumerate() {
        out.push(byte);
        if byte == 0xff && bytes.get(i + 1).is_none_or(|&next| next == 0 || next >= 0xe0) {
            out.push(0);
        }
    }
    out
}

/// The frames of a tag's body, up to its padding. None = not to the last byte.
fn frames(body: &[u8], version: u8, syncsafe_sizes: bool) -> Option<Vec<Frame>> {
    let (id_length, head) = if version == 2 { (3, 6) } else { (4, 10) };
    let mut out = Vec::new();
    let mut rest = body;
    while rest.first().is_some_and(|&b| b != 0) {
        let header = rest.get(..head)?;
        let id = &header[..id_length];
        // iTunes closes three-letter names with a space or a zero in the later versions.
        let named = id[..3].iter().all(|b| b.is_ascii_uppercase() || b.is_ascii_digit()) && id.get(3).is_none_or(|b| b.is_ascii_uppercase() || b.is_ascii_digit() || matches!(b, 0 | b' '));
        if !named {
            return None;
        }
        let size = match version {
            2 => u32::from_be_bytes([0, header[3], header[4], header[5]]) as usize,
            _ if syncsafe_sizes && header[4..8].iter().any(|b| b & 0x80 != 0) => return None,
            _ if syncsafe_sizes => syncsafe(&header[4..8]),
            _ => u32::from_be_bytes([header[4], header[5], header[6], header[7]]) as usize,
        };
        let content = rest.get(head..head.checked_add(size)?)?;
        out.push(Frame { id: id.to_vec(), flags: if version == 2 { [0, 0] } else { [header[8], header[9]] }, body: content.to_vec() });
        rest = &rest[head + size..];
    }
    rest.iter().all(|&b| b == 0).then_some(out)
}

impl Tag {
    fn read(bytes: &[u8]) -> Result<Tag> {
        let (version, revision, flags) = (bytes[3], bytes[4], bytes[5]);
        // v2.2's 0x40: a compression never defined.
        ensure!((2..=4).contains(&version) && !(version == 2 && flags & 0x40 != 0), DAMAGED);
        let whole = &bytes[HEAD..HEAD + syncsafe(&bytes[6..10])];
        let body = if version < 4 && flags & 0x80 != 0 { Cow::Owned(synchronised(whole)) } else { Cow::Borrowed(whole) };
        // The extended header holds a checksum and sizes that no longer fit, no field: left out.
        let skip = if version == 2 || flags & 0x40 == 0 {
            0
        } else {
            ensure!(body.len() >= 4, DAMAGED);
            if version == 4 { syncsafe(&body[..4]) } else { 4 + u32::from_be_bytes([body[0], body[1], body[2], body[3]]) as usize }
        };
        let body = body.get(skip..).ok_or_else(|| anyhow::anyhow!(DAMAGED))?;
        // Old iTunes wrote v2.4 sizes as plain numbers.
        let frames = frames(body, version, version == 4).or_else(|| (version == 4).then(|| frames(body, version, false)).flatten());
        let Some(frames) = frames else { bail!(DAMAGED) };
        Ok(Tag { version, revision, unsynchronised: version == 4 && flags & 0x80 != 0, frames })
    }

    fn id(&self, v22: &str, later: &str) -> Vec<u8> {
        if self.version == 2 { v22.into() } else { later.into() }
    }

    /// A frame's body as it reads. A compressed or encrypted one is refused.
    fn plain<'a>(&self, frame: &'a Frame) -> Result<Cow<'a, [u8]>> {
        let how = frame.flags[1];
        let (skip, unsynchronised) = match self.version {
            4 => {
                ensure!(how & PACKED == 0, DAMAGED);
                (usize::from(how & GROUPED != 0) + if how & LENGTH_GIVEN != 0 { 4 } else { 0 }, how & UNSYNCHRONISED != 0 || self.unsynchronised)
            }
            3 => {
                ensure!(how & 0xc0 == 0, DAMAGED);
                (usize::from(how & 0x20 != 0), false)
            }
            _ => (0, false),
        };
        let body = frame.body.get(skip..).ok_or_else(|| anyhow::anyhow!(DAMAGED))?;
        Ok(if unsynchronised { Cow::Owned(synchronised(body)) } else { Cow::Borrowed(body) })
    }

    fn frame(&self, id: Vec<u8>, body: Vec<u8>) -> Frame {
        if self.unsynchronised { Frame { id, flags: [0, UNSYNCHRONISED], body: unsynchronised(&body) } } else { Frame { id, flags: [0, 0], body } }
    }

    /// The encoding byte for these texts, the one every reader of this version knows.
    fn encoding(&self, texts: &[&str]) -> u8 {
        match self.version {
            4 => 3,
            _ if texts.iter().all(|t| t.is_ascii()) => 0,
            _ => 1,
        }
    }

    /// The first frame of this name becomes `value` and the others go; none there: added at the end.
    fn set_text(&mut self, id: Vec<u8>, value: Option<&str>) {
        let new = value.map(|v| {
            let encoding = self.encoding(&[v]);
            self.frame(id.clone(), [vec![encoding], encoded(v, encoding)].concat())
        });
        let at = self.frames.iter().position(|f| f.id == id).unwrap_or(self.frames.len());
        self.frames.retain(|f| f.id != id);
        if let Some(new) = new {
            self.frames.insert(at, new);
        }
    }

    fn text_of(&self, id: &[u8]) -> Result<String> {
        self.frames.iter().find(|f| f.id == id).map_or(Ok(String::new()), |f| Ok(id3_text(&self.plain(f)?)))
    }

    fn change(&mut self, changes: &Changes) -> Result<()> {
        for (field, v22, later) in [
            (Field::Title, "TT2", "TIT2"),
            (Field::Artist, "TP1", "TPE1"),
            (Field::Album, "TAL", "TALB"),
            (Field::Genre, "TCO", "TCON"),
            (Field::Tempo, "TBP", "TBPM"),
            (Field::Key, "TKE", "TKEY"),
        ] {
            if let Some(value) = changes.of(field) {
                self.set_text(self.id(v22, later), value);
            }
        }
        for (v22, later, number, total) in [("TRK", "TRCK", Field::Track, Some(Field::TrackTotal)), ("TPA", "TPOS", Field::Disc, None)] {
            let (number, total) = (changes.of(number), total.and_then(|t| changes.of(t)));
            if number.is_some() || total.is_some() {
                let id = self.id(v22, later);
                let value = numbered(&self.text_of(&id)?, number, total);
                self.set_text(id, value.as_deref());
            }
        }
        if let Some(value) = changes.of(Field::Year) {
            self.set_year(value);
        }
        if let Some(value) = changes.of(Field::AlbumArtist) {
            self.set_album_artist(value)?;
        }
        if let Some(value) = changes.of(Field::Lyrics) {
            self.set_lyrics(value)?;
        }
        match &changes.cover {
            None => Ok(()),
            Some(cover) => self.set_cover(cover.as_ref()),
        }
    }

    /// The year alone: the day and the time of another year go with it. Some tags have the other version's frame.
    fn set_year(&mut self, value: Option<&str>) {
        let (main, other) = match self.version {
            2 => ("TYE", "TYE"),
            3 => ("TYER", "TDRC"),
            _ => ("TDRC", "TYER"),
        };
        if other != main && self.frames.iter().any(|f| f.id == other.as_bytes()) {
            self.set_text(other.into(), value);
        }
        self.set_text(main.into(), value);
        self.frames.retain(|f| !matches!(f.id.as_slice(), b"TDA" | b"TIM" | b"TDAT" | b"TIME"));
    }

    /// Its frame, and the free ones other players keep it in, where they are there.
    fn set_album_artist(&mut self, value: Option<&str>) -> Result<()> {
        let mut twins = Vec::new();
        for (at, frame) in self.frames.iter().enumerate() {
            if matches!(frame.id.as_slice(), b"TXX" | b"TXXX") {
                let Ok(body) = self.plain(frame) else { continue };
                let Some((&encoding, rest)) = body.split_first() else { continue };
                let (name, _) = ended(rest, encoding);
                let text = id3_text(&[&[encoding], name].concat());
                if ["ALBUMARTIST", "ALBUM ARTIST"].iter().any(|n| text.eq_ignore_ascii_case(n)) {
                    twins.push((at, text));
                }
            }
        }
        for (at, name) in twins.iter().rev() {
            match value {
                None => drop(self.frames.remove(*at)),
                Some(value) => {
                    let encoding = self.encoding(&[name, value]);
                    let body = [vec![encoding], encoded(name, encoding), end(encoding).to_vec(), encoded(value, encoding)].concat();
                    self.frames[*at] = self.frame(self.frames[*at].id.clone(), body);
                }
            }
        }
        self.set_text(self.id("TP2", "TPE2"), value);
        Ok(())
    }

    /// The first lyrics, their language and name kept: the ones the app shows. Others (a translation) stay.
    fn set_lyrics(&mut self, value: Option<&str>) -> Result<()> {
        let id = self.id("ULT", "USLT");
        let at = self.frames.iter().position(|f| f.id == id);
        let Some(value) = value else {
            at.map(|at| self.frames.remove(at));
            return Ok(());
        };
        let (mut language, mut name) = (b"XXX".to_vec(), String::new());
        if let Some(at) = at {
            let body = self.plain(&self.frames[at])?;
            ensure!(body.len() >= 4, DAMAGED);
            language = body[1..4].to_vec();
            name = id3_text(&[&body[..1], ended(&body[4..], body[0]).0].concat());
        }
        let encoding = self.encoding(&[&name, value]);
        let new = self.frame(id, [vec![encoding], language, encoded(&name, encoding), end(encoding).to_vec(), encoded(value, encoding)].concat());
        match at {
            Some(at) => self.frames[at] = new,
            None => self.frames.push(new),
        }
        Ok(())
    }

    fn set_cover(&mut self, cover: Option<&Cover>) -> Result<()> {
        let id = self.id("PIC", "APIC");
        let mut pictures = Vec::new();
        for (at, frame) in self.frames.iter().enumerate().filter(|(_, f)| f.id == id) {
            pictures.push((at, picture_type(&self.plain(frame)?, self.version)?));
        }
        let front = pictures.iter().find(|(_, kind)| *kind == FRONT);
        let Some(cover) = cover else {
            if let Some((at, _)) = front.or(pictures.first()) {
                self.frames.remove(*at);
            }
            return Ok(());
        };
        let kind = match (self.version, cover.mime) {
            (2, "image/png") => b"PNG".to_vec(),
            (2, "image/jpeg") => b"JPG".to_vec(),
            (2, _) => bail!("This file's old tags only take a PNG or JPEG cover"),
            (_, mime) => [mime.as_bytes(), &[0]].concat(),
        };
        let new = self.frame(id, [vec![0], kind, vec![FRONT, 0], cover.bytes.clone()].concat());
        match front {
            Some((at, _)) => self.frames[*at] = new,
            // Before the others: many players show the first picture, whatever its kind.
            None => self.frames.insert(pictures.first().map_or(self.frames.len(), |(at, _)| *at), new),
        }
        Ok(())
    }
}

fn picture_type(body: &[u8], version: u8) -> Result<u8> {
    let at = if version == 2 { Some(4) } else { body.iter().skip(1).position(|&b| b == 0).map(|end| end + 2) };
    at.and_then(|at| body.get(at)).copied().ok_or_else(|| anyhow::anyhow!(DAMAGED))
}

fn encoded(text: &str, encoding: u8) -> Vec<u8> {
    match encoding {
        1 => [0xff, 0xfe].into_iter().chain(text.encode_utf16().flat_map(u16::to_le_bytes)).collect(),
        _ => text.as_bytes().to_vec(),
    }
}

/// What closes a text of this encoding.
fn end(encoding: u8) -> &'static [u8] {
    if matches!(encoding, 1 | 2) { &[0, 0] } else { &[0] }
}

/// A closed text and what follows it (a text never closed takes everything).
fn ended(bytes: &[u8], encoding: u8) -> (&[u8], &[u8]) {
    let mark = end(encoding);
    match bytes.chunks_exact(mark.len()).position(|c| c == mark) {
        Some(at) => (&bytes[..at * mark.len()], &bytes[(at + 1) * mark.len()..]),
        None => (bytes, &[]),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_text_set_apart_from_the_sound_reads_back_the_same() {
        for plain in [&[0xff, 0, 1][..], &[0xff, 0xe0, 0xff, 0xff, 0], &[1, 0xff], &[0xff, 0x7f]] {
            assert_eq!(synchronised(&unsynchronised(plain)), plain);
        }
        assert_eq!(unsynchronised(&[0xff, 0xfb]), [0xff, 0, 0xfb]);
    }

    /// v2.4, all of it unsynchronised: the new frames are too, the others stay byte for byte.
    #[test]
    fn an_unsynchronised_tag_stays_one() {
        let private = b"PRIV\0\0\0\x07\0\x02o\0\xff\0\xe0\xff\0";
        let old = [&b"ID3\x04\0\x80\0\0\0\x11"[..], private].concat();
        let cover = Cover { bytes: vec![0xff, 0xd8, 0xff, 0xe0], mime: "image/jpeg" };
        let new = edited(&old, &Changes { fields: Vec::new(), cover: Some(Some(cover)) }, false).unwrap();
        assert_eq!(new[5], 0x80);
        assert_eq!(new[10..10 + private.len()], private[..]);
        assert!(new.ends_with(&[0xff, 0xd8, 0xff, 0, 0xe0]), "{new:?}");
        let tag = Tag::read(&new).unwrap();
        assert!(tag.plain(&tag.frames[1]).unwrap().ends_with(&[0xff, 0xd8, 0xff, 0xe0]));
    }
}
