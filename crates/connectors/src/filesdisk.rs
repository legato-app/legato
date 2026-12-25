//! The file sync's two ends on a disk (a PC's folder): a `Source` that serves what the last census listed, and a `Sink` that
//! receives into one watched folder. The rules that need no disk are `music_core::filesync::place`, the names
//! `names`, what is remembered `state`.
//!
//! - The source serves a hash of the census, never a path it was sent, and only while the file is the one the census saw:
//!   its size and time are checked at each `open`, and a file that is not is `Gone`.
//! - The sink writes `<place>.<tag>.legato-part` (the tag from the hash and the device, the part made with `create_new`: a
//!   file that is there is never opened for writing), only when the hash is right does the file
//!   take its final name. That name is made with `create_new`: if the disk says it is taken (by another case, by a file
//!   that came since) the next free one is tried, never an overwrite. The size and time of the file are then read back from
//!   the disk and kept in `filesync.db`, which also keeps where a part waits so that a restart goes on from it. The only
//!   file it ever deletes is its own part.
//! - The question to the user is `DiskAsk`: nothing already here is asked for (remembered, and still on the disk), and an
//!   offer that does not fit in the free space (and a margin) is declined as `space` before the user is bothered.
//! - A file received, then deleted, and sent again goes back where it was. Its row stays in the state meanwhile: for the
//!   sync to come, a file that went is a deletion.

use crate::filemsg::{Entry, Why};
use crate::filesxfer::{Ask, Begun, Decision, Offered, Opened, Sink, Source};
use anyhow::{Result, anyhow, bail};
use async_trait::async_trait;
use music_core::filesync::census::{Census, MAX_LYRICS, hash_file, mtime_nanos, real};
use music_core::filesync::names::safe_relative;
use music_core::filesync::place::{Names, final_of, is_part, part_for, tag_of};
use music_core::filesync::state::State;
use std::collections::{HashMap, HashSet};
use std::io::SeekFrom;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use tokio::fs::{File, OpenOptions};
use tokio::io::{AsyncSeekExt, AsyncWriteExt};

/// What the census saw of a file the source may serve.
struct Listed {
    /// Where it is on this disk.
    path: PathBuf,
    /// Where it is offered: its place under the folder, or its file name alone for a picked file.
    offered: String,
    size: u64,
    mtime: i64,
}

/// A watched folder's files, as the last census listed them, or files the user picked (`picked`).
pub struct DiskSource {
    files: HashMap<String, Listed>,
}

/// One file the user picked to send, as `pick` read it.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Picked {
    pub path: PathBuf,
    pub size: u64,
    pub mtime: i64,
    pub hash: String,
    /// The name it is offered under: its file name, never the folders above it (they can carry a person's name).
    pub offered: String,
}

impl DiskSource {
    /// The files of `census` that have a hash (one kept online by a cloud service has none and is never offered).
    pub fn new(root: PathBuf, census: &Census) -> DiskSource {
        let mut files = HashMap::new();
        for entry in &census.files {
            if let (Some(hash), false) = (&entry.hash, entry.online_only) {
                files.entry(hash.clone()).or_insert(Listed { path: root.join(&entry.rel), offered: entry.rel.clone(), size: entry.size, mtime: entry.mtime });
            }
        }
        DiskSource { files }
    }

    /// Files the user picked (`pick` read them): each under its own hash, the first of two same contents kept.
    pub fn picked(files: Vec<Picked>) -> DiskSource {
        let mut listed = HashMap::new();
        for file in files {
            listed.entry(file.hash).or_insert(Listed { path: file.path, offered: file.offered, size: file.size, mtime: file.mtime });
        }
        DiskSource { files: listed }
    }

    /// The offer: every file the source can serve, by its place under the folder.
    pub fn entries(&self) -> Vec<Entry> {
        let mut entries: Vec<Entry> = self.files.iter().map(|(hash, listed)| Entry { hash: hash.clone(), size: listed.size, path: listed.offered.clone() }).collect();
        entries.sort_by(|a, b| a.path.cmp(&b.path));
        entries
    }
}

/// One picked file as it is now, or None when it can't be sent: not a plain file, unreadable, kept online by a cloud
/// service (never opened, it would be downloaded), or a name the other side would refuse.
fn pick_one(path: &Path, offered: String) -> Option<Picked> {
    let meta = std::fs::symlink_metadata(path).ok()?;
    if !meta.is_file() || (real().online_only)(path, &meta) || safe_relative(&offered).is_err() {
        return None;
    }
    let mtime = mtime_nanos(&meta)?;
    let hash = hash_file(path).ok()?;
    Some(Picked { path: path.to_path_buf(), size: meta.len(), mtime, hash, offered })
}

/// The `.lrc` beside a song, same name, when it is lyrics (`census::MAX_LYRICS`).
fn lyrics_beside(song: &Path) -> Option<PathBuf> {
    let stem = song.file_stem()?.to_str()?.to_string();
    [format!("{stem}.lrc"), format!("{stem}.LRC")].iter().map(|name| song.with_file_name(name)).find(|path| std::fs::metadata(path).is_ok_and(|meta| meta.is_file() && meta.len() <= MAX_LYRICS))
}

