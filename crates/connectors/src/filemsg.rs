//! The file sync's control messages (the wire: `files.rs`; the exchange that speaks them comes next). One sealed frame is
//! one JSON message, tagged `"t"`: a type nobody knows is an error, a field nobody knows is ignored, and any change of
//! meaning raises the `files` word of the intro instead. Every limit is checked when a message is read, so nothing a
//! hostile device sends is believed before it has been measured. The bytes of a file never pass here: they are raw frames.

use anyhow::{Result, ensure};
use music_core::filesync::names::{Refused, safe_relative};
use serde::{Deserialize, Serialize};

/// Files in one offer.
pub const MAX_FILES: u32 = 1_000_000;
/// Bytes in one file, 2^53: a size that any number of a front end's can say.
pub const MAX_SIZE: u64 = 1 << 53;
/// Bytes in a whole offer or request.
pub const MAX_TOTAL: u64 = 1 << 60;
/// Bytes of a path as listed, and its folders and name.
pub const MAX_PATH_BYTES: usize = 1024;
pub const MAX_PATH_PARTS: usize = 32;
const HASH_PREFIX: &str = "s2:";
const HASH_HEX: usize = 64;

/// One file of an offer: the hash of its whole content, its size and where it sits under the folder, as on the sender's
/// disk (the receiver makes the name safe with `placed`, one file at a time: a name it refuses is that file's, not the
/// page's).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Entry {
    pub hash: String,
    pub size: u64,
    pub path: String,
}

impl Entry {
    /// Could this entry be offered: a hash, a path and a size the other side will accept? One that could not would make it
    /// refuse the whole page, so a sender leaves it out.
    pub fn listable(&self) -> bool {
        check_hash(&self.hash).is_ok() && check_path(&self.path).is_ok() && self.size <= MAX_SIZE
    }

    /// Where this file may be placed under the receiving folder (`names::safe_relative`): its refusal says why not.
    pub fn placed(&self) -> Result<String, Refused> {
        safe_relative(&self.path)
    }
}

/// Why a request was turned down.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Why {
    User,
    Space,
    Busy,
}

/// Why a transfer was stopped.
#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Stopped {
    User,
    Network,
    Space,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(tag = "t", rename_all = "lowercase")]
pub enum Message {
    /// On the control, every 4 s in each direction while nothing else goes (10 s of silence is a cut).
    Ping {},
    /// The sender's offer: how many files and bytes, in how many `Page`s.
    Offer { files: u32, bytes: u64, pages: u32 },
    Page { index: u32, entries: Vec<Entry> },
    /// The receiver's request, in as many messages as it takes, closed by `WantEnd`. Only a hash that was offered.
    Want { hashes: Vec<String> },
    WantEnd { files: u32, bytes: u64 },
    Declined { why: Why },
    /// On a data flow, from the receiver, one at a time: the file from `offset` on.
    Get { hash: String, offset: u64 },
    /// The sender's answer: `size - offset` bytes follow in raw frames.
    Sending { size: u64, offset: u64 },
    /// The file changed or went since the offer.
    Gone { hash: String },
    /// On the control, from the receiver: the file's whole hash checked and the file in place, or not.
    Got { hash: String },
    Bad { hash: String },
    /// From the receiver, once a second at most.
    Progress { files: u32, bytes: u64 },
    Cancel { why: Stopped },
}

fn check_hash(hash: &str) -> Result<()> {
    ensure!(hash.len() == HASH_PREFIX.len() + HASH_HEX && hash.starts_with(HASH_PREFIX) && hash[HASH_PREFIX.len()..].bytes().all(|byte| byte.is_ascii_digit() || (b'a'..=b'f').contains(&byte)), "Bad hash");
    Ok(())
}

fn check_path(path: &str) -> Result<()> {
    ensure!(!path.is_empty() && path.len() <= MAX_PATH_BYTES, "Bad path");
    ensure!(path.split('/').count() <= MAX_PATH_PARTS, "Path too deep");
    Ok(())
}

impl Message {
    /// The message as one frame's payload.
    pub fn encode(&self) -> Result<Vec<u8>> {
        // What the other side would refuse is not sent: the limits are the same both ways.
        self.check()?;
        let raw = serde_json::to_vec(self)?;
        ensure!(raw.len() <= crate::files::FRAME_MAX, "Message too big for a frame");
        Ok(raw)
    }

    /// A frame's payload read as a message, every limit checked.
    pub fn decode(raw: &[u8]) -> Result<Message> {
        ensure!(raw.len() <= crate::files::FRAME_MAX, "Message too big for a frame");
        let message: Message = serde_json::from_slice(raw)?;
        message.check()?;
        Ok(message)
    }

