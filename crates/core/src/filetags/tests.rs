//! Files made here, full of what other programs write. Each is built with its title, its lyrics and its cover as they
//! should be after the edit: the edited file must be that one, byte for byte.

use super::*;
use crate::local::{TagEdit, file_tags, lyrics, picture, write_lyrics, write_tags};
use std::io::Cursor;
use std::path::{Path, PathBuf};
use std::time::{Duration, SystemTime};

/// What the edits change.
#[derive(Clone, Copy)]
struct Song {
    title: &'static str,
    lyrics: &'static str,
    /// The last bytes of its made-up PNG.
    cover: [u8; 4],
}

const OLD: Song = Song { title: "Old", lyrics: "One line", cover: *b"back" };

fn png(end: [u8; 4]) -> Vec<u8> {
    [&b"\x89PNG\r\n\x1a\n"[..], &end].concat()
}

/// An ID3v2 tag of this version, with room after its frames when `room`.
fn id3_tag(version: u8, song: Song, room: usize) -> Vec<u8> {
    let encoding = if version == 4 { 3 } else { 0 };
    let text = |t: &str| [&[encoding], t.as_bytes()].concat();
    let syncsafe = |n: usize| [(n >> 21) as u8 & 0x7f, (n >> 14) as u8 & 0x7f, (n >> 7) as u8 & 0x7f, n as u8 & 0x7f];
    let mut frames = Vec::new();
    let mut add = |id: &str, body: &[u8]| {
        frames.extend(id.as_bytes());
        match version {
            2 => frames.extend(&(body.len() as u32).to_be_bytes()[1..]),
            3 => frames.extend((body.len() as u32).to_be_bytes()),
            _ => frames.extend(syncsafe(body.len())),
        }
        if version > 2 {
            frames.extend([0, 0]);
        }
        frames.extend(body);
    };
    let picture = |kind: u8, bytes: &[u8]| [&[0][..], if version == 2 { &b"PNG"[..] } else { b"image/png\0" }, &[kind, 0], bytes].concat();
    if version == 2 {
        add("TT2", &text(song.title));
        add("TP1", &text("Someone"));
        add("WAR", b"https://artist.example");
        add("POP", b"me@example.org\0\xc4\0\0\0\x07");
        add("ULT", &[&[0], &b"fra"[..], b"name\0", song.lyrics.as_bytes()].concat());
        add("PIC", &picture(3, &png(song.cover)));
        add("TXX", b"\0MY OWN\0mine");
    } else {
        add("TIT2", &text(song.title));
        // Two artists.
        add("TPE1", &if version == 4 { b"\x03Someone\0Other".to_vec() } else { b"\0Someone/Other".to_vec() });
        add("TXXX", &[&text("MY OWN")[..], b"\0mine"].concat());
        add("WXXX", b"\x01\xff\xfeh\0\0\0https://free.example");
        add("WCOM", b"https://shop.example");
        add("WOAR", b"https://artist.example");
        add("PRIV", b"owner\0\xff\x00\x01\xff\xe0");
        add("POPM", b"me@example.org\0\xc4");
        add("ETCO", b"\x02\x03\0\0\x03\xe8");
        add("XYZQ", b"nobody knows this one");
        add("APIC", &picture(4, b"the back"));
        add("APIC", &picture(3, &png(song.cover)));
        add("USLT", &[&[encoding], &b"fra"[..], b"name\0", song.lyrics.as_bytes()].concat());
        add("USLT", &[&[encoding], &b"eng"[..], b"translation\0", b"Another"].concat());
        let title = [&b"TIT2\0\0\0\x04\0\0"[..], &[encoding], b"One"].concat();
        add("CHAP", &[&b"c1\0\0\0\0\0\0\0\x03\xe8\xff\xff\xff\xff\xff\xff\xff\xff"[..], &title].concat());
        if version == 3 {
            add("TYER", b"\x002019");
            add("TDAT", b"\x000205");
            add("IPLS", b"\0producer\0Them\0");
        }
    }
    frames.resize(frames.len() + room, 0);
    [&b"ID3"[..], &[version, 0, 0], &syncsafe(frames.len()), &frames].concat()
}

/// Silent MPEG frames after the tag.
fn mp3(version: u8, song: Song) -> Vec<u8> {
    let mut out = id3_tag(version, song, 200);
    for _ in 0..8 {
        out.extend([0xff, 0xfb, 0x90, 0]);
        out.resize(out.len() + 413, 0);
    }
    out
}

fn wav(song: Song) -> Vec<u8> {
    let chunk = |name: &[u8; 4], body: &[u8]| [&name[..], &(body.len() as u32).to_le_bytes(), body, &vec![0; body.len() % 2]].concat();
    let info = [&b"INFO"[..], &chunk(b"ICMT", b"kept"), &chunk(b"INAM", format!("{}\0", song.title).as_bytes()), &chunk(b"IENG", b"odd")].concat();
    let body = [
        &b"WAVE"[..],
        &chunk(b"fmt ", &[1, 0, 1, 0, 0x40, 0x1f, 0, 0, 0x80, 0x3e, 0, 0, 2, 0, 16, 0]),
        &chunk(b"bext", b"a broadcast's own data"),
        &chunk(b"id3 ", &id3_tag(4, song, 0)),
        &chunk(b"data", &[7; 1600]),
        &chunk(b"LIST", &info),
        &chunk(b"cue ", &[0; 4]),
    ]
    .concat();
    [&b"RIFF"[..], &(body.len() as u32).to_le_bytes(), &body].concat()
}