/// The files the user picked to send, read and hashed now (blocking: call it off the async threads), each with its
/// `.lrc`, offered under its file name only. A path given twice is read once; what can't be sent is counted, not listed.
pub fn pick(paths: &[PathBuf]) -> (Vec<Picked>, usize) {
    let mut seen = std::collections::HashSet::new();
    let mut picked = Vec::new();
    let mut left_out = 0;
    for path in paths {
        if !seen.insert(path.clone()) {
            continue;
        }
        let Some(song) = path.file_name().and_then(|name| name.to_str()).and_then(|name| pick_one(path, name.to_string())) else {
            left_out += 1;
            continue;
        };
        let song_stem = Path::new(&song.offered).file_stem().and_then(|stem| stem.to_str()).unwrap_or_default().to_string();
        picked.push(song);
        // The lyrics take the song's name, so the receiver's scan finds them beside it.
        if let Some(lyrics) = lyrics_beside(path)
            && seen.insert(lyrics.clone())
            && let Some(file) = pick_one(&lyrics, format!("{song_stem}.lrc"))
        {
            picked.push(file);
        }
    }
    (picked, left_out)
}

#[async_trait]
impl Source for DiskSource {
    async fn open(&self, hash: &str, offset: u64) -> Result<Option<Opened>> {
        let Some(listed) = self.files.get(hash) else { return Ok(None) };
        let path = &listed.path;
        // The file the census saw, or nothing: a size or a time that moved is a file that changed since it was offered.
        let Ok(meta) = tokio::fs::symlink_metadata(path).await else { return Ok(None) };
        if !meta.is_file() || meta.len() != listed.size || mtime_nanos(&meta) != Some(listed.mtime) {
            return Ok(None);
        }
        let Ok(mut file) = File::open(path).await else { return Ok(None) };
        file.seek(SeekFrom::Start(offset)).await?;
        Ok(Some(Opened { reader: Box::new(file), size: listed.size }))
    }
}

/// A file being received: the place it asked for, the name it holds for this session, and its part.
struct Pending {
    placed: String,
    rel: String,
    /// The part's name under the folder, the one the state names for (hash, peer): the only part this file ever touches.
    part: String,
    file: Option<File>,
}

/// Receives into one watched folder, from one device.
pub struct DiskSink {
    root: PathBuf,
    state: Arc<Mutex<State>>,
    folder: i64,
    peer: String,
    names: Names,
    /// Where files received or listed before were, by hash: one gone from the disk and sent again goes back there. The
    /// state keeps their rows: a deletion stays one for the sync to come.
    places: HashMap<String, String>,
    pending: HashMap<String, Pending>,
}

fn locked(state: &Mutex<State>) -> std::sync::MutexGuard<'_, State> {
    state.lock().unwrap_or_else(|poisoned| poisoned.into_inner())
}

/// Is the file the state remembers at `path` still there? Only a disk that says "no such file", or another size, says no.
fn still_here(path: &Path, size: u64) -> bool {
    match std::fs::symlink_metadata(path) {
        Ok(meta) => meta.len() == size,
        Err(error) => error.kind() != std::io::ErrorKind::NotFound,
    }
}

fn is_gone(path: &Path) -> bool {
    std::fs::symlink_metadata(path).is_err_and(|error| error.kind() == std::io::ErrorKind::NotFound)
}

impl DiskSink {
    /// A sink for the folder `folder` of the state, at `root`, receiving from `peer`: the names the folder holds are taken,
    /// and so are the places of the parts an earlier run left (their files will land there).
    pub fn new(root: PathBuf, state: Arc<Mutex<State>>, folder: i64, peer: &str) -> Result<DiskSink> {
        let (known, parts) = {
            let state = locked(&state);
            (state.known(folder)?, state.parts_of(peer)?)
        };
        let mut names = Names::holding(known.keys().map(String::as_str));
        for (_, part) in &parts {
            if let Some(rel) = final_of(part) {
                names.next(rel);
            }
        }
        let places = known.into_iter().filter_map(|(rel, file)| Some((file.hash?, rel))).collect();
        Ok(DiskSink { root, state, folder, peer: peer.to_string(), names, places, pending: HashMap::new() })
    }

    /// The part an earlier run left for `hash`, where the state says it is and when the file is still there: its place and
    /// its name.
    fn resumed(&self, hash: &str) -> Result<Option<(String, String)>> {
        let Some(part) = locked(&self.state).part(hash, &self.peer)? else { return Ok(None) };
        Ok(final_of(&part).filter(|_| self.root.join(&part).is_file()).map(|rel| (rel.to_string(), part.clone())))
    }

    /// A part made new and exclusively (`create_new`: a file that is there, whoever's it is, is never opened for writing
    /// here): the name from the hash and the device, and a number after it if that name is taken. Refused when a folder on
    /// the way is a link: it leads out of the receiving folder.
    async fn fresh_part(&self, rel: &str, hash: &str) -> Result<String> {
        let mut folders = Path::new(rel).ancestors().skip(1).filter(|folder| !folder.as_os_str().is_empty());
        if folders.any(|folder| std::fs::symlink_metadata(self.root.join(folder)).is_ok_and(|meta| meta.is_symlink())) {
            bail!("A folder on the way is a link");
        }
        let tag = tag_of(hash, &self.peer);
        for n in 0..1000 {
            let part = part_for(rel, &if n == 0 { tag.clone() } else { format!("{tag}-{n}") });
            let path = self.root.join(&part);
            if let Some(parent) = path.parent() {
                tokio::fs::create_dir_all(parent).await?;
            }
            match OpenOptions::new().write(true).create_new(true).open(&path).await {
                Ok(_) => return Ok(part),
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => continue,
                Err(error) => return Err(error.into()),
            }
        }
        bail!("No free name for a part")
    }

    /// The open part of `hash`, flushed and closed: a tokio file only writes then.
    async fn flush(&mut self, hash: &str) -> Result<()> {
        if let Some(mut file) = self.pending.get_mut(hash).and_then(|pending| pending.file.take()) {
            file.flush().await?;
        }
        Ok(())
    }
}