    fn check(&self) -> Result<()> {
        match self {
            Message::Ping {} | Message::Declined { .. } | Message::Cancel { .. } => {}
            Message::Offer { files, bytes, pages } => {
                ensure!(*files <= MAX_FILES && *bytes <= MAX_TOTAL, "Offer too big");
                ensure!(*pages <= *files && (*files == 0) == (*pages == 0), "The pages do not match the files");
            }
            Message::Page { entries, .. } => {
                for entry in entries {
                    check_hash(&entry.hash)?;
                    check_path(&entry.path)?;
                    ensure!(entry.size <= MAX_SIZE, "File too big");
                }
            }
            Message::Want { hashes } => {
                ensure!(hashes.len() <= MAX_FILES as usize, "Too many hashes");
                hashes.iter().try_for_each(|hash| check_hash(hash))?;
            }
            Message::WantEnd { files, bytes } | Message::Progress { files, bytes } => {
                ensure!(*files <= MAX_FILES && *bytes <= MAX_TOTAL, "Count too big");
            }
            Message::Get { hash, offset } => {
                check_hash(hash)?;
                ensure!(*offset <= MAX_SIZE, "Offset too big");
            }
            Message::Sending { size, offset } => {
                ensure!(*size <= MAX_SIZE, "File too big");
                ensure!(offset <= size, "Offset past the end");
            }
            Message::Gone { hash } | Message::Got { hash } | Message::Bad { hash } => check_hash(hash)?,
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn hash(digit: char) -> String {
        format!("s2:{}", digit.to_string().repeat(64))
    }

    fn entry(path: &str) -> Entry {
        Entry { hash: hash('a'), size: 3, path: path.into() }
    }

    fn decode(json: &str) -> Result<Message> {
        Message::decode(json.as_bytes())
    }

    #[test]
    fn every_message_goes_through_the_wire_unchanged() {
        let all = [
            Message::Ping {},
            Message::Offer { files: 2, bytes: 10, pages: 1 },
            Message::Page { index: 0, entries: vec![entry("Album/01.mp3"), Entry { size: MAX_SIZE, ..entry("b.flac") }] },
            Message::Want { hashes: vec![hash('a'), hash('0')] },
            Message::WantEnd { files: 2, bytes: 10 },
            Message::Declined { why: Why::Space },
            Message::Get { hash: hash('f'), offset: 7 },
            Message::Sending { size: 9, offset: 9 },
            Message::Gone { hash: hash('1') },
            Message::Got { hash: hash('2') },
            Message::Bad { hash: hash('3') },
            Message::Progress { files: 1, bytes: 4 },
            Message::Cancel { why: Stopped::Network },
        ];
        for message in all {
            assert_eq!(Message::decode(&message.encode().unwrap()).unwrap(), message);
        }
        assert_eq!(Message::Ping {}.encode().unwrap(), br#"{"t":"ping"}"#);
        assert_eq!(Message::Declined { why: Why::Busy }.encode().unwrap(), br#"{"t":"declined","why":"busy"}"#);
    }

    #[test]
    fn an_unknown_type_or_reason_is_an_error_and_an_unknown_field_is_ignored() {
        assert!(decode(r#"{"t":"teleport"}"#).is_err());
        assert!(decode(r#"{"files":1}"#).is_err(), "no type");
        assert!(decode(r#"{"t":"declined","why":"mood"}"#).is_err());
        assert!(decode(r#"{"t":"cancel","why":"boredom"}"#).is_err());
        assert!(decode("not json").is_err());
        assert_eq!(decode(r#"{"t":"ping","later":[1,2]}"#).unwrap(), Message::Ping {});
        assert_eq!(decode(r#"{"t":"progress","files":1,"bytes":2,"eta":9}"#).unwrap(), Message::Progress { files: 1, bytes: 2 });
    }

    #[test]
    fn a_hash_is_s2_and_64_lower_case_hex_digits() {
        let get = |hash: &str| decode(&format!(r#"{{"t":"got","hash":"{hash}"}}"#));
        assert!(get(&hash('a')).is_ok());
        for bad in [format!("b3:{}", "a".repeat(64)), format!("s2:{}", "a".repeat(63)), format!("s2:{}", "a".repeat(65)), format!("s2:{}", "A".repeat(64)), format!("s2:{}g", "a".repeat(63)), "s2:".into(), String::new(), "a".repeat(67)] {
            assert!(get(&bad).is_err(), "{bad}");
        }
        // Everywhere a hash is read.
        assert!(decode(&format!(r#"{{"t":"get","hash":"{}","offset":0}}"#, "x".repeat(67))).is_err());
        assert!(decode(r#"{"t":"want","hashes":["s2:nope"]}"#).is_err());
        assert!(decode(r#"{"t":"page","index":0,"entries":[{"hash":"zz","size":1,"path":"a.mp3"}]}"#).is_err());
    }

    #[test]
    fn a_size_is_at_most_two_to_the_53() {
        let page = |size: u64| Message::Page { index: 0, entries: vec![Entry { size, ..entry("a.mp3") }] }.encode().and_then(|raw| Message::decode(&raw));
        assert!(page(MAX_SIZE).is_ok());
        assert!(page(MAX_SIZE + 1).is_err());
        assert!(decode(r#"{"t":"sending","size":9007199254740993,"offset":0}"#).is_err());
        assert!(decode(&format!(r#"{{"t":"get","hash":"{}","offset":9007199254740993}}"#, hash('a'))).is_err());
        assert!(decode(r#"{"t":"offer","files":1,"bytes":1152921504606846977,"pages":1}"#).is_err(), "2^60 + 1 bytes in all");
        assert!(decode(r#"{"t":"sending","size":18446744073709551616,"offset":0}"#).is_err(), "past u64");
        assert!(decode(r#"{"t":"sending","size":-1,"offset":0}"#).is_err());
    }

    #[test]
    fn an_offset_is_never_past_the_size() {
        assert!(decode(r#"{"t":"sending","size":10,"offset":10}"#).is_ok());
        assert!(decode(r#"{"t":"sending","size":10,"offset":11}"#).is_err());
    }

    #[test]
    fn a_path_is_at_most_1024_bytes_and_32_parts() {
        let page = |path: &str| Message::Page { index: 0, entries: vec![entry(path)] }.encode().and_then(|raw| Message::decode(&raw));
        let long = |bytes: usize| format!("{}.mp3", "a".repeat(bytes - 4));
        assert!(page(&long(MAX_PATH_BYTES)).is_ok(), "listed as it is: the receiver's safe_relative judges the length it places");
        assert!(page(&long(MAX_PATH_BYTES + 1)).is_err());
        assert!(page(&format!("{}a.mp3", "d/".repeat(MAX_PATH_PARTS - 1))).is_ok());
        assert!(page(&format!("{}a.mp3", "d/".repeat(MAX_PATH_PARTS))).is_err(), "33 parts");
        assert!(page("").is_err());
        // A name the receiver refuses is that file's: the page is read, and `placed` says no for it alone.
        let colon = Message::Page { index: 0, entries: vec![entry("a:b.mp3"), entry("Album/ok.mp3")] };
        let Message::Page { entries, .. } = Message::decode(&colon.encode().unwrap()).unwrap() else { panic!() };
        assert_eq!(entries[0].placed(), Err(Refused::Colon));
        assert_eq!(entries[1].placed().unwrap(), "Album/ok.mp3");
    }

    #[test]
    fn an_offer_has_at_most_a_million_files_and_never_more_pages_than_files() {
        assert!(decode(r#"{"t":"offer","files":1000000,"bytes":0,"pages":1000000}"#).is_ok());
        assert!(decode(r#"{"t":"offer","files":1000001,"bytes":0,"pages":1}"#).is_err());
        assert!(decode(r#"{"t":"offer","files":2,"bytes":0,"pages":3}"#).is_err());
        assert!(decode(r#"{"t":"offer","files":0,"bytes":0,"pages":0}"#).is_ok());
        assert!(decode(r#"{"t":"progress","files":1000001,"bytes":0}"#).is_err());
        assert!(decode(r#"{"t":"wantend","files":1000001,"bytes":0}"#).is_err());
    }

    #[test]
    fn what_the_other_side_would_refuse_is_not_encoded_either() {
        let page = |entry: Entry| Message::Page { index: 0, entries: vec![entry] };
        assert!(page(Entry { hash: "nope".into(), ..entry("a.mp3") }).encode().is_err());
        assert!(page(entry(&format!("{}a.mp3", "d/".repeat(MAX_PATH_PARTS)))).encode().is_err());
        assert!(page(Entry { size: MAX_SIZE + 1, ..entry("a.mp3") }).encode().is_err());
        assert!(Message::Sending { size: 1, offset: 2 }.encode().is_err());
        assert!(page(entry("Album/ok.mp3")).encode().is_ok());
        // What a sender lists is what `listable` says.
        assert!(entry("Album/ok.mp3").listable());
        assert!(!Entry { hash: "nope".into(), ..entry("a.mp3") }.listable());
        assert!(!entry(&"a".repeat(MAX_PATH_BYTES + 1)).listable());
    }

    #[test]
    fn an_offer_of_files_has_pages_and_an_offer_of_none_has_none() {
        assert!(decode(r#"{"t":"offer","files":3,"bytes":0,"pages":0}"#).is_err());
        assert!(decode(r#"{"t":"offer","files":0,"bytes":0,"pages":1}"#).is_err());
        assert!(decode(r#"{"t":"offer","files":3,"bytes":0,"pages":1}"#).is_ok());
    }

    #[test]
    fn a_message_past_one_frame_is_refused_both_ways() {
        // 256 KiB of payload at most: a page that does not fit is cut into two by the sender.
        let big = Message::Page { index: 0, entries: (0..2600).map(|n| entry(&format!("Artist/Album/{n:04} {}.mp3", "x".repeat(100)))).collect() };
        assert!(big.encode().is_err());
        assert!(Message::decode(&vec![b' '; crate::files::FRAME_MAX + 1]).is_err());
        let wants = Message::Want { hashes: (0..4000).map(|_| hash('a')).collect() };
        assert!(wants.encode().is_err(), "68 bytes a hash: 4000 do not fit");
    }
}