fn comments(song: Song) -> Vec<u8> {
    let title = format!("TITLE={}", song.title);
    let words = format!("LYRICS={}", song.lyrics);
    let entries = [
        "encoder=another program", &title, "ARTIST=Someone", "ARTIST=Other", "RATING:me@example.org=80", "FMPS_RATING=0.8", "MY OWN FIELD=mine", "lowercase=yes", "MANY=1", "MANY=2", "EMPTY=",
        "CHAPTER001=00:00:01.000", "CHAPTER001NAME=One", "WEBSITE=https://artist.example", "KEY=Am", &words, "UNSYNCEDLYRICS=Plain words", "no equal sign",
    ];
    let sized = |t: &str| [&(t.len() as u32).to_le_bytes()[..], t.as_bytes()].concat();
    [sized("a vendor"), (entries.len() as u32).to_le_bytes().to_vec(), entries.iter().flat_map(|e| sized(e)).collect()].concat()
}

fn flac_picture(kind: u8, bytes: &[u8]) -> Vec<u8> {
    [&[0, 0, 0, kind, 0, 0, 0, 9], &b"image/png"[..], &[0; 20], &(bytes.len() as u32).to_be_bytes(), bytes].concat()
}

fn flac(song: Song) -> Vec<u8> {
    let info = [&[0x10, 0, 0x10, 0, 0, 0, 0, 0, 0, 0][..], &((8000u64 << 44) | (15 << 36) | 8000).to_be_bytes(), &[0; 16]].concat();
    let blocks = [(0, info), (2, b"APPLanother program's".to_vec()), (4, comments(song)), (6, flac_picture(4, b"the back")), (6, flac_picture(3, &png(song.cover))), (1, vec![0; 300])];
    let mut out = b"fLaC".to_vec();
    for (kind, body) in blocks {
        out.push(if kind == 1 { 0x81 } else { kind });
        out.extend(&(body.len() as u32).to_be_bytes()[1..]);
        out.extend(body);
    }
    out.extend([0xff, 0xf8]);
    out.extend([5; 500]);
    out
}

/// An Ogg of this kind: its headers, then three pages of sound.
fn ogg(opus: bool, song: Song) -> Vec<u8> {
    use base64::{Engine, engine::general_purpose::STANDARD};
    let (first, mark, setup): (Vec<u8>, &[u8], Option<Vec<u8>>) = if opus {
        ([&b"OpusHead\x01\x01"[..], &[0, 0, 0x80, 0xbb, 0, 0, 0, 0, 0]].concat(), b"OpusTags", None)
    } else {
        ([&b"\x01vorbis"[..], &[0, 0, 0, 0, 1, 0x40, 0x1f, 0, 0], &[0; 4], &8000u32.to_le_bytes(), &[0; 4], &[0xb8, 1]].concat(), b"\x03vorbis", Some([&b"\x05vorbis"[..], &[9; 700]].concat()))
    };
    let mut list = comments(song);
    let picture = format!("METADATA_BLOCK_PICTURE={}", STANDARD.encode(flac_picture(3, &png(song.cover))));
    let count = 8 + 4;
    let entries = u32::from_le_bytes([list[count], list[count + 1], list[count + 2], list[count + 3]]) + 1;
    list[count..count + 4].copy_from_slice(&entries.to_le_bytes());
    list.extend((picture.len() as u32).to_le_bytes());
    list.extend(picture.as_bytes());
    // Vorbis' closing bit, or what an Opus file may keep there.
    list.push(1);
    let mut headers = vec![[mark, &list].concat()];
    headers.extend(setup);
    let mut out = ogg::laid(&[first], 77, u32::MAX).0;
    out[5] = 2;
    let (pages, count) = ogg::laid(&headers, 77, 0);
    out.extend(pages);
    for i in 0..3 {
        out.extend(ogg::laid(&[vec![i as u8 + 1; 900]], 77, count + i).0);
    }
    out
}

fn boxed(name: &[u8; 4], body: &[u8]) -> Vec<u8> {
    [&(body.len() as u32 + 8).to_be_bytes()[..], name, body].concat()
}

const SOUND: &[u8] = b"the sound itself";

/// An M4A whose tags come before the sound. `fragments`: one written in pieces.
fn m4a(song: Song, room: usize, fragments: bool) -> Vec<u8> {
    let data = |kind: u8, value: &[u8]| boxed(b"data", &[&[0, 0, 0, kind, 0, 0, 0, 0], value].concat());
    let free = |mean: &[u8], name: &[u8], values: &[Vec<u8>]| boxed(b"----", &[boxed(b"mean", &[&[0; 4], mean].concat()), boxed(b"name", &[&[0; 4], name].concat()), values.concat()].concat());
    let items = [
        boxed(b"\xa9nam", &data(1, song.title.as_bytes())),
        boxed(b"\xa9ART", &[data(1, b"Someone"), data(1, b"Other")].concat()),
        boxed(b"tmpo", &data(21, &[0, 120])),
        boxed(b"rtng", &data(21, &[1])),
        free(b"com.apple.iTunes", b"MY OWN", &[data(1, b"one"), data(1, b"two")]),
        free(b"org.other", b"URL", &[data(1, b"https://artist.example")]),
        free(b"com.apple.iTunes", b"binary", &[data(0, &[0, 1, 0xff])]),
        boxed(b"a-b!", &data(1, b"nobody knows this one")),
        boxed(b"covr", &[data(14, &png(song.cover)), data(13, b"the back")].concat()),
        boxed(b"\xa9lyr", &data(1, song.lyrics.as_bytes())),
    ]
    .concat();
    let meta = [vec![0; 4], boxed(b"hdlr", b"\0\0\0\0\0\0\0\0mdirappl\0\0\0\0\0\0\0\0\0"), boxed(b"ilst", &items), boxed(b"free", &vec![0; room])].concat();
    let udta = [boxed(b"chpl", b"\x01\0\0\0\0\0\0\0\x01\0\0\0\0\0\0\0\0\x03One"), boxed(b"meta", &meta)].concat();
    let build = |place: u32| {
        let table = boxed(b"stco", &[&[0, 0, 0, 0, 0, 0, 0, 1][..], &place.to_be_bytes()].concat());
        let sample = boxed(b"mp4a", &[&[0, 0, 0, 0, 0, 0, 0, 1][..], &[0; 8], &[0, 1, 0, 16, 0, 0, 0, 0, 0x1f, 0x40, 0, 0]].concat());
        let stsd = boxed(b"stsd", &[&[0, 0, 0, 0, 0, 0, 0, 1][..], &sample].concat());
        let minf = boxed(b"minf", &boxed(b"stbl", &[stsd, table].concat()));
        let mdhd = boxed(b"mdhd", &[&[0; 12][..], &8000u32.to_be_bytes(), &8000u32.to_be_bytes(), &[0; 4]].concat());
        let mdia = boxed(b"mdia", &[mdhd, boxed(b"hdlr", b"\0\0\0\0\0\0\0\0soun\0\0\0\0\0\0\0\0\0\0\0\0\0"), minf].concat());
        let mut moov = [boxed(b"trak", &mdia), boxed(b"udta", &udta)].concat();
        if fragments {
            moov.extend(boxed(b"mvex", &[]));
        }
        [boxed(b"ftyp", b"M4A \0\0\0\0M4A "), boxed(b"moov", &moov)].concat()
    };
    let place = build(0).len() as u32 + 8;
    [build(place), boxed(b"mdat", SOUND)].concat()
}