#[async_trait]
impl Sink for DiskSink {
    async fn begin(&mut self, entry: &Entry) -> Result<Begun> {
        let placed = entry.placed().map_err(|refused| anyhow!("A name that is refused: {refused:?}"))?;
        if !self.pending.contains_key(&entry.hash) {
            let (rel, part) = match self.resumed(&entry.hash)? {
                Some(resumed) => resumed,
                None => {
                    let rel = self.places.remove(&entry.hash).filter(|rel| is_gone(&self.root.join(rel))).unwrap_or_else(|| self.names.next(&placed));
                    let part = self.fresh_part(&rel, &entry.hash).await?;
                    (rel, part)
                }
            };
            self.pending.insert(entry.hash.clone(), Pending { placed, rel, part, file: None });
        }
        self.flush(&entry.hash).await?;
        let part = self.pending[&entry.hash].part.clone();
        let kept = match tokio::fs::metadata(self.root.join(&part)).await {
            Ok(meta) if meta.is_file() && meta.len() <= entry.size => Some(meta.len()),
            // Longer than the file: not a part of it. It is this file's part (the state names it): it goes, and a new one
            // takes its place.
            Ok(_) => {
                tokio::fs::remove_file(self.root.join(&part)).await?;
                None
            }
            Err(_) => None,
        };
        let part = if kept.is_some() {
            part
        } else {
            // Gone or thrown away: made again, and exclusively: if anything is there now, it is not ours.
            let rel = self.pending[&entry.hash].rel.clone();
            let fresh = self.fresh_part(&rel, &entry.hash).await?;
            if let Some(pending) = self.pending.get_mut(&entry.hash) {
                pending.part.clone_from(&fresh);
            }
            fresh
        };
        let kept = kept.unwrap_or(0);
        locked(&self.state).set_part(&entry.hash, &self.peer, &part)?;
        let prefix = if kept > 0 { Some(Box::new(File::open(self.root.join(&part)).await?) as Box<dyn tokio::io::AsyncRead + Send + Unpin>) } else { None };
        Ok(Begun { kept, prefix })
    }

    async fn write(&mut self, hash: &str, bytes: &[u8]) -> Result<()> {
        let pending = self.pending.get_mut(hash).ok_or_else(|| anyhow!("A file that was not begun"))?;
        if pending.file.is_none() {
            // The part this file made or resumed: appended to, never created here and never cut short.
            pending.file = Some(OpenOptions::new().append(true).open(self.root.join(&pending.part)).await?);
        }
        if let Some(file) = pending.file.as_mut() {
            file.write_all(bytes).await?;
        }
        Ok(())
    }

    async fn commit(&mut self, hash: &str) -> Result<()> {
        self.flush(hash).await?;
        let pending = self.pending.remove(hash).ok_or_else(|| anyhow!("A file that was not begun"))?;
        let part = self.root.join(&pending.part);
        let mut rel = pending.rel.clone();
        let target = loop {
            let target = self.root.join(&rel);
            // The name is made, not tried: if the disk has it (under any case it folds, or a file that came since) the next
            // one is asked for. Nothing is overwritten.
            match OpenOptions::new().write(true).create_new(true).open(&target).await {
                Ok(_) => break target,
                Err(error) if error.kind() == std::io::ErrorKind::AlreadyExists => rel = self.names.next(&pending.placed),
                Err(error) => return Err(error.into()),
            }
        };
        if let Err(error) = tokio::fs::rename(&part, &target).await {
            // Our own empty placeholder, and nothing else.
            if tokio::fs::metadata(&target).await.is_ok_and(|meta| meta.len() == 0) {
                let _ = tokio::fs::remove_file(&target).await;
            }
            return Err(error.into());
        }
        let meta = tokio::fs::metadata(&target).await?;
        let mtime = mtime_nanos(&meta).ok_or_else(|| anyhow!("A file with no time"))?;
        let state = locked(&self.state);
        state.record_file(self.folder, &rel, meta.len(), mtime, hash)?;
        state.clear_part(hash, &self.peer)?;
        Ok(())
    }

    async fn discard(&mut self, hash: &str) -> Result<()> {
        self.flush(hash).await?;
        // The name stays held for this session: the file is asked for again under it. Only the part this file made or
        // resumed goes: never another file, never a part the state does not name.
        if let Some(pending) = self.pending.get(hash) {
            let part = self.root.join(&pending.part);
            if is_part(&part) {
                match tokio::fs::remove_file(&part).await {
                    Ok(()) => {}
                    Err(error) if error.kind() == std::io::ErrorKind::NotFound => {}
                    Err(error) => bail!(error),
                }
            }
        }
        locked(&self.state).clear_part(hash, &self.peer)?;
        Ok(())
    }
}

/// The free bytes at a place, as the system says them.
pub type FreeSpace = Box<dyn Fn(&Path) -> std::io::Result<u64> + Send>;

/// The question the shell asks its user, given what is not here yet.
pub type Question = Box<dyn FnMut(&Offered) -> Decision + Send>;

/// Asks nothing that is already here, declines what cannot fit, and leaves the rest to the user.
pub struct DiskAsk {
    root: PathBuf,
    state: Arc<Mutex<State>>,
    folder: i64,
    free: FreeSpace,
    /// Kept free besides what is received.
    margin: u64,
    question: Question,
}

impl DiskAsk {
    pub fn new(root: PathBuf, state: Arc<Mutex<State>>, folder: i64, free: FreeSpace, margin: u64, question: Question) -> DiskAsk {
        DiskAsk { root, state, folder, free, margin, question }
    }
}

#[async_trait]
impl Ask for DiskAsk {
    async fn decide(&mut self, offered: &Offered) -> Decision {
        let known = locked(&self.state).known(self.folder).unwrap_or_default();
        // Here: remembered, and still on the disk with that size. One deleted since is asked for again. Only the offered
        // files are looked up: a big folder on a slow share is not read whole for one song.
        let asked: HashSet<&str> = offered.entries.iter().map(|entry| entry.hash.as_str()).collect();
        let held: HashSet<&str> = known.iter().filter_map(|(rel, file)| file.hash.as_deref().filter(|hash| asked.contains(hash) && still_here(&self.root.join(rel), file.size))).collect();
        let entries: Vec<Entry> = offered.entries.iter().filter(|entry| !held.contains(entry.hash.as_str())).cloned().collect();
        let bytes: u64 = entries.iter().map(|entry| entry.size).sum();
        // The place cannot be measured: asked as if there were room, the disk will say if there is not (`StorageFull`).
        if let Ok(free) = (self.free)(&self.root)
            && bytes.saturating_add(self.margin) > free
        {
            return Decision::Declined(Why::Space);
        }
        (self.question)(&Offered { files: entries.len() as u32, bytes, entries })
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::filesxfer::tests::{fast, never, session};
    use crate::filesxfer::{Settings, receive, send};
    use crate::filemsg::Stopped;
    use music_core::filesync::census::{census, real};
    use music_core::filesync::place::{part_for, tag_of};
    use music_core::filesync::state::Opened as StateOpened;
    use std::sync::atomic::{AtomicBool, AtomicUsize, Ordering};
    use tokio::sync::{Mutex as AsyncMutex, watch};

    const PEER: &str = "fedcba9876543210fedcba9876543210";

    fn content(n: usize, len: usize) -> Vec<u8> {
        (0..len).map(|index| (index * 31 + n * 7 + (index >> 8)) as u8).collect()
    }

    fn write(root: &Path, rel: &str, bytes: &[u8]) {
        let path = root.join(rel);
        std::fs::create_dir_all(path.parent().unwrap()).unwrap();
        std::fs::write(path, bytes).unwrap();
    }

    #[test]
    fn a_picked_song_goes_under_its_file_name_with_its_lyrics() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "Private Name/Album/Song.mp3", &content(1, 5000));
        write(dir.path(), "Private Name/Album/Song.lrc", b"[00:01.00]la");
        write(dir.path(), "Other.mp3", &content(2, 300));
        let song = dir.path().join("Private Name/Album/Song.mp3");
        let (picked, left_out) = pick(&[song.clone(), song.clone(), dir.path().join("Gone.mp3"), dir.path().join("Private Name"), dir.path().join("Other.mp3")]);
        assert_eq!(left_out, 2);
        let offered: Vec<&str> = picked.iter().map(|file| file.offered.as_str()).collect();
        assert_eq!(offered, ["Song.mp3", "Song.lrc", "Other.mp3"]);
        assert_eq!(picked[0].hash, hash_file(&song).unwrap());
        assert_eq!(picked[0].size, 5000);
        let paths: Vec<String> = DiskSource::picked(picked).entries().into_iter().map(|entry| entry.path).collect();
        assert_eq!(paths, ["Other.mp3", "Song.lrc", "Song.mp3"]);
    }

    #[tokio::test]
    async fn a_picked_file_changed_since_is_gone() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "Song.mp3", &content(3, 1000));
        let (picked, _) = pick(&[dir.path().join("Song.mp3")]);
        let hash = picked[0].hash.clone();
        let source = DiskSource::picked(picked);
        assert!(source.open(&hash, 10).await.unwrap().is_some_and(|opened| opened.size == 1000));
        write(dir.path(), "Song.mp3", &content(3, 1200));
        assert!(source.open(&hash, 0).await.unwrap().is_none());
        assert!(source.open("s2:nothing", 0).await.unwrap().is_none());
    }

    fn open_state(path: &Path) -> Arc<Mutex<State>> {
        match State::open(path).unwrap() {
            StateOpened::Ready(state) => Arc::new(Mutex::new(state)),
            StateOpened::Newer { .. } => panic!("a newer state"),
        }
    }

    /// The census of `root` kept in the state, as a watched folder's is: the folder's id.
    fn watched(state: &Arc<Mutex<State>>, root: &Path) -> (i64, Census) {
        let mut state = locked(state);
        let folder = state.folder(root.to_str().unwrap()).unwrap();
        let found = census(root, &state.known(folder.id).unwrap(), &real());
        assert!(found.complete);
        state.store(folder.id, &found).unwrap();
        (folder.id, found)
    }

    fn all(offered: &Offered) -> Decision {
        Decision::Want(offered.entries.iter().map(|entry| entry.hash.clone()).collect())
    }

    fn roomy(root: PathBuf, state: Arc<Mutex<State>>, folder: i64) -> DiskAsk {
        DiskAsk::new(root, state, folder, Box::new(|_| Ok(u64::MAX)), 0, Box::new(all))
    }

    /// Where a hash landed under `root`, as the state says it.
    fn landed(state: &Arc<Mutex<State>>, folder: i64, hash: &str) -> Option<String> {
        locked(state).known(folder).unwrap().into_iter().find(|(_, known)| known.hash.as_deref() == Some(hash)).map(|(rel, _)| rel)
    }

    /// The whole exchange between two folders, over in-memory flows.
    async fn transfer(source: Arc<dyn Source>, entries: Vec<Entry>, ask: &mut DiskAsk, sink: Arc<AsyncMutex<dyn Sink>>, settings: Settings) -> (crate::filesxfer::SendReport, crate::filesxfer::ReceiveReport) {
        let rig = session(4);
        let (_a, ra) = never();
        let (_b, rb) = never();
        let both = async { tokio::join!(send(rig.sender_control, rig.sender_flows, entries, source, ra, settings), receive(rig.receiver_control, rig.receiver_flows, ask, sink, rb, settings)) };
        // Dec 2026: two minutes, real files. A busy machine's disk can stand still for 20 s.
        let (sent, received) = tokio::time::timeout(std::time::Duration::from_secs(120), both).await.expect("the transfer never ended");
        (sent.unwrap(), received.unwrap())
    }

    fn async_sink(sink: DiskSink) -> Arc<AsyncMutex<dyn Sink>> {
        Arc::new(AsyncMutex::new(sink))
    }

    #[tokio::test]
    async fn fifty_files_land_with_their_bytes_and_a_name_that_is_taken_is_never_overwritten() {
        let (from, to, store) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let mut sent_bytes = HashMap::new();
        for n in 0..50 {
            let rel = if n == 7 { "Cafe\u{301}/07 Track.mp3".to_string() } else { format!("Artist {}/Album {}/{n:02} Track.mp3", n % 5, n % 3) };
            let bytes = content(n, 1 + n * 1700 % 90_000);
            write(from.path(), &rel, &bytes);
            sent_bytes.insert(rel, bytes);
        }
        let state = open_state(&store.path().join("filesync.db"));
        let (_, found) = watched(&state, from.path());
        let source = DiskSource::new(from.path().to_path_buf(), &found);
        let entries = source.entries();
        assert_eq!(entries.len(), 50);
        // The receiving folder already has two files by those names (one is another case), and a third that the last census
        // did not see.
        write(to.path(), "Artist 0/Album 0/00 Track.mp3", b"mine");
        write(to.path(), "ARTIST 1/ALBUM 1/01 TRACK.MP3", b"mine too");
        let (folder, _) = watched(&state, to.path());
        write(to.path(), "Artist 2/Album 2/02 Track.mp3", b"came since");
        let sink = async_sink(DiskSink::new(to.path().to_path_buf(), state.clone(), folder, PEER).unwrap());
        let mut ask = roomy(to.path().to_path_buf(), state.clone(), folder);
        let (sent, received) = transfer(Arc::new(source), entries.clone(), &mut ask, sink, fast()).await;
        assert_eq!((received.got.len(), received.failed.len(), received.gone.len(), received.bad.len()), (50, 0, 0, 0));
        assert_eq!(sent.got.len(), 50);
        for entry in &entries {
            let rel = landed(&state, folder, &entry.hash).unwrap_or_else(|| panic!("{} did not land", entry.path));
            let sent = &sent_bytes[&entry.path];
            assert_eq!(&std::fs::read(to.path().join(&rel)).unwrap(), sent, "{rel}");
            let expected = match entry.path.as_str() {
                "Artist 0/Album 0/00 Track.mp3" => "Artist 0/Album 0/00 Track (2).mp3".to_string(),
                "Artist 1/Album 1/01 Track.mp3" => "Artist 1/Album 1/01 Track (2).mp3".to_string(),
                "Artist 2/Album 2/02 Track.mp3" => "Artist 2/Album 2/02 Track (2).mp3".to_string(),
                // The Mac's decomposed name arrives as the one character, the way every device compares names.
                "Cafe\u{301}/07 Track.mp3" => "Caf\u{e9}/07 Track.mp3".to_string(),
                other => other.to_string(),
            };
            assert_eq!(rel, expected);
            // The size and time in the state are the disk's.
            let known = locked(&state).known(folder).unwrap()[&rel].clone();
            let meta = std::fs::metadata(to.path().join(&rel)).unwrap();
            assert_eq!((known.size, Some(known.mtime)), (meta.len(), mtime_nanos(&meta)));
        }
        assert_eq!(std::fs::read(to.path().join("Artist 0/Album 0/00 Track.mp3")).unwrap(), b"mine");
        assert_eq!(std::fs::read(to.path().join("ARTIST 1/ALBUM 1/01 TRACK.MP3")).unwrap(), b"mine too");
        assert_eq!(std::fs::read(to.path().join("Artist 2/Album 2/02 Track.mp3")).unwrap(), b"came since");
        let leftover = walk(to.path()).into_iter().filter(|path| is_part(path)).count();
        assert_eq!(leftover, 0, "no part is left");
        assert!(locked(&state).part(&entries[0].hash, PEER).unwrap().is_none());
    }

    fn walk(root: &Path) -> Vec<PathBuf> {
        let mut found = Vec::new();
        for entry in std::fs::read_dir(root).unwrap() {
            let path = entry.unwrap().path();
            if path.is_dir() {
                found.extend(walk(&path));
            } else {
                found.push(path);
            }
        }
        found
    }

    /// Cuts the flow and stops the session once enough bytes have been written.
    struct CutAfter {
        inner: DiskSink,
        limit: usize,
        written: usize,
        flow: Arc<AtomicBool>,
        cancel: watch::Sender<Option<Stopped>>,
    }

    #[async_trait]
    impl Sink for CutAfter {
        async fn begin(&mut self, entry: &Entry) -> Result<Begun> {
            self.inner.begin(entry).await
        }

        async fn write(&mut self, hash: &str, bytes: &[u8]) -> Result<()> {
            self.inner.write(hash, bytes).await?;
            self.written += bytes.len();
            if self.written >= self.limit {
                self.flow.store(true, Ordering::SeqCst);
                let _ = self.cancel.send(Some(Stopped::Network));
            }
            Ok(())
        }

        async fn commit(&mut self, hash: &str) -> Result<()> {
            self.inner.commit(hash).await
        }

        async fn discard(&mut self, hash: &str) -> Result<()> {
            self.inner.discard(hash).await
        }
    }

    /// What was asked of the disk, by hash and offset.
    struct Logged {
        inner: DiskSource,
        asked: Arc<Mutex<Vec<u64>>>,
    }

    #[async_trait]
    impl Source for Logged {
        async fn open(&self, hash: &str, offset: u64) -> Result<Option<Opened>> {
            self.asked.lock().unwrap().push(offset);
            self.inner.open(hash, offset).await
        }
    }

    #[tokio::test]
    async fn a_cut_resumes_from_the_part_on_the_disk_after_a_restart() {
        let (from, to, store) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let big = content(3, 900_000);
        write(from.path(), "Album/big.mp3", &big);
        let state_path = store.path().join("filesync.db");
        let state = open_state(&state_path);
        let (_, found) = watched(&state, from.path());
        let entries = DiskSource::new(from.path().to_path_buf(), &found).entries();
        let hash = entries[0].hash.clone();
        let (folder, _) = watched(&state, to.path());
        // Run one: the flow is cut at 300 KB and the session stops.
        let rig = session(1);
        let flow = rig.cuts[0].clone();
        let (cancel, cancelled) = watch::channel(None);
        let sink: Arc<AsyncMutex<dyn Sink>> = Arc::new(AsyncMutex::new(CutAfter { inner: DiskSink::new(to.path().to_path_buf(), state.clone(), folder, PEER).unwrap(), limit: 300_000, written: 0, flow, cancel }));
        let (_a, ra) = never();
        let mut ask = roomy(to.path().to_path_buf(), state.clone(), folder);
        let source = Arc::new(DiskSource::new(from.path().to_path_buf(), &found));
        let first = async { tokio::join!(send(rig.sender_control, rig.sender_flows, entries.clone(), source, ra, fast()), receive(rig.receiver_control, rig.receiver_flows, &mut ask, sink, cancelled, fast())) };
        let (_, received) = tokio::time::timeout(std::time::Duration::from_secs(30), first).await.expect("never ended");
        assert!(received.unwrap().cancelled.is_some());
        let part = walk(to.path()).into_iter().find(|path| is_part(path)).expect("a part waits");
        // tokio's file hands its last write to a blocking thread: the part may grow a moment after the session ended.
        let mut kept = std::fs::metadata(&part).unwrap().len();
        for _ in 0..100 {
            if kept >= 300_000 {
                break;
            }
            tokio::time::sleep(std::time::Duration::from_millis(20)).await;
            kept = std::fs::metadata(&part).unwrap().len();
        }
        assert!((300_000..900_000).contains(&kept), "a part of {kept} bytes waits");
        assert!(!to.path().join("Album/big.mp3").exists());
        assert!(locked(&state).part(&hash, PEER).unwrap().is_some());
        // The restart: everything is dropped and opened again from the disk and the state file.
        drop(state);
        let state = open_state(&state_path);
        let folder = locked(&state).folder(to.path().to_str().unwrap()).unwrap().id;
        let asked = Arc::new(Mutex::new(Vec::new()));
        let source = Arc::new(Logged { inner: DiskSource::new(from.path().to_path_buf(), &found), asked: asked.clone() });
        let sink = async_sink(DiskSink::new(to.path().to_path_buf(), state.clone(), folder, PEER).unwrap());
        let mut ask = roomy(to.path().to_path_buf(), state.clone(), folder);
        let (sent, received) = transfer(source, entries, &mut ask, sink, fast()).await;
        assert_eq!((received.got, sent.got.len()), (vec![hash.clone()], 1));
        assert_eq!(asked.lock().unwrap().clone(), vec![kept], "asked from the end of the part, not from 0");
        assert_eq!(std::fs::read(to.path().join("Album/big.mp3")).unwrap(), big);
        assert!(!part.exists());
        assert!(locked(&state).part(&hash, PEER).unwrap().is_none());
    }


    /// An entry for `bytes` at `path`, as an offer lists it.
    fn entry_for(path: &str, bytes: &[u8]) -> Entry {
        use sha2::{Digest, Sha256};
        Entry { hash: music_core::filesync::census::s2_name(&Sha256::digest(bytes)), size: bytes.len() as u64, path: path.into() }
    }

    /// One file received whole through a sink, in two halves so that other work can come between.
    async fn receive_by_hand(sink: &mut DiskSink, entry: &Entry, bytes: &[u8]) {
        let begun = sink.begin(entry).await.unwrap();
        sink.write(&entry.hash, &bytes[begun.kept as usize..]).await.unwrap();
        sink.commit(&entry.hash).await.unwrap();
    }

    #[tokio::test]
    async fn a_file_of_the_users_that_looks_like_a_part_is_never_truncated_or_deleted() {
        let (to, store) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let state = open_state(&store.path().join("filesync.db"));
        let (folder, _) = watched(&state, to.path());
        let bytes = content(1, 5000);
        let entry = entry_for("Album/a.mp3", &bytes);
        // The user's own files: one with the old plain part name, one with the very name a part of this file would take.
        write(to.path(), "Album/a.mp3.legato-part", b"the user's, longer than nothing");
        let tag = tag_of(&entry.hash, PEER);
        write(to.path(), &part_for("Album/a.mp3", &tag), b"the user's, with the exact name");
        let mut sink = DiskSink::new(to.path().to_path_buf(), state.clone(), folder, PEER).unwrap();
        receive_by_hand(&mut sink, &entry, &bytes).await;
        assert_eq!(std::fs::read(to.path().join("Album/a.mp3.legato-part")).unwrap(), b"the user's, longer than nothing");
        assert_eq!(std::fs::read(to.path().join(part_for("Album/a.mp3", &tag))).unwrap(), b"the user's, with the exact name");
        assert_eq!(std::fs::read(to.path().join("Album/a.mp3")).unwrap(), bytes);
        // And when the file is thrown away and asked for again, only its own part goes.
        let again = entry_for("Album/b.mp3", &content(2, 100));
        let mut sink = DiskSink::new(to.path().to_path_buf(), state.clone(), folder, PEER).unwrap();
        write(to.path(), &part_for("Album/b.mp3", &tag_of(&again.hash, PEER)), b"the user's again");
        sink.begin(&again).await.unwrap();
        sink.discard(&again.hash).await.unwrap();
        assert_eq!(std::fs::read(to.path().join(part_for("Album/b.mp3", &tag_of(&again.hash, PEER)))).unwrap(), b"the user's again");
    }

    /// A folder that is a link: a junction on Windows, where a symbolic link needs a right.
    fn link_folder(target: &Path, link: &Path) {
        #[cfg(unix)]
        std::os::unix::fs::symlink(target, link).unwrap();
        #[cfg(windows)]
        assert!(std::process::Command::new("cmd").args(["/C", "mklink", "/J"]).arg(link).arg(target).output().unwrap().status.success());
    }

    #[tokio::test]
    async fn nothing_is_written_through_a_folder_that_is_a_link() {
        let (to, outside, store) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let state = open_state(&store.path().join("filesync.db"));
        let (folder, _) = watched(&state, to.path());
        std::fs::create_dir(to.path().join("Artist")).unwrap();
        link_folder(outside.path(), &to.path().join("Artist").join("Out"));
        let mut sink = DiskSink::new(to.path().to_path_buf(), state.clone(), folder, PEER).unwrap();
        for path in ["Artist/Out/a.mp3", "Artist/Out/Deeper/a.mp3"] {
            assert!(sink.begin(&entry_for(path, &content(1, 100))).await.is_err(), "{path}");
        }
        assert_eq!(std::fs::read_dir(outside.path()).unwrap().count(), 0);
        let bytes = content(2, 100);
        receive_by_hand(&mut sink, &entry_for("Artist/In/b.mp3", &bytes), &bytes).await;
        assert_eq!(std::fs::read(to.path().join("Artist/In/b.mp3")).unwrap(), bytes, "beside it, as ever");
        // The receiving folder itself may be one: the user's choice.
        let chosen = store.path().join("Music");
        link_folder(outside.path(), &chosen);
        let mut sink = DiskSink::new(chosen, state.clone(), folder, "another").unwrap();
        let bytes = content(3, 100);
        receive_by_hand(&mut sink, &entry_for("c.mp3", &bytes), &bytes).await;
        assert_eq!(std::fs::read(outside.path().join("c.mp3")).unwrap(), bytes);
    }

    #[tokio::test]
    async fn the_place_of_a_part_that_waits_is_held_so_that_another_file_cannot_take_it() {
        let (to, store) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let state_path = store.path().join("filesync.db");
        let state = open_state(&state_path);
        let (folder, _) = watched(&state, to.path());
        let (first, second) = (content(1, 4000), content(2, 3000));
        let (one, two) = (entry_for("Album/a.mp3", &first), entry_for("Album/a.mp3", &second));
        // A first run kept half of the first file, and stopped.
        let mut sink = DiskSink::new(to.path().to_path_buf(), state.clone(), folder, PEER).unwrap();
        sink.begin(&one).await.unwrap();
        sink.write(&one.hash, &first[..2000]).await.unwrap();
        sink.flush(&one.hash).await.unwrap();
        drop(sink);
        drop(state);
        // The restart: another file asks for the same place before the first comes back.
        let state = open_state(&state_path);
        let folder = locked(&state).folder(to.path().to_str().unwrap()).unwrap().id;
        let mut sink = DiskSink::new(to.path().to_path_buf(), state.clone(), folder, PEER).unwrap();
        receive_by_hand(&mut sink, &two, &second).await;
        assert_eq!(std::fs::read(to.path().join("Album/a (2).mp3")).unwrap(), second, "the waiting place was not taken");
        let begun = sink.begin(&one).await.unwrap();
        assert_eq!(begun.kept, 2000, "the kept part was not touched");
        sink.write(&one.hash, &first[2000..]).await.unwrap();
        sink.commit(&one.hash).await.unwrap();
        assert_eq!(std::fs::read(to.path().join("Album/a.mp3")).unwrap(), first);
    }

    #[tokio::test]
    async fn two_devices_receiving_into_one_folder_never_share_a_part() {
        let (to, store) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let state = open_state(&store.path().join("filesync.db"));
        let (folder, _) = watched(&state, to.path());
        let other_peer = "0123456789abcdef0123456789abcdef";
        let (mine, theirs) = (content(1, 6000), content(2, 6000));
        // The same place, two contents, two devices, the writes interleaved.
        let (a, b) = (entry_for("Album/same.mp3", &mine), entry_for("Album/same.mp3", &theirs));
        let mut first = DiskSink::new(to.path().to_path_buf(), state.clone(), folder, PEER).unwrap();
        let mut second = DiskSink::new(to.path().to_path_buf(), state.clone(), folder, other_peer).unwrap();
        first.begin(&a).await.unwrap();
        second.begin(&b).await.unwrap();
        for step in 0..6 {
            let range = step * 1000..(step + 1) * 1000;
            first.write(&a.hash, &mine[range.clone()]).await.unwrap();
            second.write(&b.hash, &theirs[range]).await.unwrap();
        }
        first.commit(&a.hash).await.unwrap();
        second.commit(&b.hash).await.unwrap();
        let (at_a, at_b) = (landed(&state, folder, &a.hash).unwrap(), landed(&state, folder, &b.hash).unwrap());
        assert_ne!(at_a, at_b);
        assert_eq!(std::fs::read(to.path().join(&at_a)).unwrap(), mine, "the right file under the right hash");
        assert_eq!(std::fs::read(to.path().join(&at_b)).unwrap(), theirs);
        assert!(walk(to.path()).iter().all(|path| !is_part(path)));
    }

    #[tokio::test]
    async fn a_file_that_changed_since_the_census_is_gone_and_is_not_sent() {
        let (from, to, store) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        for n in 0..5 {
            write(from.path(), &format!("Album/{n}.mp3"), &content(n, 4000));
        }
        let state = open_state(&store.path().join("filesync.db"));
        let (_, found) = watched(&state, from.path());
        let source = DiskSource::new(from.path().to_path_buf(), &found);
        let entries = source.entries();
        // One grew, one only had its time moved.
        let mut grown = std::fs::OpenOptions::new().append(true).open(from.path().join("Album/2.mp3")).unwrap();
        std::io::Write::write_all(&mut grown, b"!").unwrap();
        let touched = std::fs::OpenOptions::new().write(true).open(from.path().join("Album/3.mp3")).unwrap();
        touched.set_modified(std::time::SystemTime::now() + std::time::Duration::from_secs(3600)).unwrap();
        let (folder, _) = watched(&state, to.path());
        let sink = async_sink(DiskSink::new(to.path().to_path_buf(), state.clone(), folder, PEER).unwrap());
        let mut ask = roomy(to.path().to_path_buf(), state.clone(), folder);
        let (_, received) = transfer(Arc::new(source), entries.clone(), &mut ask, sink, fast()).await;
        assert_eq!((received.got.len(), received.gone.len()), (3, 2));
        let names: Vec<String> = walk(to.path()).iter().map(|path| path.file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert!(!names.contains(&"2.mp3".to_string()) && !names.contains(&"3.mp3".to_string()), "{names:?}");
        assert!(walk(to.path()).iter().all(|path| !is_part(path)), "what was thrown away left no part");
    }

    #[tokio::test]
    async fn a_received_file_that_was_deleted_arrives_again_where_it_was_and_one_still_here_does_not() {
        let (from, to, store) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        write(from.path(), "Kept.mp3", &content(1, 3000));
        write(from.path(), "Song.mp3", &content(2, 4000));
        let state = open_state(&store.path().join("filesync.db"));
        let folder = locked(&state).folder(to.path().to_str().unwrap()).unwrap().id;
        let send_both = || async {
            let (picked, _) = pick(&[from.path().join("Kept.mp3"), from.path().join("Song.mp3")]);
            let source = DiskSource::picked(picked);
            let entries = source.entries();
            let sink = async_sink(DiskSink::new(to.path().to_path_buf(), state.clone(), folder, PEER).unwrap());
            let mut ask = roomy(to.path().to_path_buf(), state.clone(), folder);
            transfer(Arc::new(source), entries, &mut ask, sink, fast()).await.1.got.len()
        };
        assert_eq!(send_both().await, 2);
        assert_eq!(send_both().await, 0, "both are here");
        std::fs::remove_file(to.path().join("Song.mp3")).unwrap();
        // Gone from the disk, still in the state: a later sync has to see it as deleted, not as never received.
        assert_eq!(locked(&state).known(folder).unwrap().len(), 2);
        assert_eq!(send_both().await, 1, "sent again on purpose");
        assert_eq!(std::fs::read(to.path().join("Song.mp3")).unwrap(), content(2, 4000));
        assert_eq!(walk(to.path()).len(), 2);
        // Another file under its name now: that one is not touched, the song takes the next name.
        std::fs::write(to.path().join("Song.mp3"), b"another song").unwrap();
        assert_eq!(send_both().await, 1);
        assert_eq!(std::fs::read(to.path().join("Song.mp3")).unwrap(), b"another song");
        assert_eq!(std::fs::read(to.path().join("Song (2).mp3")).unwrap(), content(2, 4000));
    }

    #[tokio::test]
    async fn the_question_is_not_asked_for_what_is_here_and_an_offer_that_does_not_fit_is_declined_as_space() {
        let (to, store) = (tempfile::tempdir().unwrap(), tempfile::tempdir().unwrap());
        let state = open_state(&store.path().join("filesync.db"));
        write(to.path(), "Album/here.mp3", b"already here");
        let (folder, _) = watched(&state, to.path());
        let here = locked(&state).known(folder).unwrap()["Album/here.mp3"].hash.clone().unwrap();
        let new = |n: u8| Entry { hash: format!("s2:{}", format!("{n:02x}").repeat(32)), size: 1000, path: format!("{n}.mp3") };
        let offered = Offered { files: 3, bytes: 2012, entries: vec![Entry { hash: here, size: 12, path: "Album/here.mp3".into() }, new(1), new(2)] };
        let asked = Arc::new(AtomicUsize::new(0));
        let make = |free: u64, asked: Arc<AtomicUsize>| {
            DiskAsk::new(
                to.path().to_path_buf(),
                state.clone(),
                folder,
                Box::new(move |_| Ok(free)),
                500,
                Box::new(move |offered| {
                    asked.fetch_add(1, Ordering::SeqCst);
                    assert_eq!((offered.files, offered.bytes), (2, 2000), "what is here is not asked for");
                    all(offered)
                }),
            )
        };
        // 2000 and a margin of 500 do not fit in 2499.
        assert_eq!(make(2499, asked.clone()).decide(&offered).await, Decision::Declined(Why::Space));
        assert_eq!(asked.load(Ordering::SeqCst), 0, "the user is not bothered");
        let Decision::Want(wanted) = make(2500, asked.clone()).decide(&offered).await else { panic!("a question was due") };
        assert_eq!((wanted.len(), asked.load(Ordering::SeqCst)), (2, 1));
        // A place that cannot be measured is asked as if there were room.
        let mut unknown = DiskAsk::new(to.path().to_path_buf(), state.clone(), folder, Box::new(|_| Err(std::io::Error::other("no"))), 500, Box::new(all));
        assert!(matches!(unknown.decide(&offered).await, Decision::Want(_)));
    }
}