type Build = fn(Song) -> Vec<u8>;
const FILES: [(&str, Build); 8] = [
    ("v22.mp3", |song| mp3(2, song)),
    ("v23.mp3", |song| mp3(3, song)),
    ("v24.mp3", |song| mp3(4, song)),
    ("song.wav", wav),
    ("song.flac", flac),
    ("song.ogg", |song| ogg(false, song)),
    ("song.opus", |song| ogg(true, song)),
    ("song.m4a", |song| m4a(song, 300, false)),
];

fn written(folder: &Path, name: &str, bytes: &[u8]) -> PathBuf {
    let path = folder.join(name);
    std::fs::write(&path, bytes).unwrap();
    path
}

/// The same bytes, or where they part.
fn assert_same(name: &str, edited: &Path, wanted: &[u8]) {
    let edited = std::fs::read(edited).unwrap();
    let at = edited.iter().zip(wanted).position(|(a, b)| a != b).unwrap_or(edited.len().min(wanted.len()));
    let near = |bytes: &[u8]| String::from_utf8_lossy(&bytes[at.saturating_sub(20).min(bytes.len())..(at + 40).min(bytes.len())]).into_owned();
    assert!(edited == wanted, "{name}: {} bytes for {}, apart at {at}: {:?} for {:?}", edited.len(), wanted.len(), near(&edited), near(wanted));
}

#[test]
fn an_edit_changes_what_it_means_to_and_no_other_byte() {
    let folder = tempfile::tempdir().unwrap();
    for (name, build) in FILES {
        let path = written(folder.path(), name, &build(OLD));
        // As Edit song info sends one song: its artist too, as shown (the first of two).
        let artist = file_tags(&path).artist;
        assert!(artist.is_some(), "{name}");
        write_tags(&path, &TagEdit { title: Some("New".into()), artist, ..Default::default() }).unwrap_or_else(|e| panic!("{name}: {e:#}"));
        let song = Song { title: "New", ..OLD };
        assert_same(name, &path, &build(song));

        write_lyrics(&path, "New line").unwrap();
        let song = Song { lyrics: "New line", ..song };
        assert_same(name, &path, &build(song));
        assert_eq!(lyrics(&path).as_deref(), Some("New line"), "{name}");

        write_tags(&path, &TagEdit { cover: Some(png(*b"new!")), ..Default::default() }).unwrap();
        assert_same(name, &path, &build(Song { cover: *b"new!", ..song }));
        assert_eq!(picture(&path), Some((png(*b"new!"), "image/png".to_string())), "{name}");
    }
    assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), FILES.len(), "no copy left");
}

#[test]
fn an_edit_that_changes_nothing_writes_nothing() {
    let folder = tempfile::tempdir().unwrap();
    let long_ago = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000_000);
    for (name, build) in FILES {
        let path = written(folder.path(), name, &build(OLD));
        std::fs::OpenOptions::new().write(true).open(&path).unwrap().set_modified(long_ago).unwrap();
        let shown = file_tags(&path);
        write_tags(&path, &TagEdit { title: shown.title, artist: shown.artist, year: shown.year, bpm: shown.bpm, key: shown.key, album: Some(String::new()), ..Default::default() }).unwrap();
        write_lyrics(&path, OLD.lyrics).unwrap();
        write_tags(&path, &TagEdit::default()).unwrap();
        assert_eq!(std::fs::metadata(&path).unwrap().modified().unwrap(), long_ago, "{name}");
        assert_same(name, &path, &build(OLD));
    }
}

/// Every field in every kind, read back as asked (a slash is no second artist), then taken off.
#[test]
fn every_field_is_written_and_taken_off() {
    let folder = tempfile::tempdir().unwrap();
    let text = |t: &str| Some(t.to_string());
    for (name, build) in FILES {
        let path = written(folder.path(), name, &build(OLD));
        let all = TagEdit {
            title: text("Été 夜"),
            artist: text("AC/DC"),
            album: text("Record"),
            album_artist: text("Various"),
            genre: text("Rock"),
            year: Some(1999),
            track: Some(3),
            track_total: Some(12),
            disc: Some(2),
            bpm: Some(128),
            key: text("8A"),
            ..Default::default()
        };
        write_tags(&path, &all).unwrap_or_else(|e| panic!("{name}: {e:#}"));
        let shown = file_tags(&path);
        let want = crate::local::FileTags { title: all.title, artist: all.artist, album: all.album, album_artist: all.album_artist, genre: all.genre, year: all.year, track: all.track, track_total: all.track_total, disc: all.disc, bpm: all.bpm, key: all.key };
        assert_eq!(shown, want, "{name}");
        let none = TagEdit { album: text(""), album_artist: text(""), genre: text(""), year: Some(0), track: Some(0), track_total: Some(0), disc: Some(0), bpm: Some(0), key: text(""), ..Default::default() };
        write_tags(&path, &none).unwrap();
        assert_eq!(file_tags(&path), crate::local::FileTags { title: want.title, artist: want.artist, ..Default::default() }, "{name}");
    }
}

/// Every place in the sound's table still leads to the sound.
#[test]
fn an_m4a_whose_tags_grow_still_finds_its_sound() {
    let folder = tempfile::tempdir().unwrap();
    let path = written(folder.path(), "a.m4a", &m4a(OLD, 0, false));
    let title = "A much longer title ".repeat(20);
    write_tags(&path, &TagEdit { title: Some(title.clone()), ..Default::default() }).unwrap();
    assert_eq!(file_tags(&path).title.as_deref(), Some(title.trim()));
    let bytes = std::fs::read(&path).unwrap();
    let at = bytes.windows(4).position(|w| w == b"stco").unwrap() + 12;
    let place = u32::from_be_bytes(bytes[at..at + 4].try_into().unwrap()) as usize;
    assert_eq!(&bytes[place..], SOUND);
    assert_eq!(crate::chapters::read_chapters(&mut Cursor::new(bytes)).len(), 1);
}

#[test]
fn an_ogg_with_more_pages_numbers_them_all_and_comes_back_the_same() {
    let folder = tempfile::tempdir().unwrap();
    let without = |opus| {
        let path = written(folder.path(), "a.ogg", &ogg(opus, OLD));
        write_tags(&path, &TagEdit { remove_cover: true, ..Default::default() }).unwrap();
        path
    };
    for opus in [false, true] {
        let path = without(opus);
        let before = std::fs::read(&path).unwrap();
        // Over two pages of text.
        write_tags(&path, &TagEdit { cover: Some([png(*b"big!"), vec![3; 120_000]].concat()), ..Default::default() }).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        let (mut at, mut pages) = (0, 0u32);
        while at < bytes.len() {
            let segments = usize::from(bytes[at + 26]);
            assert_eq!(bytes[at + 18..at + 22], pages.to_le_bytes(), "page {pages}");
            at += 27 + segments + bytes[at + 27..at + 27 + segments].iter().map(|&s| usize::from(s)).sum::<usize>();
            pages += 1;
        }
        assert!(pages > 6, "{pages}");
        write_tags(&path, &TagEdit { remove_cover: true, ..Default::default() }).unwrap();
        assert_same("a.ogg", &path, &before);
    }
}

#[test]
fn a_file_that_cannot_be_edited_safely_stays_as_it_was() {
    let folder = tempfile::tempdir().unwrap();
    let edit = TagEdit { title: Some("A longer title".into()), ..Default::default() };
    let pieces = m4a(OLD, 0, true);
    let path = written(folder.path(), "pieces.m4a", &pieces);
    assert!(write_tags(&path, &edit).unwrap_err().to_string().contains("fragments"));
    assert_same("pieces.m4a", &path, &pieces);

    let path = written(folder.path(), "locked.flac", &flac(OLD));
    let mut permissions = std::fs::metadata(&path).unwrap().permissions();
    permissions.set_readonly(true);
    std::fs::set_permissions(&path, permissions.clone()).unwrap();
    let refused = write_tags(&path, &edit);
    #[allow(clippy::permissions_set_readonly_false)]
    permissions.set_readonly(false);
    std::fs::set_permissions(&path, permissions).unwrap();
    assert_eq!(refused.unwrap_err().to_string(), "This file is read-only");
    assert_same("locked.flac", &path, &flac(OLD));
    assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 2, "no copy left");
}

/// The app reads the new kind first: what the old one says must not vanish from it.
#[test]
fn an_mp3_with_an_old_tag_only_keeps_what_it_shows() {
    let folder = tempfile::tempdir().unwrap();
    let mut bytes = mp3(4, OLD);
    bytes.drain(..id3_tag(4, OLD, 200).len());
    let mut old = b"TAG".to_vec();
    for (text, end) in [("Old title", 33), ("Someone", 63), ("Record", 93), ("1999", 97), ("", 127)] {
        old.extend(text.as_bytes());
        old.resize(end, 0);
    }
    old.push(255);
    bytes.extend(&old);
    let path = written(folder.path(), "a.mp3", &bytes);
    let before = file_tags(&path);
    assert_eq!((before.title.as_deref(), before.album.as_deref(), before.artist.as_deref()), (Some("Old title"), Some("Record"), Some("Someone")));
    write_tags(&path, &TagEdit { title: Some("New".into()), ..Default::default() }).unwrap();
    assert_eq!(file_tags(&path), crate::local::FileTags { title: Some("New".into()), ..before });
    assert!(std::fs::read(&path).unwrap().ends_with(&old));
}

fn change(field: Field, value: &str) -> Changes {
    Changes { fields: vec![(field, Some(value.to_string()))], cover: None }
}

/// The file with a new title, planned and applied in memory; None when refused.
fn retitled(kind: FileType, bytes: &[u8]) -> Option<Vec<u8>> {
    applied(bytes, &plan(&mut Cursor::new(bytes), kind, &change(Field::Title, &"A longer title ".repeat(9_000)), false).ok()?)
}

/// Each page of an Ogg.
fn pages(mut bytes: &[u8]) -> Vec<Vec<u8>> {
    let mut out = Vec::new();
    while !bytes.is_empty() {
        let segments = usize::from(bytes[26]);
        let (page, rest) = bytes.split_at(27 + segments + bytes[27..27 + segments].iter().map(|&s| usize::from(s)).sum::<usize>());
        out.push(page.to_vec());
        bytes = rest;
    }
    out
}

/// Two files joined, even under the same serial: the second one's pages have their own numbers.
#[test]
fn an_ogg_joined_to_another_leaves_the_other_as_it_was() {
    let second = ogg(true, OLD);
    let new = retitled(FileType::Opus, &[ogg(true, OLD), second.clone()].concat()).unwrap();
    assert!(new.ends_with(&second));
}

/// A page damaged on the disk is skipped by players: a right checksum would let its noise through.
#[test]
fn a_damaged_ogg_page_stays_known_as_damaged() {
    let mut old = ogg(true, OLD);
    let last = pages(&old).last().unwrap().clone();
    let end = old.len() - 1;
    old[end] ^= 0x55;
    let new = retitled(FileType::Opus, &old).unwrap();
    assert_eq!(pages(&new).last().unwrap()[22..26], last[22..26]);
}

#[test]
fn a_wav_without_its_size_or_with_unknown_data_after_its_tag_is_refused() {
    let mut cut_short = wav(OLD);
    cut_short[4..8].fill(0);
    assert!(retitled(FileType::Wav, &cut_short).is_none());

    let tag = [id3_tag(4, OLD, 0), b"what is this".to_vec()].concat();
    let body = [&b"WAVEid3 "[..], &(tag.len() as u32).to_le_bytes(), &tag].concat();
    assert!(retitled(FileType::Wav, &[&b"RIFF"[..], &(body.len() as u32).to_le_bytes(), &body].concat()).is_none());
}

/// A WAV of an INFO block, and of a tag when there is one.
fn info_wav(info: &[(&[u8; 4], &[u8])], tag: Option<&[u8]>) -> Vec<u8> {
    let chunk = |name: &[u8; 4], body: &[u8]| [&name[..], &(body.len() as u32).to_le_bytes(), body, &vec![0; body.len() % 2]].concat();
    let info = [b"INFO".to_vec(), info.iter().flat_map(|(name, value)| chunk(name, value)).collect()].concat();
    let body = [
        &b"WAVE"[..],
        &chunk(b"fmt ", &[1, 0, 1, 0, 0x40, 0x1f, 0, 0, 0x80, 0x3e, 0, 0, 2, 0, 16, 0]),
        &chunk(b"LIST", &info),
        &chunk(b"data", &[7; 1601]),
        &tag.map_or(Vec::new(), |tag| chunk(b"id3 ", tag)),
    ]
    .concat();
    [&b"RIFF"[..], &(body.len() as u32).to_le_bytes(), &body].concat()
}

/// ID3 wins; what it doesn't say is INFO's, whatever wrote it.
#[test]
fn a_wav_s_info_says_what_its_tag_does_not() {
    let folder = tempfile::tempdir().unwrap();
    let tag = id3::edited(&[], &change(Field::Title, "The tag's"), false).unwrap();
    let info: [(&[u8; 4], &[u8]); 5] = [(b"INAM", b"The block's\0"), (b"IART", b"Beyonc\xe9\0"), (b"IPRT", b"3/9\0"), (b"ICRD", b"1999-05-02\0"), (b"IPRD", b" \0")];
    let shown = file_tags(&written(folder.path(), "both.wav", &info_wav(&info, Some(&tag))));
    let wanted = crate::local::FileTags { title: Some("The tag's".into()), artist: Some("Beyoncé".into()), track: Some(3), track_total: Some(9), year: Some(1999), ..Default::default() };
    assert_eq!(shown, wanted);
    let alone = file_tags(&written(folder.path(), "alone.wav", &info_wav(&info, None)));
    assert_eq!(alone, crate::local::FileTags { title: Some("The block's".into()), ..wanted });
    // The library reads the same.
    assert_eq!(crate::local::read_song(&folder.path().join("both.wav")).track.artist, "Beyoncé");
    // Russian, in its own code page: not misread.
    let other = file_tags(&written(folder.path(), "other.wav", &info_wav(&[(b"IART", b"\xca\xe8\xed\xee \xe3\xf0\xf3\xef\xef\xe0 \xea\xf0\xee\xe2\xe8\0")], Some(&tag))));
    assert_eq!(other.artist, None);
}

/// What changes in the tag changes in INFO where it says it already: nothing is added there, nothing else touched.
#[test]
fn a_wav_s_info_follows_its_tag() {
    let folder = tempfile::tempdir().unwrap();
    let tag = |changes: &[(Field, &str)]| id3::edited(&[], &Changes { fields: changes.iter().map(|(field, value)| (*field, Some(value.to_string()))).collect(), cover: None }, false).unwrap();
    let old = tag(&[(Field::Title, "Old")]);
    type Info<'a> = Vec<(&'a [u8; 4], &'a [u8])>;
    let cases: [(&str, Info, TagEdit, &[u8], Info); 7] = [
        (
            "numbers and a year, longer and shorter",
            vec![(b"INAM", b"Old\0"), (b"ISFT", b"Rec"), (b"IPRT", b"3/9\0"), (b"ICRD", b"1999-05-02\0")],
            TagEdit { title: Some("A longer one".into()), track: Some(4), year: Some(2001), genre: Some("Rock".into()), ..Default::default() },
            &tag(&[(Field::Title, "A longer one"), (Field::Genre, "Rock"), (Field::Track, "4"), (Field::Year, "2001")]),
            vec![(b"INAM", b"A longer one\0"), (b"ISFT", b"Rec"), (b"IPRT", b"4/9\0"), (b"ICRD", b"2001\0")],
        ),
        ("written twice", vec![(b"INAM", b"Old\0"), (b"ICMT", b"kept"), (b"INAM", b"Older\0")], TagEdit { title: Some("New".into()), ..Default::default() }, &tag(&[(Field::Title, "New")]), vec![(b"INAM", b"New\0"), (b"ICMT", b"kept")]),
        ("Western stays Western", vec![(b"INAM", b"Old\0"), (b"IART", b"Beyonc\xe9\0")], TagEdit { title: Some("L\u{2019}été".into()), ..Default::default() }, &tag(&[(Field::Title, "L\u{2019}été")]), vec![(b"INAM", b"L\x92\xe9t\xe9\0"), (b"IART", b"Beyonc\xe9\0")]),
        ("what it can't hold goes", vec![(b"INAM", b"Old\0"), (b"IART", b"Beyonc\xe9\0")], TagEdit { title: Some("夜".into()), ..Default::default() }, &tag(&[(Field::Title, "夜")]), vec![(b"IART", b"Beyonc\xe9\0")]),
        ("what would be misread goes", vec![(b"INAM", b"Old\0"), (b"IART", b"Beyonc\xe9\0")], TagEdit { title: Some("Ã©".into()), ..Default::default() }, &tag(&[(Field::Title, "Ã©")]), vec![(b"IART", b"Beyonc\xe9\0")]),
        ("UTF-8 stays UTF-8", vec![(b"INAM", b"Old\0"), (b"IART", "Beyoncé\0".as_bytes())], TagEdit { title: Some("夜".into()), ..Default::default() }, &tag(&[(Field::Title, "夜")]), vec![(b"INAM", "夜\0".as_bytes()), (b"IART", "Beyoncé\0".as_bytes())]),
        ("another code page, plain letters only", vec![(b"INAM", b"\xd2\xfb\0"), (b"IART", b"\xca\xe8\xed\xee\0"), (b"IPRD", b"\xc0\xeb\xfc\xe1\xee\xec\0")], TagEdit { title: Some("New".into()), artist: Some("Été".into()), ..Default::default() }, &tag(&[(Field::Title, "New"), (Field::Artist, "Été")]), vec![(b"INAM", b"New\0"), (b"IPRD", b"\xc0\xeb\xfc\xe1\xee\xec\0")]),
    ];
    for (name, before, edit, tag, after) in cases {
        let path = written(folder.path(), "a.wav", &info_wav(&before, Some(&old)));
        write_tags(&path, &edit).unwrap_or_else(|e| panic!("{name}: {e:#}"));
        assert_same(name, &path, &info_wav(&after, Some(tag)));
        assert_eq!(file_tags(&path).title, edit.title, "{name}");
    }
    // Taken off: from both, INFO doesn't bring it back.
    let path = written(folder.path(), "a.wav", &info_wav(&[(b"IPRD", b"Record\0"), (b"INAM", b"Old\0")], None));
    write_tags(&path, &TagEdit { album: Some(String::new()), ..Default::default() }).unwrap();
    assert_same("taken off", &path, &info_wav(&[(b"INAM", b"Old\0")], Some(&old)));
    // A block not made of fields is left as it is, the tag is written all the same.
    let broken = |tag: &[u8]| info_wav(&[(b"INAM", b"Old\0"), (b"\0\x01\0\0", b"?")], Some(tag));
    let changes = change(Field::Title, "New");
    let new = applied(&broken(&old), &plan(&mut Cursor::new(broken(&old)), FileType::Wav, &changes, true).unwrap()).unwrap();
    assert!(new == broken(&tag(&[(Field::Title, "New")])));
}

/// All its fields taken off: an empty block, still read. A number taken off leaves its total.
#[test]
fn a_wav_s_info_can_lose_all_it_says() {
    let folder = tempfile::tempdir().unwrap();
    let path = written(folder.path(), "a.wav", &info_wav(&[(b"INAM", b"Old\0"), (b"IPRT", b"3/9\0")], None));
    write_tags(&path, &TagEdit { track: Some(0), ..Default::default() }).unwrap();
    assert_eq!(file_tags(&path), crate::local::FileTags { title: Some("Old".into()), track_total: Some(9), ..Default::default() });
    let path = written(folder.path(), "b.wav", &info_wav(&[(b"IPRD", b"Record\0")], None));
    write_tags(&path, &TagEdit { album: Some(String::new()), ..Default::default() }).unwrap();
    assert_same("empty", &path, &info_wav(&[], None));
    assert_eq!(file_tags(&path), crate::local::FileTags::default());
}

/// A damaged block is edited as fast as any other.
#[test]
fn a_wav_s_damaged_info_is_edited_at_once() {
    let mut info: Vec<(&[u8; 4], &[u8])> = vec![(b"INAM", b"New"); 80_000];
    info.push((b"IART", b"Old"));
    let changes = Changes { fields: vec![(Field::Title, Some("New".into())), (Field::Artist, Some("Me".into()))], cover: None };
    let old = info_wav(&info, None);
    let new = applied(&old, &plan(&mut Cursor::new(&old), FileType::Wav, &changes, false).unwrap()).unwrap();
    info[80_000].1 = b"Me\0";
    let tag = id3::edited(&[], &changes, false).unwrap();
    assert!(new == info_wav(&info, Some(&tag)));
}

/// The last chunk's filler byte may be missing: the new tag still starts at an even place.
#[test]
fn a_wav_that_ends_on_an_odd_info_takes_a_tag_after_it() {
    let info = [&b"INFOINAM"[..], &4u32.to_le_bytes(), b"Old\0", b"ISFT", &3u32.to_le_bytes(), b"Rec"].concat();
    let body = [&b"WAVEdata\x02\0\0\0\x07\x07LIST"[..], &(info.len() as u32).to_le_bytes(), &info].concat();
    let old = [&b"RIFF"[..], &(body.len() as u32).to_le_bytes(), &body].concat();
    assert_eq!(old.len() % 2, 1);
    for title in ["New", "Longer"] {
        let new = applied(&old, &plan(&mut Cursor::new(&old), FileType::Wav, &change(Field::Title, title), false).unwrap()).unwrap();
        let at = new.windows(4).position(|name| name == b"id3 ").unwrap();
        assert_eq!((at % 2, new[at - 1], new[at - 2]), (0, 0, b'c'), "{title}");
        assert_eq!(u32::from_le_bytes(new[4..8].try_into().unwrap()) as usize + 8, new.len());
        assert!(plan(&mut Cursor::new(&new), FileType::Wav, &Changes::default(), true).unwrap().is_empty());
    }
}

/// The reader takes any file it doesn't know for an MP3 as soon as two bytes in it look like one.
#[test]
fn a_file_that_is_no_mp3_or_has_two_tags_gets_no_tag_put_first() {
    let unknown = [&b"OggS\0\x02\0\0\0\0\0\0\0\0\x4d\0\0\0\0\0\0\0\0\0\0\0\x01\x33\x7fFLAC"[..], &[0; 46], &mp3(4, OLD)[id3_tag(4, OLD, 200).len()..]].concat();
    let folder = tempfile::tempdir().unwrap();
    let path = written(folder.path(), "flac inside.ogg", &unknown);
    assert!(write_tags(&path, &TagEdit { title: Some("New".into()), ..Default::default() }).is_err());
    assert_same("flac inside.ogg", &path, &unknown);

    let two = [id3_tag(4, OLD, 0), mp3(4, OLD)].concat();
    let path = written(folder.path(), "two.mp3", &two);
    assert!(write_tags(&path, &TagEdit { genre: Some("Jazz".into()), ..Default::default() }).is_err());
    assert_same("two.mp3", &path, &two);
}

/// Its first letters lost, the reader finds an MP3 in its sound.
#[test]
fn a_flac_whose_opening_is_damaged_is_not_taken_for_an_mp3() {
    let folder = tempfile::tempdir().unwrap();
    let bytes = [b"xLaC", &mp3(4, OLD)[id3_tag(4, OLD, 200).len()..]].concat();
    let path = written(folder.path(), "a.flac", &bytes);
    assert!(write_tags(&path, &TagEdit { title: Some("New".into()), ..Default::default() }).is_err());
    assert_same("a.flac", &path, &bytes);
}

/// Boxes in boxes without end would fill the stack; zeros in the middle of a list would hide the places after them.
#[test]
fn an_m4a_whose_boxes_lie_does_not_bring_the_app_down() {
    let moov = |trak: &[u8]| [boxed(b"ftyp", b"M4A \0\0\0\0M4A "), boxed(b"moov", &boxed(b"trak", trak))].concat();
    // Each box holds the next one, as deep as the file is long.
    let deep: Vec<u8> = (1..=200_000u32).rev().flat_map(|left| [&(left * 8).to_be_bytes()[..], b"trak"].concat()).collect();
    assert!(retitled(FileType::Mp4, &moov(&deep)).is_some());
    let hidden = [&[0; 8][..], &boxed(b"mdia", &[])].concat();
    assert!(retitled(FileType::Mp4, &moov(&hidden)).is_none());
}

/// Some programs name the picture in front of it: taken off with it, and a new one is shown.
#[test]
fn an_m4a_whose_cover_has_a_name_takes_another_one() {
    let old = m4a(OLD, 300, false);
    let at = old.windows(4).position(|w| w == b"covr").unwrap();
    let list = [&boxed(b"name", b"front.png")[..], &old[at + 4..at + 4 + 16 + 12]].concat();
    let items = boxed(b"covr", &list);
    let meta = [vec![0; 4], boxed(b"hdlr", b"\0\0\0\0\0\0\0\0mdirappl\0\0\0\0\0\0\0\0\0"), boxed(b"ilst", &items)].concat();
    let bytes = [boxed(b"ftyp", b"M4A \0\0\0\0M4A "), boxed(b"moov", &boxed(b"udta", &boxed(b"meta", &meta)))].concat();
    let edited = |cover| applied(&bytes, &plan(&mut Cursor::new(&bytes), FileType::Mp4, &Changes { fields: Vec::new(), cover: Some(cover) }, false).unwrap()).unwrap();
    let new = edited(Some(Cover { bytes: png(*b"new!"), mime: "image/png" }));
    let at = new.windows(4).position(|w| w == b"covr").unwrap();
    assert_eq!(&new[at + 8..at + 12], b"data");
    assert!(!edited(None).windows(4).any(|w| w == b"covr"));
}

#[test]
fn a_flac_that_only_says_year_shows_the_new_one() {
    let entry = b"YEAR=2001";
    let list = [&[0, 0, 0, 0, 1, 0, 0, 0, entry.len() as u8, 0, 0, 0][..], entry].concat();
    let at = flac(OLD).windows(8).position(|w| w == b"APPLanot").unwrap() - 4;
    let sound = [&[0xff, 0xf8][..], &[5; 500]].concat();
    let folder = tempfile::tempdir().unwrap();
    let path = written(folder.path(), "a.flac", &[&flac(OLD)[..at], &[0x84, 0, 0, list.len() as u8], &list, &sound].concat());
    write_tags(&path, &TagEdit { year: Some(999), ..Default::default() }).unwrap();
    assert_eq!(file_tags(&path).year, Some(999));
}

/// The picture there is of no kind in particular: kept, the new cover before it for the players that show the first one.
#[test]
fn a_new_cover_comes_before_the_other_pictures() {
    let folder = tempfile::tempdir().unwrap();
    for (name, build) in FILES {
        let path = written(folder.path(), name, &build(OLD));
        write_tags(&path, &TagEdit { remove_cover: true, ..Default::default() }).unwrap();
        write_tags(&path, &TagEdit { cover: Some(png(*b"new!")), ..Default::default() }).unwrap();
        assert_eq!(picture(&path).unwrap().0, png(*b"new!"), "{name}");
        let bytes = std::fs::read(&path).unwrap();
        let at = |wanted: &[u8]| bytes.windows(wanted.len()).position(|w| w == wanted);
        if let (Some(new), Some(other)) = (at(b"new!"), at(b"the back")) {
            // An M4A's first picture is its cover: the next one became it, and was replaced.
            assert!(new < other && !name.ends_with("m4a"), "{name}");
        }
    }
}

/// "3/12" with its number taken off is no song number 0.
#[test]
fn a_number_taken_off_is_shown_as_none_though_its_total_stays() {
    let folder = tempfile::tempdir().unwrap();
    for (name, build) in FILES {
        let path = written(folder.path(), name, &build(OLD));
        write_tags(&path, &TagEdit { track: Some(3), track_total: Some(12), ..Default::default() }).unwrap();
        write_tags(&path, &TagEdit { track: Some(0), ..Default::default() }).unwrap();
        let shown = file_tags(&path);
        assert_eq!((shown.track, shown.track_total), (None, Some(12)), "{name}");
    }
}

/// An Opus named .ogg, as some programs save it: its tags are read, and an edit shows.
#[test]
fn an_opus_named_ogg_shows_its_tags() {
    let folder = tempfile::tempdir().unwrap();
    let path = written(folder.path(), "a.ogg", &ogg(true, OLD));
    assert_eq!(file_tags(&path).title.as_deref(), Some("Old"));
    assert_eq!(picture(&path).unwrap().0, png(OLD.cover));
}

/// An ID3 tag some programs put before a FLAC has a cover of its own: the FLAC's is the one edited, so the one shown.
#[test]
fn a_flac_with_an_id3_tag_first_shows_its_new_cover() {
    let folder = tempfile::tempdir().unwrap();
    let path = written(folder.path(), "a.flac", &[id3_tag(4, OLD, 0), flac(OLD)].concat());
    write_tags(&path, &TagEdit { cover: Some(png(*b"new!")), ..Default::default() }).unwrap();
    assert_eq!(picture(&path).unwrap().0, png(*b"new!"));
}

/// A copy with one byte of sound changed, cut or too long never takes the original's place.
#[test]
fn a_copy_that_is_not_the_original_but_for_its_tags_is_found_out() {
    for (kind, old) in samples() {
        let splices = plan(&mut Cursor::new(&old[..]), kind, &change(Field::Title, "New"), true).unwrap();
        let new = applied(&old, &splices).unwrap();
        let proven = |copy: &[u8]| prove(&mut Cursor::new(&old[..]), &mut Cursor::new(copy), &splices, kind);
        proven(&new).unwrap_or_else(|e| panic!("{kind:?}: {e:#}"));
        let mut noisy = new.clone();
        noisy[new.len() - 3] ^= 1;
        assert!(proven(&noisy).is_err(), "{kind:?}");
        assert!(proven(&new[..new.len() - 1]).is_err(), "{kind:?}");
        assert!(proven(&[&new[..], b"x"].concat()).is_err(), "{kind:?}");
    }
}

/// Where the system lets this test make a link (Windows asks for a right).
#[test]
fn a_link_to_a_song_stays_a_link() {
    let folder = tempfile::tempdir().unwrap();
    let (song, link) = (written(folder.path(), "song.flac", &flac(OLD)), folder.path().join("link.flac"));
    #[cfg(unix)]
    let made = std::os::unix::fs::symlink(&song, &link);
    #[cfg(windows)]
    let made = std::os::windows::fs::symlink_file(&song, &link);
    if made.is_err() {
        return;
    }
    write_tags(&link, &TagEdit { title: Some("New".into()), ..Default::default() }).unwrap();
    assert!(link.is_symlink());
    assert_eq!(file_tags(&song).title.as_deref(), Some("New"));
}

/// One sample of each kind, for `fuzz`.
pub(crate) fn samples() -> Vec<(FileType, Vec<u8>)> {
    let kinds = [FileType::Mpeg, FileType::Mpeg, FileType::Mpeg, FileType::Wav, FileType::Flac, FileType::Vorbis, FileType::Opus, FileType::Mp4];
    let tag = id3::edited(&[], &change(Field::Title, "Old"), false).unwrap();
    let info: [(&[u8; 4], &[u8]); 4] = [(b"INAM", b"Old\0"), (b"IART", b"Beyonc\xe9\0"), (b"ITRK", b"3/9"), (b"INAM", b"Older\0")];
    kinds.into_iter().zip(FILES.map(|(_, build)| build(OLD))).chain([(FileType::Wav, info_wav(&info, Some(&tag)))]).collect()
}

/// An edit of everything, planned and applied in memory: the new bytes, None when it is refused.
pub(crate) fn edited(kind: FileType, bytes: &[u8]) -> Option<Vec<u8>> {
    let fields = [Field::Title, Field::Artist, Field::AlbumArtist, Field::Track, Field::TrackTotal, Field::Disc, Field::Tempo, Field::Key, Field::Lyrics];
    let changes = Changes { fields: fields.map(|f| (f, Some("120".to_string()))).to_vec(), cover: Some(Some(Cover { bytes: png(*b"new!"), mime: "image/png" })) };
    let new = applied(bytes, &plan(&mut Cursor::new(bytes), kind, &changes, false).ok()?)?;
    // What the app asks of a copy before it takes the original's place.
    assert!(plan(&mut Cursor::new(&new), kind, &Changes::default(), false).unwrap().is_empty(), "{kind:?}");
    Some(new)
}

fn applied(bytes: &[u8], splices: &[Splice]) -> Option<Vec<u8>> {
    if splices.is_empty() {
        return Some(bytes.to_vec());
    }
    let mut copy = Cursor::new(bytes.to_vec());
    apply(&mut Cursor::new(bytes), &mut copy, splices).ok()?;
    let end = copy.position() as usize;
    let mut out = copy.into_inner();
    out.truncate(end);
    Some(out)
}
