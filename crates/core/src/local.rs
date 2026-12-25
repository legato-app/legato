//! Local music folders: find audio files, read tags (lofty) into Tracks. Track id = file path.

use crate::filetags::{Changes, Cover, Field, wav};
use crate::library::Library;
use crate::model::{Source, Track};
use lofty::config::ParseOptions;
use lofty::file::{FileType, TaggedFile};
use lofty::mp4::{AtomData, AtomIdent, Mp4File};
use lofty::picture::PictureType;
use lofty::prelude::*;
use lofty::probe::Probe;
use lofty::tag::{Tag, TagType};
use sha2::{Digest, Sha256};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::io::{Read, Seek};
use std::path::{Path, PathBuf};
use std::sync::atomic::{AtomicUsize, Ordering};
use std::sync::{LazyLock, Mutex, MutexGuard, PoisonError};
use std::time::{Duration, Instant, SystemTime};

/// File size and date: same = same tags.
type Stamp = (u64, Option<SystemTime>);

/// Tags read before, per file: a rescan reads only new or changed files. A watched folder rescans whole after each
/// change (one album copied into 5,000 files was 5,000 tag reads).
static KNOWN: LazyLock<Mutex<HashMap<PathBuf, (Stamp, LocalSong)>>> = LazyLock::new(Mutex::default);

/// A local file as the library keeps it: the song, and what only files tell (the Genre and Year columns, the column
/// browser's panes).
#[derive(Debug, Clone, Default, PartialEq)]
pub struct LocalSong {
    pub track: Track,
    pub genre: Option<String>,
    pub year: Option<u32>,
    /// Beats per minute and musical key as the tags say (TBPM / tmpo, TKEY / initialkey).
    pub bpm: Option<u32>,
    pub key: Option<String>,
    /// Chapters an `.m4a` holds (0: none, or another kind of file): enough of them make it an audiobook.
    pub chapters: u32,
    /// The song's own lyrics as written (`lyrics`), empty when a file read has none. A scan gives them only for files it
    /// read, new or changed: None says nothing about the others.
    pub lyrics: Option<String>,
}

impl From<Track> for LocalSong {
    fn from(track: Track) -> Self {
        Self { track, ..Self::default() }
    }
}

const AUDIO: [&str; 7] = ["mp3", "flac", "wav", "ogg", "m4a", "m4b", "aac"];

/// An audio file the library takes, by its extension.
pub fn is_audio(path: &Path) -> bool {
    path.extension().and_then(|x| x.to_str()).is_some_and(|x| AUDIO.contains(&x.to_ascii_lowercase().as_str()))
}

/// Most watched folders, and most files kept on their own (dropped outside them).
pub const MAX_FOLDERS: usize = 50;
pub const MAX_LOOSE: usize = 20_000;

/// All audio files under `roots`, recursively; an audio file given as a root, as it is (dropped alone). Each file once.
/// Symlinked dirs skipped (no loops).
pub fn scan(roots: &[PathBuf]) -> Vec<LocalSong> {
    scan_with(roots, &|_, _| {})
}

/// `scan`, telling `progress(done, total)` as the files new or changed since the last scan are read (total counts only
/// those: unchanged ones come from memory). Called from the reading threads, `done` rising by one each time.
pub fn scan_with(roots: &[PathBuf], progress: &(dyn Fn(usize, usize) + Sync)) -> Vec<LocalSong> {
    scan_read(roots, progress).songs
}

/// What a scan found, and the folders it could not read (a root or any folder under it, any error): what lay there is not
/// known to be gone (`Library::replace_local_keeping`). So are the files of known songs that did not read.
pub struct Scanned {
    pub songs: Vec<LocalSong>,
    pub unread: Vec<PathBuf>,
    /// Files there that refused to be read (held by another program, a share that dropped, a cloud out of reach).
    refused: Vec<PathBuf>,
}

/// `scan_with`, also telling the folders it could not read.
pub fn scan_read(roots: &[PathBuf], progress: &(dyn Fn(usize, usize) + Sync)) -> Scanned {
    read_listed(list(roots), &HashSet::new(), progress)
}

/// The setting that keeps, for each folder and loose file, what the last scan written to the library found there (`print`).
/// In the library, so that an older one restored is scanned again.
const PRINTS: &str = "localPrints";
/// In `PRINTS`, under a file's path: it refused to be read. Asked again at each launch, the folders only once it opens.
const REFUSED: &str = "refused";

/// One scan at a time: two at once would read every tag twice, and the slower one could write an older folder list last.
static SCANNING: Mutex<()> = Mutex::new(());

/// The library follows its folders and loose files (`roots`, read from it). A scan asked for while another runs waits for
/// it, and a list changed while the scan ran is scanned again before anything is written: the newest list wins. A folder
/// with nothing at all in it keeps its songs, at any depth: it may be a mount point whose drive is not there. Returns the
/// files in the library. Blocking.
pub fn mirror(library: &Mutex<Library>, roots: &dyn Fn(&Library) -> Vec<PathBuf>, progress: &(dyn Fn(usize, usize) + Sync)) -> anyhow::Result<usize> {
    Ok(follow(library, roots, Scan::Noticed, progress)?.unwrap_or_default())
}

/// `mirror`, asked for by the user: a folder emptied under a watched one loses its songs.
pub fn mirror_asked(library: &Mutex<Library>, roots: &dyn Fn(&Library) -> Vec<PathBuf>, progress: &(dyn Fn(usize, usize) + Sync)) -> anyhow::Result<usize> {
    Ok(follow(library, roots, Scan::Asked, progress)?.unwrap_or_default())
}

/// `mirror`, only when a file came, went or changed since the last scan written (names, sizes and dates: no tag is read and
/// the library is not written otherwise). None = nothing to do. What does not read (a drive not there yet) is no change, nor
/// is an empty list: one the user emptied was scanned as it was saved, so this one did not read.
pub fn mirror_changed(library: &Mutex<Library>, roots: &dyn Fn(&Library) -> Vec<PathBuf>, progress: &(dyn Fn(usize, usize) + Sync)) -> anyhow::Result<Option<usize>> {
    follow(library, roots, Scan::AtLaunch, progress)
}

/// Why a scan runs.
#[derive(Clone, Copy, PartialEq)]
enum Scan {
    AtLaunch,
    /// The folders, or their list, changed.
    Noticed,
    /// The user's Rescan.
    Asked,
}

fn follow(library: &Mutex<Library>, roots: &dyn Fn(&Library) -> Vec<PathBuf>, scan: Scan, progress: &(dyn Fn(usize, usize) + Sync)) -> anyhow::Result<Option<usize>> {
    let _one_at_a_time = held(&SCANNING);
    loop {
        let (wanted, last) = {
            let library = held(library);
            (roots(&library), library.setting_as::<BTreeMap<String, String>>(PRINTS).unwrap_or_default())
        };
        if scan == Scan::AtLaunch && wanted.is_empty() {
            return Ok(None);
        }
        let mut listed = list(&wanted);
        let mut prints = listed.prints.clone();
        for root in listed.unread.iter().map(|folder| folder.to_string_lossy().into_owned()) {
            // Not read: what is known of it stays, with its songs.
            if prints.remove(&root).is_some()
                && let Some(print) = last.get(&root)
            {
                prints.insert(root, print.clone());
            }
        }
        if scan == Scan::AtLaunch {
            let still_refused = last.iter().filter(|(file, print)| *print == REFUSED && !opens(Path::new(file)));
            let mut now = prints.clone();
            now.extend(still_refused.map(|(file, print)| (file.clone(), print.clone())));
            if now == last {
                return Ok(None);
            }
        }
        let known = held(library).local_files()?.into_iter().map(|(_, file, _)| file).collect();
        let empty: HashSet<PathBuf> = if scan == Scan::Asked { HashSet::new() } else { std::mem::take(&mut listed.empty).into_iter().collect() };
        let mut scanned = read_listed(listed, &known, progress);
        scanned.unread.extend(empty.iter().cloned());
        prints.extend(scanned.refused.iter().map(|file| (file.to_string_lossy().into_owned(), REFUSED.to_string())));
        let library = held(library);
        if roots(&library) != wanted {
            continue;
        }
        let count = library.replace_local_keeping(&scanned.songs, &scanned.unread)?;
        library.forget_moved_files(&empty)?;
        // For the lyrics search; a failed write never fails the scan.
        let _ = library.save_scanned_lyrics(&scanned.songs, crate::library::now_ms() / 1000);
        library.set_setting_as(PRINTS, &prints)?;
        return Ok(Some(count));
    }
}

/// A root's files in one short text: their paths, sizes and dates, in any order.
fn print(files: &[(PathBuf, Stamp)]) -> String {
    let mut files: Vec<_> = files.iter().collect();
    files.sort_unstable();
    let mut hash = Sha256::new();
    for (path, (size, date)) in files {
        let date = date.and_then(|date| date.duration_since(SystemTime::UNIX_EPOCH).ok()).map_or(0, |since| since.as_nanos());
        hash.update(path.as_os_str().as_encoded_bytes());
        // No path holds a zero byte: it ends one.
        hash.update([0]);
        hash.update(size.to_le_bytes());
        hash.update(date.to_le_bytes());
    }
    hash.finalize().iter().map(|byte| format!("{byte:02x}")).collect()
}

fn held<T>(lock: &Mutex<T>) -> MutexGuard<'_, T> {
    lock.lock().unwrap_or_else(PoisonError::into_inner)
}

/// The audio files under the roots by name, size and date, and the folders that did not read. No tag read yet.
struct Listed {
    files: Vec<(PathBuf, Stamp)>,
    unread: Vec<PathBuf>,
    /// The folders with nothing at all in them.
    empty: Vec<PathBuf>,
    /// Each root's `print`.
    prints: BTreeMap<String, String>,
}

fn list(roots: &[PathBuf]) -> Listed {
    let mut files = Vec::new();
    let mut unread = Vec::new();
    let mut empty = Vec::new();
    let mut prints = BTreeMap::new();
    for r in roots {
        let first = files.len();
        if is_audio(r) && r.is_file() {
            found(r.clone(), std::fs::metadata(r).ok(), &mut files);
        } else if is_audio(r) && r.parent().is_none_or(|folder| folder.as_os_str().is_empty() || folder.is_dir() && !reads_empty(folder)) {
            // A file dropped on its own, gone from a folder that is still there: gone. A folder that is not there either
            // (an unplugged drive), or empty as below, falls through to `walk` and counts as unread.
        } else {
            // A root that reads with nothing in it may be a mount point with nothing mounted: not known to be emptied on
            // purpose, so its songs stay until the folder is taken off the list.
            if reads_empty(r) {
                unread.push(r.clone());
            } else {
                walk(r, &mut files, &mut unread, &mut empty, &|_| false);
            }
        }
        prints.insert(r.to_string_lossy().into_owned(), print(&files[first..]));
    }
    Listed { files, unread, empty, prints }
}

fn reads_empty(folder: &Path) -> bool {
    std::fs::read_dir(folder).is_ok_and(|mut entries| entries.next().is_none())
}

/// Does a byte of the file read?
fn opens(file: &Path) -> bool {
    std::fs::File::open(file).and_then(|mut file| file.read(&mut [0])).is_ok()
}

/// A cloud file not on this disk: opening it downloads it.
fn online_only(file: &Path) -> bool {
    cfg!(windows) && std::fs::symlink_metadata(file).is_ok_and(|meta| crate::filesync::census::recalled_online(file, &meta))
}

/// The tags of the listed files, from memory where size and date did not change. A file of the library (`known`) that is
/// only online, or refuses to be read, is `unread`: its song keeps what it has.
fn read_listed(Listed { mut files, mut unread, .. }: Listed, known: &HashSet<String>, progress: &(dyn Fn(usize, usize) + Sync)) -> Scanned {
    // A dropped file a watched folder holds too.
    let mut seen = HashSet::new();
    files.retain(|(p, _)| seen.insert(p.clone()));
    let old = std::mem::take(&mut *KNOWN.lock().unwrap_or_else(PoisonError::into_inner));
    // No date known: read again.
    let kept = |path: &PathBuf, stamp: &Stamp| old.get(path).filter(|(s, _)| stamp.1.is_some() && s == stamp).map(|(_, t)| t.clone());
    let known = |path: &Path| known.contains(path.to_string_lossy().as_ref());
    files.retain(|(path, stamp)| {
        let skipped = known(path) && kept(path, stamp).is_none() && online_only(path);
        if skipped {
            unread.push(path.clone());
        }
        !skipped
    });
    let todo: Vec<&Path> = files.iter().filter(|(p, s)| kept(p, s).is_none()).map(|(p, _)| p.as_path()).collect();
    let mut fresh = read_all(&todo, progress).into_iter();
    let mut now = HashMap::with_capacity(files.len());
    let mut refused = Vec::new();
    let songs = files
        .into_iter()
        .filter_map(|(path, stamp)| {
            let song = match kept(&path, &stamp) {
                Some(song) => song,
                None => match fresh.next().expect("one read per new file") {
                    (song, true) => song,
                    (song, false) => {
                        refused.push(path.clone());
                        if known(&path) {
                            unread.push(path);
                            return None;
                        }
                        // New: listed by its name until it reads.
                        return Some(song);
                    }
                },
            };
            // Lyrics are not remembered: handed out once, to be saved for the search.
            // shortcut: an LRC added or edited beside an unchanged file waits for the first scan
            // of a run that finds a change (or its showing).
            now.insert(path, (stamp, LocalSong { lyrics: None, ..song.clone() }));
            Some(song)
        })
        .collect();
    // Files gone since are forgotten.
    *KNOWN.lock().unwrap_or_else(PoisonError::into_inner) = now;
    Scanned { songs, unread, refused }
}

/// A folder offered before it is watched, with the audio files counted in it. `more`: the count stopped before the end.
#[derive(Debug, Clone, PartialEq, Eq, serde::Serialize, ts_rs::TS)]
#[ts(export)]
pub struct CountedFolder {
    pub path: String,
    pub songs: u32,
    pub more: bool,
}

/// Where a count stops: a huge folder is not walked to its end just to be offered.
pub const COUNT_MOST: usize = 20_000;
pub const COUNT_TIME: Duration = Duration::from_secs(5);

/// The audio files under `folder`, by their names alone (no tags read), up to `most` of them or for `time`. A folder
/// that is not there holds none.
pub fn count_songs(folder: &Path, most: usize, time: Duration) -> CountedFolder {
    let until = Instant::now() + time;
    let mut files = Vec::new();
    let more = walk(folder, &mut files, &mut Vec::new(), &mut Vec::new(), &|counted| counted >= most || Instant::now() >= until);
    CountedFolder { path: folder.to_string_lossy().into_owned(), songs: files.len() as u32, more }
}

/// `stop(files found so far)` is asked before each entry; true from here: it stopped the walk.
fn walk(dir: &Path, out: &mut Vec<(PathBuf, Stamp)>, unread: &mut Vec<PathBuf>, empty: &mut Vec<PathBuf>, stop: &dyn Fn(usize) -> bool) -> bool {
    let Ok(entries) = std::fs::read_dir(dir) else {
        unread.push(dir.to_path_buf());
        return false;
    };
    let mut holds_nothing = true;
    for entry in entries {
        holds_nothing = false;
        if stop(out.len()) {
            return true;
        }
        // An entry that fails to read (a share that drops mid-scan) hides files of this folder: it is unread.
        let Ok(e) = entry else {
            unread.push(dir.to_path_buf());
            continue;
        };
        let path = e.path();
        let Ok(kind) = e.file_type() else {
            unread.push(path);
            continue;
        };
        if kind.is_dir() {
            if walk(&path, out, unread, empty, stop) {
                return true;
            }
        } else if kind.is_file() && is_audio(&path) {
            let meta = e.metadata().ok();
            // The empty file a received song's name is held with while its part is renamed over it: not a song yet.
            if meta.as_ref().is_some_and(|meta| meta.len() == 0) && has_part_twin(&path) {
                continue;
            }
            found(path, meta, out);
        } else if kind.is_file() {
            clear_left_copy(&path, SystemTime::now());
        }
    }
    if holds_nothing {
        empty.push(dir.to_path_buf());
    }
    false
}

/// Is a file of this folder a part of this one (`<name>.<tag>.legato-part`)? Asked only of empty files.
fn has_part_twin(path: &Path) -> bool {
    let (Some(parent), Some(name)) = (path.parent(), path.file_name().and_then(|name| name.to_str())) else { return false };
    let Ok(entries) = std::fs::read_dir(parent) else { return false };
    entries.flatten().any(|entry| entry.file_name().to_str().is_some_and(|other| other.len() > name.len() && other.starts_with(name) && other[name.len()..].starts_with('.') && other.ends_with(crate::filesync::place::PART)))
}

fn found(path: PathBuf, meta: Option<std::fs::Metadata>, out: &mut Vec<(PathBuf, Stamp)>) {
    out.push((path, meta.map_or((0, None), |m| stamp(&m))));
}

fn stamp(meta: &std::fs::Metadata) -> Stamp {
    (meta.len(), meta.modified().ok())
}

/// The folders the user's list keeps: absolute ones, a new one only if it exists now. A folder already in the saved list
/// was checked when it came in and stays even if it does not read now (an unplugged drive: taking it off the list would
/// drop its songs, plays and ratings), until the user removes it.
pub fn keep_watched(typed: Vec<String>, saved: &[String]) -> Vec<String> {
    typed.into_iter().map(|f| f.trim().to_string()).filter(|f| Path::new(f).is_absolute() && (Path::new(f).is_dir() || saved.contains(f))).take(MAX_FOLDERS).collect()
}

/// The provider of Android's own storage (the phone and its SD card): the only one whose folders have a real path.
pub const PHONE_STORAGE: &str = "com.android.externalstorage.documents";

/// The real path of a folder picked in Android's folder picker. `document_id` is the picked tree's id, `primary:Music/Rock`
/// or `1234-ABCD:Music` (volume, colon, path inside it); `volumes` maps each volume's id (`primary` or its uuid) to its
/// folder. None for another provider (Downloads, Drive, `msf:`, `raw:`), a volume with no folder, or a path that climbs
/// out of its volume. Dec 2026: the id's form is stable since Android 5, not a written contract.
pub fn tree_path(authority: &str, document_id: &str, volumes: &HashMap<String, String>) -> Option<String> {
    if authority != PHONE_STORAGE {
        return None;
    }
    let (volume, inside) = document_id.split_once(':')?;
    // Android's paths, built by hand: the tests run on Windows too, where '/storage' is not absolute.
    let root = volumes.get(volume)?.trim_end_matches('/');
    if volume.is_empty() || !root.starts_with('/') {
        return None;
    }
    let mut path = root.to_string();
    for part in inside.split('/').filter(|part| !part.is_empty()) {
        if part == "." || part == ".." || part.contains(['\\', '\0']) {
            return None;
        }
        path.push('/');
        path.push_str(part);
    }
    Some(path)
}

/// A drop from Explorer: a folder joins `folders` (unless one holds it already), an audio file outside them joins `loose`,
/// each once; a file a new folder holds leaves `loose`. Returns the folders added.
pub fn take_drop(dropped: &[PathBuf], folders: &mut Vec<String>, loose: &mut Vec<String>) -> usize {
    let before = folders.len();
    for d in dropped.iter().filter(|p| p.is_dir()) {
        if folders.len() < MAX_FOLDERS && !folders.iter().any(|f| d.starts_with(f)) {
            folders.push(d.to_string_lossy().into_owned());
        }
    }
    let watched = |p: &Path| folders.iter().any(|f| p.starts_with(f));
    loose.retain(|f| !watched(Path::new(f)));
    for f in dropped.iter().filter(|p| is_audio(p) && p.is_file() && !watched(p)) {
        let f = f.to_string_lossy().into_owned();
        if loose.len() < MAX_LOOSE && !loose.contains(&f) {
            loose.push(f);
        }
    }
    folders.len() - before
}

/// Tags of `paths`, in order, read on a few threads: one file's disk wait overlaps another's parsing. False: the file
/// refused to be read, only its name speaks.
fn read_all(paths: &[&Path], progress: &(dyn Fn(usize, usize) + Sync)) -> Vec<(LocalSong, bool)> {
    let next = AtomicUsize::new(0);
    let done = AtomicUsize::new(0);
    let workers = std::thread::available_parallelism().map_or(1, |n| n.get()).min(8).min(paths.len());
    let mut got: Vec<(usize, (LocalSong, bool))> = std::thread::scope(|s| {
        let handles: Vec<_> = (0..workers)
            .map(|_| {
                s.spawn(|| {
                    let mut mine = Vec::new();
                    loop {
                        let i = next.fetch_add(1, Ordering::Relaxed);
                        let Some(p) = paths.get(i) else { return mine };
                        let song = read_song(p);
                        // No length: no audio in it, or the file never opened. The second is not the file's word.
                        let reads = song.track.duration_ms.is_some() || opens(p);
                        mine.push((i, (song, reads)));
                        progress(done.fetch_add(1, Ordering::Relaxed) + 1, paths.len());
                    }
                })
            })
            .collect();
        handles.into_iter().flat_map(|h| h.join().expect("tag reader")).collect()
    });
    got.sort_unstable_by_key(|(i, _)| *i);
    got.into_iter().map(|(_, t)| t).collect()
}

/// ReplayGain a scanner wrote in a file (foobar2000, MusicBee, rsgain…): the track's gain to -18 LUFS (dB) and peak
/// (1.0 = full scale), the album's when there.
#[derive(Debug, Clone, Copy, PartialEq)]
pub struct ReplayGain {
    pub track_db: f32,
    pub track_peak: Option<f32>,
    pub album: Option<(f32, Option<f32>)>,
}

/// A file's ReplayGain tags (ID3's TXXX, Vorbis comments, MP4 freeform, APE: names in any case). None without a
/// track gain.
pub fn replay_gain(path: &Path) -> Option<ReplayGain> {
    let file = tagged(path)?;
    let value = |key: ItemKey, range: std::ops::RangeInclusive<f32>| {
        // "-6.54 dB", "+2.10 dB", "0.988251".
        let num = |s: &str| s.trim().trim_end_matches(|c: char| c.is_ascii_alphabetic()).trim().parse::<f32>().ok().filter(|v| range.contains(v));
        file.primary_tag().into_iter().chain(file.tags()).find_map(|t| t.get_string(key).and_then(num))
    };
    let peak = |key| value(key, 0.000_01..=10.0);
    Some(ReplayGain {
        track_db: value(ItemKey::ReplayGainTrackGain, -60.0..=60.0)?,
        track_peak: peak(ItemKey::ReplayGainTrackPeak),
        album: value(ItemKey::ReplayGainAlbumGain, -60.0..=60.0).map(|db| (db, peak(ItemKey::ReplayGainAlbumPeak))),
    })
}

/// The file's tags and properties, covers left out (read() never shows them; picture() reads them on demand).
fn tagged(path: &Path) -> Option<TaggedFile> {
    opened(path, ParseOptions::new().read_cover_art(false))
}

fn opened(path: &Path, options: ParseOptions) -> Option<TaggedFile> {
    let named = parsed(Probe::open(path).ok()?, options).ok();
    // Dec 2026: an Opus or a Speex named .ogg says what it is inside. MP3 and AAC have no such mark: only guessed, not taken.
    named.or_else(|| {
        let probe = Probe::open(path).ok()?.guess_file_type().ok()?;
        matches!(probe.file_type()?, FileType::Opus | FileType::Speex | FileType::Vorbis | FileType::Flac | FileType::Mp4 | FileType::Wav).then(|| parsed(probe, options).ok())?
    })
}

/// Looks inside for the file's kind, whatever its name.
fn recognised(path: &Path) -> anyhow::Result<TaggedFile> {
    parsed(Probe::open(path)?.guess_file_type()?, ParseOptions::new().read_cover_art(false))
}

fn parsed(probe: Probe<std::io::BufReader<std::fs::File>>, options: ParseOptions) -> anyhow::Result<TaggedFile> {
    if probe.file_type() == Some(FileType::Wav) {
        let mut reader = probe.into_inner();
        let info = wav::info(&mut reader);
        reader.rewind()?;
        let mut file = Probe::with_file_type(reader, FileType::Wav).options(options).read()?;
        with_info(&mut file, info);
        return Ok(file);
    }
    if probe.file_type() != Some(FileType::Mp4) {
        return Ok(probe.options(options).read()?);
    }
    // Dec 2026: lofty's common tag leaves out a tempo kept as a number, what iTunes and this app write.
    let mp4 = Mp4File::read_from(&mut probe.into_inner(), options)?;
    let tempo = mp4.ilst().and_then(|items| items.get(&AtomIdent::Fourcc(*b"tmpo"))).and_then(|item| {
        item.data().find_map(|data| match data {
            AtomData::SignedInteger(tempo) => Some(tempo.to_string()),
            AtomData::UnsignedInteger(tempo) => Some(tempo.to_string()),
            _ => None,
        })
    });
    let mut file = TaggedFile::from(mp4);
    if let (Some(tempo), Some(tag)) = (tempo, file.primary_tag_mut()) {
        tag.insert_text(ItemKey::IntegerBpm, tempo);
    }
    Ok(file)
}

/// Dec 2026: a WAV's INFO says what its tag doesn't, an accent or a "3/9" lofty leaves out included.
fn with_info(file: &mut TaggedFile, info: Vec<(Field, String)>) {
    let shown = tags_of(file).fields();
    let kind = file.primary_tag().or_else(|| file.first_tag()).map_or(TagType::RiffInfo, Tag::tag_type);
    for (field, value) in info {
        let key = match field {
            Field::Title => ItemKey::TrackTitle,
            Field::Artist => ItemKey::TrackArtist,
            Field::Album => ItemKey::AlbumTitle,
            Field::Genre => ItemKey::Genre,
            Field::Year => ItemKey::RecordingDate,
            Field::Track => ItemKey::TrackNumber,
            Field::TrackTotal => ItemKey::TrackTotal,
            _ => continue,
        };
        if shown.contains(&(field, None)) {
            if file.tag(kind).is_none() {
                file.insert_tag(Tag::new(kind));
            }
            if let Some(tag) = file.tag_mut(kind) {
                tag.insert_text(key, value);
            }
        }
    }
}

/// A track number opening a file name, tried in order: "1-01 " (disc-track), "01. " / "01_" / "01) ", "01 - ", "01-",
/// "01 " (zero-padded only: "99 Luftballons" and "2 Become 1" are titles).
static TRACK_NO: LazyLock<[regex::Regex; 5]> = LazyLock::new(|| {
    [r"^\d-\d{2}(?:\s*[._)]|\s+-)?\s+", r"^\d{1,3}\s*[._)]\s*", r"^\d{1,3}\s+-\s+", r"^\d{1,3}-", r"^0\d{1,2}\s+"].map(|p| regex::Regex::new(p).expect("valid regex"))
});
/// After " - ", a version of the title rather than the title ("Imagine - Remastered 2010", "Get Lucky - Radio Edit").
static VERSION: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"(?i)^(?:\d{4}\s+)?(?:remaster(?:ed)?|live|version|edit(?:ed|ion)?|(?:re)?mix(?:ed)?|demo|acoustic|instrumental|mono|stereo|radio|single|bonus|extended|original|explicit|clean)\b").expect("valid regex")
});

/// What a file name says when tags don't (ripped and downloaded files): its track number goes, "Artist - Title" splits.
/// 2026-10-30: the whole name was the title and every such file "Unknown artist", so none linked to the same song from
/// another service.
pub fn from_name(stem: &str) -> (Option<String>, String) {
    let stem = stem.trim();
    // Never into a number: "1-800-273-8255" stays whole.
    let name = TRACK_NO.iter().filter_map(|re| re.find(stem)).find(|m| stem[m.end()..].starts_with(|c: char| !c.is_ascii_digit())).map_or(stem, |m| &stem[m.end()..]);
    match split_credit(name) {
        Some((artist, title)) => (Some(artist.to_string()), title.to_string()),
        None => (None, name.trim().to_string()),
    }
}

/// "Artist - Title" cut at its first dash (a hyphen with spaces, an en or an em dash), both sides trimmed. None: a side
/// is empty, or the right one is a version of the title or only tags (`matching::only_tags`).
pub fn split_credit(name: &str) -> Option<(&str, &str)> {
    [" - ", " – ", " — "].iter().find_map(|dash| {
        let (artist, title) = name.split_once(dash)?;
        let (artist, title) = (artist.trim(), title.trim());
        (!artist.is_empty() && !title.is_empty() && !VERSION.is_match(title) && !crate::matching::only_tags(title)).then_some((artist, title))
    })
}

/// Tags when present, file name otherwise. Unreadable file still listed (engine reports errors).
pub fn read(path: &Path) -> Track {
    read_song(path).track
}

/// The file's song, genre and year (a library row).
pub fn read_song(path: &Path) -> LocalSong {
    let file = tagged(path);
    let tag = file.as_ref().and_then(|f| f.primary_tag().or_else(|| f.first_tag()));
    let text = |v: Option<std::borrow::Cow<str>>| v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    let (name_artist, name_title) = from_name(&path.file_stem().unwrap_or_default().to_string_lossy());
    let title = text(tag.and_then(|t| t.title()));
    // The name's artist only where its title is the song's (a title tag saying otherwise: the name is something else).
    let artist = text(tag.and_then(|t| t.artist())).or_else(|| name_artist.filter(|_| title.as_deref().is_none_or(|t| t.eq_ignore_ascii_case(&name_title))));
    let track = Track {
        title: title.unwrap_or(name_title),
        artist: artist.unwrap_or_else(|| "Unknown artist".into()),
        album: text(tag.and_then(|t| t.album())),
        duration_ms: file.as_ref().map(|f| f.properties().duration().as_millis() as u32).filter(|d| *d > 0),
        isrc: tag.and_then(|t| t.get_string(ItemKey::Isrc)).map(|s| s.trim().to_uppercase()).filter(|s| !s.is_empty()),
        ids: BTreeMap::from([(Source::Local, path.to_string_lossy().into_owned())]),
        art: None,
        // Your own audio files.
        musicness: Some(crate::musicness::Musicness::Music),
        explicit: false,
    };
    // Read as the song editor reads them (`file_tags`).
    let bpm = tag.and_then(|t| t.get_string(ItemKey::IntegerBpm).or_else(|| t.get_string(ItemKey::Bpm))).and_then(bpm_of);
    let key = text(tag.and_then(|t| t.get_string(ItemKey::InitialKey).map(Into::into))).filter(|k| k.chars().count() <= 12);
    let lyrics = lrc_beside(path).or_else(|| tag_lyrics(file.as_ref()?));
    LocalSong { track, genre: text(tag.and_then(|t| t.genre())), year: tag.and_then(|t| t.get_string(ItemKey::RecordingDate)).and_then(year_of), bpm, key, chapters: chapter_count(path), lyrics: Some(lyrics.unwrap_or_default()) }
}

/// An `.m4b` is a book by its name: only an `.m4a` is opened for its chapters.
fn chapter_count(path: &Path) -> u32 {
    if !path.extension().is_some_and(|extension| extension.eq_ignore_ascii_case("m4a")) {
        return 0;
    }
    std::fs::File::open(path).map_or(0, |file| crate::chapters::read_chapters(&mut std::io::BufReader::new(file)).len() as u32)
}

/// "128", "127.6", " 90 ": whole beats per minute in a believable range (a tag can hold anything), else none.
fn bpm_of(s: &str) -> Option<u32> {
    let v = s.trim().parse::<f32>().ok().filter(|v| v.is_finite())?.round();
    (30.0..=400.0).contains(&v).then_some(v as u32)
}

/// Embedded cover (front cover first, else any picture): bytes + MIME type.
pub fn picture(path: &Path) -> Option<(Vec<u8>, String)> {
    let file = opened(path, ParseOptions::new())?;
    // The main tag first: the one an edit changes.
    let pics: Vec<_> = file.primary_tag().into_iter().chain(file.tags()).flat_map(|t| t.pictures()).collect();
    let pic = pics.iter().find(|p| p.pic_type() == PictureType::CoverFront).or(pics.first())?;
    Some((pic.data().to_vec(), pic.mime_type().map_or("image/jpeg", |m| m.as_str()).to_string()))
}

/// Most a song's own lyrics may weigh here (an LRC is ~5 kB, a word-timed one ~30 kB).
pub const LYRICS_MAX: usize = 256 * 1024;

/// The song's own lyrics, as written: the LRC file beside it (same name), else its lyrics tag (ID3's USLT, Vorbis'
/// LYRICS, MP4's ©lyr). None = neither, empty, or over `LYRICS_MAX`.
pub fn lyrics(path: &Path) -> Option<String> {
    lrc_beside(path).or_else(|| tag_lyrics(&tagged(path)?))
}

fn usable_lyrics(text: &str) -> Option<String> {
    Some(text.trim_start_matches('\u{feff}')).filter(|s| !s.trim().is_empty() && s.len() <= LYRICS_MAX).map(str::to_string)
}

fn lrc_beside(path: &Path) -> Option<String> {
    let lrc = path.with_extension("lrc");
    if !std::fs::metadata(&lrc).is_ok_and(|m| m.is_file() && m.len() <= LYRICS_MAX as u64) {
        return None;
    }
    std::fs::read(&lrc).ok().and_then(|b| usable_lyrics(&crate::playfile::decode(&b)?))
}

fn tag_lyrics(file: &TaggedFile) -> Option<String> {
    file.primary_tag().into_iter().chain(file.tags()).find_map(|t| t.get_string(ItemKey::Lyrics).or_else(|| t.get_string(ItemKey::UnsyncLyrics)).and_then(usable_lyrics))
}

/// A local file's tags as Edit song info shows them; None = not there.
#[derive(Debug, Clone, Default, PartialEq, Eq, serde::Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct FileTags {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub genre: Option<String>,
    pub year: Option<u32>,
    pub track: Option<u32>,
    pub track_total: Option<u32>,
    pub disc: Option<u32>,
    pub bpm: Option<u32>,
    pub key: Option<String>,
}

/// The file's main tag, read for the editor (like `read`: its first tag when the main kind is absent).
pub fn file_tags(path: &Path) -> FileTags {
    tagged(path).map_or_else(FileTags::default, |file| tags_of(&file))
}

fn tags_of(file: &TaggedFile) -> FileTags {
    let Some(tag) = file.primary_tag().or_else(|| file.first_tag()) else { return FileTags::default() };
    let text = |v: Option<&str>| v.map(|s| s.trim().to_string()).filter(|s| !s.is_empty());
    FileTags {
        title: text(tag.get_string(ItemKey::TrackTitle)),
        artist: text(tag.get_string(ItemKey::TrackArtist)),
        album: text(tag.get_string(ItemKey::AlbumTitle)),
        album_artist: text(tag.get_string(ItemKey::AlbumArtist)),
        genre: text(tag.get_string(ItemKey::Genre)),
        year: tag.get_string(ItemKey::RecordingDate).and_then(year_of),
        // 0 = taken off, its total left there ("0/12").
        track: tag.track().filter(|n| *n > 0),
        track_total: tag.track_total().filter(|n| *n > 0),
        disc: tag.disk().filter(|n| *n > 0),
        bpm: tag.get_string(ItemKey::IntegerBpm).or_else(|| tag.get_string(ItemKey::Bpm)).and_then(bpm_of),
        key: text(tag.get_string(ItemKey::InitialKey)).filter(|k| k.chars().count() <= 12),
    }
}

/// "2019", "2019-05-02", "2019/05": the year. Anything else: none.
fn year_of(date: &str) -> Option<u32> {
    let y = date.trim().get(..4)?;
    y.bytes().all(|b| b.is_ascii_digit()).then(|| y.parse().ok()).flatten().filter(|y| *y > 0)
}

/// What the user rewrites in local files' tags (right-click › Edit song info, one song or several). None = as it is;
/// empty text or 0 = taken off.
#[derive(Debug, Clone, Default)]
pub struct TagEdit {
    pub title: Option<String>,
    pub artist: Option<String>,
    pub album: Option<String>,
    pub album_artist: Option<String>,
    pub genre: Option<String>,
    pub year: Option<u32>,
    pub track: Option<u32>,
    pub track_total: Option<u32>,
    pub disc: Option<u32>,
    /// Tempo (0 = taken off) and key (empty = taken off).
    pub bpm: Option<u32>,
    pub key: Option<String>,
    /// New front cover (PNG / JPEG / WebP / GIF bytes); None = the one there stays.
    pub cover: Option<Vec<u8>>,
    pub remove_cover: bool,
}

/// A year as every format writes it: 0999 (fewer digits are not read back).
fn four_digits(year: u32) -> String {
    format!("{year:04}")
}

impl FileTags {
    /// The fields but the lyrics, as `rewrite` takes them.
    fn fields(&self) -> [(Field, Option<String>); 11] {
        let number = |n: Option<u32>| n.map(|n| n.to_string());
        [
            (Field::Title, self.title.clone()),
            (Field::Artist, self.artist.clone()),
            (Field::Album, self.album.clone()),
            (Field::AlbumArtist, self.album_artist.clone()),
            (Field::Genre, self.genre.clone()),
            (Field::Year, self.year.map(four_digits)),
            (Field::Track, number(self.track)),
            (Field::TrackTotal, number(self.track_total)),
            (Field::Disc, number(self.disc)),
            (Field::Tempo, number(self.bpm)),
            (Field::Key, self.key.clone()),
        ]
    }
}

/// What the app shows of a file, the lyrics included.
fn fields_of(file: &TaggedFile) -> Vec<(Field, Option<String>)> {
    let mut fields = tags_of(file).fields().to_vec();
    fields.push((Field::Lyrics, tag_lyrics(file).map(|text| text.trim().to_string())));
    fields
}

/// The day the song came to this PC, that Windows shows and sorts by: a copy would say today.
#[cfg(windows)]
fn keep_created(song: &Path, copy: &std::fs::File) {
    use std::os::windows::fs::FileTimesExt;
    if let Ok(created) = std::fs::metadata(song).and_then(|meta| meta.created()) {
        // Some disks keep no such date: the edit is worth more.
        let _ = copy.set_times(std::fs::FileTimes::new().set_created(created));
    }
}

/// The extension of the copy an edit writes, after the song's name and a number of its own.
const COPY: &str = "legato-tmp";

/// A copy left by an edit cut short (the PC turned off): its song is there, whole. A day old: no edit still under way,
/// on another PC that shares the folder either.
fn clear_left_copy(path: &Path, now: SystemTime) {
    let last = |meta: std::fs::Metadata| meta.modified().ok().max(meta.created().ok());
    if path.extension().is_some_and(|extension| extension == COPY)
        && path.with_extension("").with_extension("").is_file()
        && std::fs::metadata(path).ok().and_then(last).and_then(|last| now.duration_since(last).ok()).is_some_and(|age| age > Duration::from_secs(24 * 3600))
    {
        let _ = std::fs::remove_file(path);
    }
}

/// `write` fills a file next to `path`, which then takes its place: a failure leaves the original untouched and nothing
/// beside it. Not an audio extension: the folder watcher ignores it.
fn swapped(path: &Path, write: impl FnOnce(&Path) -> anyhow::Result<()>) -> anyhow::Result<()> {
    // A link stays one: the file it leads to is replaced.
    let path = if path.is_symlink() { path.canonicalize()? } else { path.to_path_buf() };
    // A name of its own: another Legato (on another PC that shares the folder) may edit the same song now.
    let number = SystemTime::now().duration_since(SystemTime::UNIX_EPOCH)?.subsec_nanos() ^ std::process::id().rotate_left(16);
    let mut copy = path.as_os_str().to_owned();
    copy.push(format!(".{number:08x}.{COPY}"));
    let copy = PathBuf::from(copy);
    write(&copy).and_then(|()| Ok(std::fs::rename(&copy, &path)?)).inspect_err(|_| drop(std::fs::remove_file(&copy)))
}

/// The one way into a song's own file: what is asked and not there yet goes in its main tag, every other byte as it was
/// (`filetags`), the audio itself never touched. Nothing to change: nothing written.
fn rewrite(path: &Path, mut changes: Changes) -> anyhow::Result<()> {
    // One at a time: two edits of a song would share its copy.
    static WRITING: Mutex<()> = Mutex::new(());
    let _alone = held(&WRITING);
    let unedited = stamp(&std::fs::metadata(path)?);
    let file = recognised(path)?;
    // MP3 and AAC are only guessed, from two bytes: what bears another format's name is that one, damaged.
    let guessed = |kind| matches!(kind, FileType::Mpeg | FileType::Aac);
    anyhow::ensure!(!guessed(file.file_type()) || FileType::from_path(path).is_none_or(guessed), crate::filetags::DAMAGED);
    let shown = fields_of(&file);
    changes.fields.retain(|asked| !shown.contains(asked));
    if changes.fields.is_empty() && changes.cover.is_none() {
        return Ok(());
    }
    let has_tag = file.primary_tag().is_some();
    if !has_tag {
        // No cover of ours to take off.
        if changes.fields.is_empty() && matches!(changes.cover, Some(None)) {
            return Ok(());
        }
        // The new main tag hides the old kind (ID3v1, APE, INFO) from the app: it opens with what that one says.
        for (field, value) in &shown {
            if value.is_some() && *field != Field::Lyrics && changes.of(*field).is_none() {
                changes.fields.push((*field, value.clone()));
            }
        }
    }
    let mut original = std::io::BufReader::new(std::fs::File::open(path)?);
    let splices = crate::filetags::plan(&mut original, file.file_type(), &changes, has_tag)?;
    if splices.is_empty() {
        return Ok(());
    }
    anyhow::ensure!(!std::fs::metadata(path)?.permissions().readonly(), "This file is read-only");
    swapped(path, |copy| {
        std::fs::copy(path, copy)?;
        let mut written = std::fs::OpenOptions::new().write(true).open(copy)?;
        crate::filetags::apply(&mut original, &mut written, &splices)?;
        let end = written.stream_position()?;
        written.set_len(end)?;
        #[cfg(windows)]
        keep_created(path, &written);
        written.sync_all()?;
        drop(written);
        let mut written = std::io::BufReader::new(std::fs::File::open(copy)?);
        crate::filetags::prove(&mut original, &mut written, &splices, file.file_type())?;
        drop(written);
        // Another tag of the file can hide the edited one.
        let after = fields_of(&recognised(copy)?);
        // A genre asked as a number is shown by its name: another one than before is enough.
        let genre_changed = !after.iter().any(|field| field.0 == Field::Genre && shown.contains(field));
        let kept = changes.fields.iter().all(|asked| after.contains(asked) || (asked.0 == Field::Genre && genre_changed));
        anyhow::ensure!(kept, crate::filetags::DAMAGED);
        // Saved by another program in the meantime: its work is not undone.
        anyhow::ensure!(stamp(&std::fs::metadata(path)?) == unedited, "Another program changed this file: try again");
        // Not every disk lets a file held open be replaced.
        drop(original);
        Ok(())
    })
}

/// What's asked into the file's main tag, the rest as it was (right-click › Edit song info).
pub fn write_tags(path: &Path, edit: &TagEdit) -> anyhow::Result<()> {
    let texts = [
        (Field::Title, &edit.title),
        (Field::Artist, &edit.artist),
        (Field::Album, &edit.album),
        (Field::AlbumArtist, &edit.album_artist),
        (Field::Genre, &edit.genre),
        (Field::Key, &edit.key),
    ];
    let year = edit.year.map(|year| (Field::Year, Some(year).filter(|y| *y != 0).map(four_digits)));
    let numbers = [(Field::Track, edit.track), (Field::TrackTotal, edit.track_total), (Field::Disc, edit.disc), (Field::Tempo, edit.bpm)];
    let texts = texts.into_iter().filter_map(|(field, value)| Some((field, Some(value.as_deref()?.trim().to_string()).filter(|v| !v.is_empty()))));
    let numbers = numbers.into_iter().filter_map(|(field, value)| Some((field, Some(value?).filter(|n| *n != 0).map(|n| n.to_string()))));
    let cover = match &edit.cover {
        None => edit.remove_cover.then_some(None),
        Some(bytes) => {
            let mime = match crate::themefile::image_ext(bytes) {
                Some("png") => "image/png",
                Some("jpg") => "image/jpeg",
                Some("gif") => "image/gif",
                Some("webp") => "image/webp",
                _ => anyhow::bail!("Not a PNG, JPEG, WebP or GIF picture"),
            };
            Some(Some(Cover { bytes: bytes.clone(), mime }))
        }
    };
    rewrite(path, Changes { fields: texts.chain(numbers).chain(year).collect(), cover })
}

/// Saves the song's lyrics (LRC text, or plain) where it keeps them: the LRC file beside it when there is one, else its
/// main tag (ID3's USLT, Vorbis' LYRICS, MP4's ©lyr; MusicBee and foobar2000 read LRC text there too).
pub fn write_lyrics(path: &Path, text: &str) -> anyhow::Result<()> {
    let lrc = path.with_extension("lrc");
    if lrc.is_file() {
        if lrc_beside(path).is_some_and(|there| there.trim() == text.trim()) {
            return Ok(());
        }
        return swapped(&lrc, |copy| Ok(std::fs::write(copy, text)?));
    }
    rewrite(path, Changes { fields: vec![(Field::Lyrics, Some(text.trim().to_string()))], cover: None })
}

#[cfg(test)]
pub(crate) mod tests {
    use super::*;

    #[test]
    fn reads_genre_and_year() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.wav");
        wav(&p);
        let s = read_song(&p);
        assert_eq!((s.genre, s.year), (None, None));
        let mut tag = lofty::tag::Tag::new(lofty::tag::TagType::Id3v2);
        tag.set_genre("Jazz".into());
        tag.insert_text(ItemKey::RecordingDate, "1959-08-17".into());
        tag.insert_text(ItemKey::IntegerBpm, "127.6".into());
        tag.insert_text(ItemKey::InitialKey, "Am".into());
        tag.save_to_path(&p, lofty::config::WriteOptions::default()).unwrap();
        let s = read_song(&p);
        assert_eq!((s.genre.as_deref(), s.year, s.track.title.as_str()), (Some("Jazz"), Some(1959), "a"));
        assert_eq!((s.bpm, s.key.as_deref()), (Some(128), Some("Am")));
    }

    #[test]
    fn a_tempo_tag_is_a_believable_whole_number_or_nothing() {
        for (tag, want) in [("128", Some(128)), (" 90 ", Some(90)), ("127.6", Some(128)), ("0", None), ("29", None), ("9000", None), ("fast", None), ("NaN", None), ("", None), ("-120", None)] {
            assert_eq!(bpm_of(tag), want, "{tag:?}");
        }
    }

    #[test]
    fn an_m4a_s_chapters_are_counted_at_the_scan() {
        let folder = tempfile::tempdir().unwrap();
        let bytes = crate::chapters::tests::book(&[(0, "One"), (60_000, "Two")]);
        for (name, counted) in [("a.m4a", 2), ("a.M4A", 2), ("a.mp3", 0)] {
            let path = folder.path().join(name);
            std::fs::write(&path, &bytes).unwrap();
            assert_eq!(read_song(&path).chapters, counted, "{name}");
        }
    }

    #[test]
    fn audio_by_extension() {
        assert!(is_audio(Path::new("C:/Music/a.MP3")));
        assert!(is_audio(Path::new("b.flac")));
        assert!(is_audio(Path::new("a book.M4B")));
        assert!(!is_audio(Path::new("cover.jpg")));
        assert!(!is_audio(Path::new("folder")));
    }

    /// 1 s silent 8 kHz mono WAV, no tags.
    pub fn wav(path: &Path) {
        let n: u32 = 8000;
        let mut b = Vec::new();
        b.extend(b"RIFF");
        b.extend((36 + n * 2).to_le_bytes());
        b.extend(b"WAVEfmt ");
        b.extend(16u32.to_le_bytes());
        b.extend(1u16.to_le_bytes());
        b.extend(1u16.to_le_bytes());
        b.extend(n.to_le_bytes());
        b.extend((n * 2).to_le_bytes());
        b.extend(2u16.to_le_bytes());
        b.extend(16u16.to_le_bytes());
        b.extend(b"data");
        b.extend((n * 2).to_le_bytes());
        b.resize(b.len() + (n * 2) as usize, 0);
        std::fs::write(path, b).unwrap();
    }

    #[test]
    fn scans_nested_audio_and_reads_fallbacks() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("Album")).unwrap();
        wav(&dir.path().join("Album").join("01 Intro.WAV"));
        std::fs::write(dir.path().join("cover.jpg"), b"x").unwrap();
        let found: Vec<Track> = scan(&[dir.path().to_path_buf(), dir.path().join("missing")]).into_iter().map(|s| s.track).collect();
        assert_eq!(found.len(), 1);
        let t = &found[0];
        assert_eq!((t.title.as_str(), t.artist.as_str()), ("Intro", "Unknown artist"));
        assert_eq!(t.duration_ms, Some(1000));
        assert!(t.ids[&Source::Local].ends_with("01 Intro.WAV"));
    }

    #[test]
    fn a_file_dropped_alone_is_scanned_once() {
        let dir = tempfile::tempdir().unwrap();
        let (folder, alone) = (dir.path().join("Album"), dir.path().join("Alone.wav"));
        std::fs::create_dir(&folder).unwrap();
        wav(&folder.join("Song.wav"));
        wav(&alone);
        std::fs::write(dir.path().join("notes.txt"), b"x").unwrap();
        // The folder, a file on its own, the folder's file again, a text file, a file gone.
        let found: Vec<Track> = scan(&[folder.clone(), alone, folder.join("Song.wav"), dir.path().join("notes.txt"), dir.path().join("gone.mp3")]).into_iter().map(|s| s.track).collect();
        let mut titles: Vec<&str> = found.iter().map(|t| t.title.as_str()).collect();
        titles.sort_unstable();
        assert_eq!(titles, ["Alone", "Song"]);
    }

    #[test]
    fn a_root_that_is_not_there_is_unread_but_a_file_gone_from_its_folder_is_not() {
        let dir = tempfile::tempdir().unwrap();
        let (here, unplugged) = (dir.path().join("Here"), dir.path().join("Drive"));
        std::fs::create_dir(&here).unwrap();
        wav(&here.join("In.wav"));
        let loose_gone = here.join("gone.mp3");
        let loose_on_the_drive = unplugged.join("Alone.wav");
        let scanned = scan_read(&[here.clone(), unplugged.clone(), loose_gone, loose_on_the_drive.clone()], &|_, _| {});
        assert_eq!(scanned.songs.len(), 1);
        // The drive, and a file dropped on its own from it; not the file gone from a folder that is still there.
        assert_eq!(scanned.unread, [unplugged, loose_on_the_drive]);
    }

    #[test]
    fn a_saved_folder_that_does_not_read_stays_in_the_list_a_new_one_must_exist() {
        let dir = tempfile::tempdir().unwrap();
        let here = dir.path().to_string_lossy().into_owned();
        let unplugged = dir.path().join("Drive").to_string_lossy().into_owned();
        let typed_new = dir.path().join("Typed").to_string_lossy().into_owned();
        let all = vec![format!(" {here} "), unplugged.clone(), typed_new, "relative/Music".into()];
        // The drive was saved when it was there: it stays; a new one that is not there, and a relative one, do not.
        assert_eq!(keep_watched(all.clone(), std::slice::from_ref(&unplugged)), [here.clone(), unplugged]);
        assert_eq!(keep_watched(all, &[]), [here]);
    }

    #[test]
    fn a_picked_phone_folder_becomes_its_real_path_or_nothing() {
        let volumes: HashMap<String, String> = [("primary", "/storage/emulated/0"), ("1234-ABCD", "/storage/1234-ABCD"), ("FFFF-0000", "relative/card")].into_iter().map(|(id, path)| (id.into(), path.into())).collect();
        let path = |provider: &str, id: &str| tree_path(provider, id, &volumes);
        assert_eq!(path(PHONE_STORAGE, "primary:Music/Rock"), Some("/storage/emulated/0/Music/Rock".into()));
        assert_eq!(path(PHONE_STORAGE, "1234-ABCD:Music"), Some("/storage/1234-ABCD/Music".into()));
        assert_eq!(path(PHONE_STORAGE, "primary:Music/"), Some("/storage/emulated/0/Music".into()));
        // A volume's root (Android's picker refuses the phone's own, an SD card's may come).
        assert_eq!(path(PHONE_STORAGE, "1234-ABCD:"), Some("/storage/1234-ABCD".into()));
        // An SD card not listed (unplugged, or no folder below Android 11), or listed with a relative folder.
        assert_eq!(path(PHONE_STORAGE, "9999-0000:Music"), None);
        assert_eq!(path(PHONE_STORAGE, "FFFF-0000:Music"), None);
        // Out of its volume.
        assert_eq!(path(PHONE_STORAGE, "primary:Music/../../.."), None);
        assert_eq!(path(PHONE_STORAGE, "primary:./Music"), None);
        assert_eq!(path(PHONE_STORAGE, "primary:Music\\..\\.."), None);
        // Another provider, whatever its id says: Downloads, the media one, Drive.
        assert_eq!(path("com.android.providers.downloads.documents", "raw:/storage/emulated/0/Download"), None);
        assert_eq!(path("com.android.providers.downloads.documents", "msf:42"), None);
        assert_eq!(path("com.google.android.apps.docs.storage", "primary:Music"), None);
        // No volume, or an empty id.
        assert_eq!(path(PHONE_STORAGE, "Music"), None);
        assert_eq!(path(PHONE_STORAGE, ":Music"), None);
        assert_eq!(path(PHONE_STORAGE, ""), None);
    }

    #[test]
    fn a_root_that_reads_with_nothing_in_it_is_unread() {
        let dir = tempfile::tempdir().unwrap();
        let (empty, notes_only, music) = (dir.path().join("Empty"), dir.path().join("Notes"), dir.path().join("Music"));
        for folder in [&empty, &notes_only, &music] {
            std::fs::create_dir(folder).unwrap();
        }
        std::fs::write(notes_only.join("notes.txt"), b"x").unwrap();
        wav(&music.join("a.wav"));
        // A fixed mount point with nothing mounted reads and is empty: not known to be emptied on purpose.
        let scanned = scan_read(&[empty.clone(), notes_only, music], &|_, _| {});
        assert_eq!((scanned.songs.len(), scanned.unread), (1, vec![empty]));
    }

    #[test]
    fn an_empty_song_with_a_received_part_beside_it_is_not_scanned_yet() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().join("Music");
        std::fs::create_dir(&root).unwrap();
        wav(&root.join("real.wav"));
        // The name held while a received file's part is renamed over it: empty, with its part beside it.
        std::fs::write(root.join("coming.mp3"), b"").unwrap();
        std::fs::write(root.join("coming.mp3.ab12ab12fedcba98.legato-part"), b"half").unwrap();
        // An empty song with no part beside it is the user's own, and stays; so does a part's name on a full song.
        std::fs::write(root.join("empty.mp3"), b"").unwrap();
        std::fs::write(root.join("other.mp3.legato-part"), b"x").unwrap();
        let names: Vec<String> = scan(&[root]).into_iter().map(|song| Path::new(&song.track.ids[&Source::Local]).file_name().unwrap().to_string_lossy().into_owned()).collect();
        assert!(names.contains(&"real.wav".to_string()) && names.contains(&"empty.mp3".to_string()), "{names:?}");
        assert!(!names.contains(&"coming.mp3".to_string()), "{names:?}");
    }

    #[test]
    fn a_folder_under_a_root_that_cannot_be_listed_is_unread() {
        let dir = tempfile::tempdir().unwrap();
        let mut out = Vec::new();
        let mut unread = Vec::new();
        walk(&dir.path().join("Album").join("Live"), &mut out, &mut unread, &mut Vec::new(), &|_| false);
        assert_eq!((out.len(), unread.len()), (0, 1));
        walk(dir.path(), &mut out, &mut unread, &mut Vec::new(), &|_| false);
        assert_eq!(unread.len(), 1, "a folder that reads is not unread");
    }

    #[test]
    fn counting_a_folder_stops_at_its_cap_and_a_missing_one_is_empty() {
        let dir = tempfile::tempdir().unwrap();
        std::fs::create_dir(dir.path().join("Album")).unwrap();
        // Names alone are counted: nothing here is a real song.
        for file in ["one.mp3", "two.flac", "Album/three.m4a", "Album/four.ogg", "cover.jpg"] {
            std::fs::write(dir.path().join(file), b"x").unwrap();
        }
        let counted = |folder: &Path, most, time| {
            let found = count_songs(folder, most, time);
            (found.songs, found.more)
        };
        let long = Duration::from_secs(60);
        assert_eq!(counted(dir.path(), 100, long), (4, false));
        assert_eq!(counted(dir.path(), 2, long), (2, true));
        assert_eq!(counted(dir.path(), 100, Duration::ZERO), (0, true));
        assert_eq!(counted(&dir.path().join("Nowhere"), 100, long), (0, false));
    }

    #[test]
    fn a_drop_adds_folders_and_keeps_files_outside_them() {
        let dir = tempfile::tempdir().unwrap();
        let at = |p: &str| dir.path().join(p);
        for d in ["Watched", "Watched/Live", "New"] {
            std::fs::create_dir(at(d)).unwrap();
        }
        for f in ["Watched/In.wav", "New/Old.wav", "Alone.wav"] {
            wav(&at(f));
        }
        std::fs::write(at("cover.jpg"), b"x").unwrap();
        let s = |p: PathBuf| p.to_string_lossy().into_owned();
        let (mut folders, mut loose) = (vec![s(at("Watched"))], vec![s(at("New/Old.wav"))]);
        // A folder a watched one holds, a new folder, a file of a watched folder, a file alone (twice), a picture.
        let dropped = [at("Watched/Live"), at("New"), at("Watched/In.wav"), at("Alone.wav"), at("Alone.wav"), at("cover.jpg")];
        assert_eq!(take_drop(&dropped, &mut folders, &mut loose), 1);
        assert_eq!(folders, [s(at("Watched")), s(at("New"))]);
        // New/Old.wav is the new folder's now.
        assert_eq!(loose, [s(at("Alone.wav"))]);
        assert_eq!(take_drop(&dropped, &mut folders, &mut loose), 0);
        assert_eq!((folders.len(), loose.len()), (2, 1));
    }

    #[test]
    fn names_say_what_tags_dont() {
        let some = |a: &str, t: &str| (Some(a.to_string()), t.to_string());
        assert_eq!(from_name("01 - Daft Punk - Get Lucky"), some("Daft Punk", "Get Lucky"));
        assert_eq!(from_name("Daft Punk – Get Lucky (feat. Pharrell Williams)"), some("Daft Punk", "Get Lucky (feat. Pharrell Williams)"));
        assert_eq!(from_name("AC-DC - Back in Black"), some("AC-DC", "Back in Black"));
        // A title written all in brackets still splits.
        assert_eq!(from_name("Artist - (Title)"), some("Artist", "(Title)"));
        assert_eq!(from_name("Daft Punk - Get Lucky - Radio Edit"), some("Daft Punk", "Get Lucky - Radio Edit"));
        for (name, title) in [("03. Within", "Within"), ("1-01 Give Life Back to Music", "Give Life Back to Music"), ("01 Intro", "Intro"), ("12 - Contact", "Contact"), ("07_Touch", "Touch")] {
            assert_eq!(from_name(name), (None, title.to_string()), "{name}");
        }
        // Titles that open with a number, a version after a dash, a bare number: whole.
        for name in ["99 Luftballons", "2 Become 1", "1-800-273-8255", "2-4-6-8 Motorway", "100 Bad Days", "Get Lucky - Radio Edit", "Imagine - Remastered 2010", "Song - 2011 Remaster", "05", "Song - ( Best Part ) - ( Slowed )", "Song - [Sped Up]"] {
            assert_eq!(from_name(name), (None, name.to_string()), "{name}");
        }
    }

    #[test]
    fn a_name_fills_in_only_what_the_tags_miss() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("02 - Daft Punk - Get Lucky.wav");
        wav(&p);
        let t = read(&p);
        assert_eq!((t.title.as_str(), t.artist.as_str()), ("Get Lucky", "Daft Punk"));
        // Its title tag is the name's: the name's artist comes along. Another title: the name is something else.
        let mut tag = lofty::tag::Tag::new(lofty::tag::TagType::Id3v2);
        tag.set_title("Get Lucky".into());
        tag.save_to_path(&p, lofty::config::WriteOptions::default()).unwrap();
        assert_eq!(read(&p).artist, "Daft Punk");
        tag.set_title("Something Else".into());
        tag.save_to_path(&p, lofty::config::WriteOptions::default()).unwrap();
        assert_eq!((read(&p).title.as_str(), read(&p).artist.as_str()), ("Something Else", "Unknown artist"));
    }

    #[test]
    fn a_scan_tells_how_far_it_has_read() {
        let dir = tempfile::tempdir().unwrap();
        for i in 0..12 {
            wav(&dir.path().join(format!("p{i:02}.wav")));
        }
        let seen = std::sync::Mutex::new(Vec::new());
        let songs = scan_with(&[dir.path().to_path_buf()], &|done, total| seen.lock().unwrap().push((done, total)));
        let mut seen = seen.into_inner().unwrap();
        seen.sort_unstable();
        // One report per file read, `done` counting 1 to 12 once each, `total` always the files to read.
        assert_eq!(songs.len(), 12);
        assert_eq!(seen, (1..=12).map(|d| (d, 12)).collect::<Vec<_>>());
    }

    #[test]
    fn rescans_keep_order_and_follow_changes() {
        let dir = tempfile::tempdir().unwrap();
        for i in 0..20 {
            wav(&dir.path().join(format!("{i:02}.wav")));
        }
        let dirs = [dir.path().to_path_buf()];
        let mut files = Vec::new();
        walk(dir.path(), &mut files, &mut Vec::new(), &mut Vec::new(), &|_| false);
        let one_by_one: Vec<String> = files.iter().map(|(p, _)| read(p).title).collect();
        let titles = |s: &[LocalSong]| s.iter().map(|s| s.track.title.clone()).collect::<Vec<_>>();
        assert_eq!(titles(&scan(&dirs)), one_by_one);
        // Tagged since (size changes): read again; deleted: gone; the rest as before.
        let p = dir.path().join("05.wav");
        let mut tag = lofty::tag::Tag::new(lofty::tag::TagType::Id3v2);
        tag.set_title("Renamed".into());
        tag.save_to_path(&p, lofty::config::WriteOptions::default()).unwrap();
        std::fs::remove_file(dir.path().join("07.wav")).unwrap();
        let again = titles(&scan(&dirs));
        assert_eq!(again.len(), 19);
        assert!(again.contains(&"Renamed".to_string()) && !again.contains(&"05".to_string()) && !again.contains(&"07".to_string()));
        assert!(again.contains(&"19".to_string()));
    }

    /// A library whose folders are the `folders` setting, as the shell keeps them, and its local songs' titles.
    fn library_of(folders: &[&Path]) -> Mutex<Library> {
        let library = Library::in_memory().unwrap();
        library.set_setting_as("folders", &folders).unwrap();
        Mutex::new(library)
    }

    fn watched(library: &Library) -> Vec<PathBuf> {
        library.setting_as("folders").unwrap_or_default()
    }

    fn titles_in(library: &Mutex<Library>) -> Vec<String> {
        held(library).tracks().unwrap().into_iter().map(|song| song.track.title).collect()
    }

    /// Folders `names` under a new directory, a song named after each in it.
    fn music_folders(names: &[&str]) -> (tempfile::TempDir, Vec<PathBuf>) {
        let dir = tempfile::tempdir().unwrap();
        let folders: Vec<PathBuf> = names.iter().map(|name| dir.path().join(format!("{name} folder"))).collect();
        for (folder, name) in folders.iter().zip(names) {
            std::fs::create_dir(folder).unwrap();
            wav(&folder.join(format!("{name}.wav")));
        }
        (dir, folders)
    }

    #[test]
    fn a_folder_list_changed_while_a_scan_runs_wins() {
        let (_dir, folders) = music_folders(&["Alpha", "Beta", "Gamma"]);
        let library = library_of(&[&folders[0], &folders[1]]);
        // While the first list is read, Beta is taken off and Gamma added.
        let changed = |_, _| held(&library).set_setting_as("folders", &[&folders[0], &folders[2]]).unwrap();
        assert_eq!(mirror(&library, &watched, &changed).unwrap(), 2);
        assert_eq!(titles_in(&library), ["Alpha", "Gamma"]);
    }

    #[test]
    fn two_scans_never_run_over_each_other() {
        let (_dir, folders) = music_folders(&["Alpha"]);
        let library = library_of(&[&folders[0]]);
        let (asked, second_asked) = std::sync::mpsc::channel();
        std::thread::scope(|threads| {
            let second = |library: &Library| {
                let _ = asked.send(());
                watched(library)
            };
            let (library, second) = (&library, std::sync::Arc::new(Mutex::new(Some(second))));
            let second_asked = Mutex::new(second_asked);
            mirror(library, &watched, &|_, _| {
                if let Some(second) = held(&second).take() {
                    threads.spawn(move || mirror(library, &second, &|_, _| {}).unwrap());
                    assert!(held(&second_asked).recv_timeout(Duration::from_millis(300)).is_err(), "the second scan started inside the first");
                }
            })
            .unwrap();
        });
        assert_eq!(titles_in(&library), ["Alpha"]);
    }

    #[test]
    fn the_launch_scan_sees_what_changed_while_closed_and_does_nothing_otherwise() {
        let (_dir, folders) = music_folders(&["Alpha", "Beta"]);
        let library = library_of(&[&folders[0], &folders[1]]);
        let launch = || {
            // A new run remembers no tag.
            held(&KNOWN).clear();
            mirror_changed(&library, &watched, &|_, _| {}).unwrap()
        };
        assert_eq!(launch(), Some(2), "never scanned");
        assert_eq!(launch(), None);
        wav(&folders[0].join("New.wav"));
        assert_eq!(launch(), Some(3));
        assert_eq!(launch(), None);
        std::fs::remove_file(folders[0].join("Alpha.wav")).unwrap();
        assert_eq!(launch(), Some(2));
        assert_eq!(titles_in(&library), ["Beta", "New"]);
        // A folder taken off the list, then back: its songs are read again.
        held(&library).set_setting_as("folders", &[&folders[0]]).unwrap();
        assert_eq!(launch(), Some(1));
        held(&library).set_setting_as("folders", &folders).unwrap();
        assert_eq!(launch(), Some(2));
    }

    #[test]
    fn a_drive_not_there_yet_at_launch_keeps_its_songs() {
        let (dir, folders) = music_folders(&["Alpha", "Drive"]);
        let library = library_of(&[&folders[0], &folders[1]]);
        let launch = || mirror_changed(&library, &watched, &|_, _| {}).unwrap();
        assert_eq!(launch(), Some(2));
        let away = dir.path().join("unplugged");
        std::fs::rename(&folders[1], &away).unwrap();
        // Nothing else changed: nothing to do. Something else did: the drive's songs stay through the write too.
        assert_eq!(launch(), None);
        assert_eq!(titles_in(&library), ["Alpha", "Drive"]);
        wav(&folders[0].join("New.wav"));
        assert_eq!(launch(), Some(2));
        assert_eq!(titles_in(&library), ["Alpha", "Drive", "New"]);
        // An empty mount point in its place, as a fixed one is before its drive.
        std::fs::create_dir(&folders[1]).unwrap();
        assert_eq!(launch(), None);
        assert_eq!(titles_in(&library).len(), 3);
        std::fs::remove_dir(&folders[1]).unwrap();
        // Back, with a song gone from it meanwhile.
        std::fs::remove_file(away.join("Drive.wav")).unwrap();
        wav(&away.join("Other.wav"));
        std::fs::rename(&away, &folders[1]).unwrap();
        assert_eq!(launch(), Some(3));
        assert_eq!(titles_in(&library), ["Alpha", "New", "Other"]);
    }

    #[test]
    fn a_drive_mounted_inside_a_watched_folder_keeps_its_songs_until_a_rescan_is_asked() {
        let (_dir, folders) = music_folders(&["Alpha"]);
        let (usb, beside) = (folders[0].join("usb"), folders[0].join("Album"));
        for (folder, song) in [(usb.join("Album"), "Drive.wav"), (beside.clone(), "Beside.wav")] {
            std::fs::create_dir_all(&folder).unwrap();
            wav(&folder.join(song));
        }
        let library = library_of(&[&folders[0]]);
        let launch = || mirror_changed(&library, &watched, &|_, _| {}).unwrap();
        assert_eq!(launch(), Some(3));
        let song = held(&library).tracks().unwrap().into_iter().find(|song| song.track.title == "Drive").unwrap().id;
        held(&library).record_play(&crate::history::Play { track_id: song, started_at: 1, listened_ms: 200_000, completed: true, ..Default::default() }).unwrap();
        held(&library).set_rating(song, 8).unwrap();
        // The drive is not there: its mount point is, with nothing in it. An album really deleted goes.
        std::fs::remove_dir_all(usb.join("Album")).unwrap();
        std::fs::remove_dir_all(&beside).unwrap();
        assert!(launch().is_some());
        assert_eq!(titles_in(&library), ["Alpha", "Drive"]);
        assert_eq!(launch(), None);
        // A change seen while Legato runs says nothing of the drive either.
        wav(&folders[0].join("New.wav"));
        mirror(&library, &watched, &|_, _| {}).unwrap();
        assert_eq!(titles_in(&library), ["Alpha", "Drive", "New"]);
        assert_eq!(held(&library).play_stats().unwrap().get(&song).map(|stats| (stats.0, stats.2)), Some((1, 8)));
        mirror_asked(&library, &watched, &|_, _| {}).unwrap();
        assert_eq!(titles_in(&library), ["Alpha", "New"]);
    }

    #[test]
    fn a_song_moved_out_of_a_folder_left_empty_has_its_new_file_only() {
        let (_dir, folders) = music_folders(&["Alpha"]);
        let (old, new) = (folders[0].join("Old"), folders[0].join("New"));
        std::fs::create_dir(&old).unwrap();
        std::fs::create_dir(&new).unwrap();
        wav(&old.join("Adele - Hello.wav"));
        let library = library_of(&[&folders[0]]);
        mirror(&library, &watched, &|_, _| {}).unwrap();
        std::fs::rename(old.join("Adele - Hello.wav"), new.join("Adele - Hello.wav")).unwrap();
        assert!(mirror_changed(&library, &watched, &|_, _| {}).unwrap().is_some());
        let files: Vec<String> = held(&library).local_files().unwrap().into_iter().map(|(_, file, _)| file).filter(|file| file.contains("Adele")).collect();
        assert_eq!(files, [new.join("Adele - Hello.wav").to_string_lossy()]);
    }

    #[test]
    fn a_launch_with_no_folder_to_read_empties_nothing() {
        let (_dir, folders) = music_folders(&["Alpha"]);
        let library = library_of(&[&folders[0]]);
        let launch = || mirror_changed(&library, &watched, &|_, _| {}).unwrap();
        assert_eq!(launch(), Some(1));
        // A list that does not read, not one the user emptied: that one is scanned as it is saved.
        held(&library).set_setting("folders", &serde_json::json!("unreadable")).unwrap();
        assert_eq!(launch(), None);
        assert_eq!(titles_in(&library), ["Alpha"]);
        held(&library).set_setting_as("folders", &[""; 0]).unwrap();
        assert_eq!(mirror(&library, &watched, &|_, _| {}).unwrap(), 0);
        assert!(titles_in(&library).is_empty());
    }

    /// A folder with one song tagged Jazz, in a library that has it.
    #[cfg(windows)]
    fn jazz_library() -> (tempfile::TempDir, PathBuf, Mutex<Library>) {
        let (dir, folders) = music_folders(&["Alpha"]);
        let song = folders[0].join("Alpha.wav");
        let mut tag = lofty::tag::Tag::new(lofty::tag::TagType::Id3v2);
        tag.set_genre("Jazz".into());
        tag.save_to_path(&song, lofty::config::WriteOptions::default()).unwrap();
        let library = library_of(&[&folders[0]]);
        assert_eq!(next_launch(&library), Some(1));
        assert_eq!(genres_in(&library), [Some("Jazz".to_string())]);
        (dir, song, library)
    }

    #[cfg(windows)]
    fn next_launch(library: &Mutex<Library>) -> Option<usize> {
        // A new run remembers no tag.
        held(&KNOWN).clear();
        mirror_changed(library, &watched, &|_, _| {}).unwrap()
    }

    #[cfg(windows)]
    fn genres_in(library: &Mutex<Library>) -> Vec<Option<String>> {
        held(library).tracks().unwrap().into_iter().map(|song| song.genre).collect()
    }

    #[cfg(windows)]
    #[test]
    fn a_file_that_refuses_to_be_read_keeps_what_its_song_has_and_is_asked_again() {
        use std::os::windows::fs::OpenOptionsExt;
        let (_dir, song, library) = jazz_library();
        let late = song.with_file_name("Late.wav");
        std::fs::copy(&song, &late).unwrap();
        // Both held by another program: listed, never opened.
        let lock = |path: &Path| std::fs::OpenOptions::new().read(true).share_mode(0).open(path).unwrap();
        let locks = (lock(&song), lock(&late));
        next_launch(&library);
        assert_eq!(titles_in(&library), ["Alpha", "Late"]);
        assert_eq!(genres_in(&library), [Some("Jazz".to_string()), None]);
        assert_eq!(next_launch(&library), None, "still held: nothing to read");
        drop(locks);
        assert!(next_launch(&library).is_some());
        assert_eq!(genres_in(&library), [Some("Jazz".to_string()), Some("Jazz".to_string())]);
        assert_eq!(next_launch(&library), None);
    }

    #[cfg(windows)]
    #[test]
    fn a_known_song_whose_file_is_only_online_is_not_opened() {
        let (_dir, song, library) = jazz_library();
        // Another genre in the file, so that a read would show; then the mark of a file that is not on the disk.
        write_tags(&song, &TagEdit { genre: Some("Read".into()), ..TagEdit::default() }).unwrap();
        assert!(std::process::Command::new("attrib").arg("+O").arg(&song).status().unwrap().success());
        wav(&song.with_file_name("New.wav"));
        assert!(next_launch(&library).is_some());
        assert_eq!(titles_in(&library), ["Alpha", "New"]);
        assert_eq!(genres_in(&library)[0].as_deref(), Some("Jazz"));
    }

    #[test]
    fn a_file_dropped_alone_from_an_empty_mount_point_stays() {
        let (_dir, folders) = music_folders(&["Drive"]);
        let alone = folders[0].join("Drive.wav");
        let library = library_of(&[&alone]);
        assert_eq!(mirror(&library, &watched, &|_, _| {}).unwrap(), 1);
        // The mount point is there, its drive is not.
        std::fs::remove_file(&alone).unwrap();
        mirror(&library, &watched, &|_, _| {}).unwrap();
        assert_eq!(titles_in(&library), ["Drive"]);
    }

    #[test]
    fn reads_embedded_cover() {
        use lofty::picture::{MimeType, Picture};
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.wav");
        wav(&p);
        assert_eq!(picture(&p), None);
        let mut tag = lofty::tag::Tag::new(lofty::tag::TagType::Id3v2);
        tag.push_picture(Picture::unchecked(b"back".to_vec()).pic_type(PictureType::CoverBack).mime_type(MimeType::Jpeg).build());
        tag.push_picture(Picture::unchecked(b"front".to_vec()).pic_type(PictureType::CoverFront).mime_type(MimeType::Png).build());
        tag.save_to_path(&p, lofty::config::WriteOptions::default()).unwrap();
        assert_eq!(picture(&p), Some((b"front".to_vec(), "image/png".into())));
    }

    #[test]
    fn reads_the_songs_own_lyrics() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.wav");
        wav(&p);
        assert_eq!(lyrics(&p), None);
        // In its tag (ID3's USLT for a WAV).
        let mut tag = lofty::tag::Tag::new(lofty::tag::TagType::Id3v2);
        tag.insert_text(ItemKey::UnsyncLyrics, "[00:01.00]From the tag".into());
        tag.save_to_path(&p, lofty::config::WriteOptions::default()).unwrap();
        assert_eq!(lyrics(&p).as_deref(), Some("[00:01.00]From the tag"));
        // An LRC beside it wins, its BOM dropped; an empty or oversized one doesn't count.
        let lrc = dir.path().join("a.lrc");
        std::fs::write(&lrc, "\u{feff}[00:02.00]Beside").unwrap();
        assert_eq!(lyrics(&p).as_deref(), Some("[00:02.00]Beside"));
        // Written by an old player, not in UTF-8.
        std::fs::write(&lrc, b"[00:02.00]D\xe9j\xe0").unwrap();
        assert_eq!(lyrics(&p).as_deref(), Some("[00:02.00]Déjà"));
        // In a code page nobody can tell: the tag's words rather than wrong letters.
        std::fs::write(&lrc, b"[00:02.00]\xc3\xf0\xf3\xef\xef\xe0").unwrap();
        assert_eq!(lyrics(&p).as_deref(), Some("[00:01.00]From the tag"));
        for skipped in [" \n".to_string(), "x".repeat(LYRICS_MAX + 1)] {
            std::fs::write(&lrc, skipped).unwrap();
            assert_eq!(lyrics(&p).as_deref(), Some("[00:01.00]From the tag"));
        }
    }

    #[test]
    fn a_scan_hands_a_files_own_lyrics_to_the_search_and_reads_a_changed_file_again() {
        let dir = tempfile::tempdir().unwrap();
        let (beside, tagged) = (dir.path().join("Artist - Beside.wav"), dir.path().join("Artist - Tagged.wav"));
        wav(&beside);
        wav(&tagged);
        std::fs::write(beside.with_extension("lrc"), "[00:01.00]ÉTÉ indien").unwrap();
        let words = |words: &str| {
            let mut tag = lofty::tag::Tag::new(lofty::tag::TagType::Id3v2);
            tag.insert_text(ItemKey::UnsyncLyrics, words.into());
            tag.save_to_path(&tagged, lofty::config::WriteOptions::default()).unwrap();
        };
        words("Under the bridge");
        let lib = crate::library::Library::in_memory().unwrap();
        let scanned = || {
            let songs = scan(&[dir.path().to_path_buf()]);
            lib.replace_local(&songs).unwrap();
            lib.save_scanned_lyrics(&songs, 1).unwrap();
        };
        let found = |phrase: &str| lib.lyrics_search(&crate::lyrics::fold(phrase), 10).unwrap().into_iter().map(|hit| hit.line).collect::<Vec<_>>();
        scanned();
        // Both sides folded: accents and case don't matter, the line shows as written.
        assert_eq!(found("ete INDIEN"), ["ÉTÉ indien"]);
        assert_eq!(found("under the bridge"), ["Under the bridge"]);
        words("Over the rainbow, much longer than before");
        scanned();
        assert_eq!(found("over the rainbow"), ["Over the rainbow, much longer than before"]);
        // Its words gone from the file: no longer found. The other file, not read again, keeps its own.
        words("   ");
        scanned();
        assert!(found("over the rainbow").is_empty());
        assert_eq!(found("ete indien"), ["ÉTÉ indien"]);
    }

    #[test]
    fn reads_replaygain_tags_whatever_their_case() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.wav");
        wav(&p);
        assert_eq!(replay_gain(&p), None);
        let mut tag = lofty::tag::Tag::new(lofty::tag::TagType::Id3v2);
        tag.insert_text(ItemKey::ReplayGainTrackGain, "-6.54 dB".into());
        tag.insert_text(ItemKey::ReplayGainTrackPeak, "0.988251".into());
        tag.save_to_path(&p, lofty::config::WriteOptions::default()).unwrap();
        assert_eq!(replay_gain(&p), Some(ReplayGain { track_db: -6.54, track_peak: Some(0.988_251), album: None }));
        // foobar2000 writes ID3's names in lower case; an album gain without its peak; nonsense left out.
        let mut id3 = lofty::id3::v2::Id3v2Tag::new();
        for (name, value) in [("replaygain_track_gain", "+2.10 dB"), ("replaygain_track_peak", "lots"), ("replaygain_album_gain", "-1.5 dB")] {
            id3.insert(lofty::id3::v2::Frame::UserText(lofty::id3::v2::ExtendedTextFrame::new(lofty::TextEncoding::UTF8, name, value)));
        }
        id3.save_to_path(&p, lofty::config::WriteOptions::default()).unwrap();
        assert_eq!(replay_gain(&p), Some(ReplayGain { track_db: 2.1, track_peak: None, album: Some((-1.5, None)) }));
    }

    #[test]
    fn saves_lyrics_where_the_song_keeps_them() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.wav");
        wav(&p);
        write_tags(&p, &TagEdit { title: Some("Kept".into()), artist: Some("Someone".into()), ..Default::default() }).unwrap();
        let before = read(&p).duration_ms;
        write_lyrics(&p, "[00:01.00]Saved").unwrap();
        write_lyrics(&p, "[00:01.00]Saved again").unwrap();
        let t = read(&p);
        assert_eq!((lyrics(&p).as_deref(), t.title.as_str(), t.duration_ms), (Some("[00:01.00]Saved again"), "Kept", before));
        // An LRC beside it: written there, the tag as it was.
        let lrc = dir.path().join("a.lrc");
        std::fs::write(&lrc, "old").unwrap();
        write_lyrics(&p, "[00:02.00]Beside").unwrap();
        assert_eq!(std::fs::read_to_string(&lrc).unwrap(), "[00:02.00]Beside");
        std::fs::remove_file(&lrc).unwrap();
        assert_eq!(lyrics(&p).as_deref(), Some("[00:01.00]Saved again"));
        // No copy left behind.
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    /// A FLAC with its STREAMINFO only (8 kHz mono, 16 bits, no frames): its tags are Vorbis comments.
    fn flac(path: &Path) {
        let mut b = b"fLaC".to_vec();
        b.extend([0x80, 0, 0, 34]);
        b.extend(4096u16.to_be_bytes());
        b.extend(4096u16.to_be_bytes());
        b.extend([0u8; 6]);
        b.extend(((8000u64 << 44) | (15 << 36)).to_be_bytes());
        b.extend([0u8; 16]);
        std::fs::write(path, b).unwrap();
    }

    #[test]
    fn a_flac_takes_its_tempo_and_gives_it_back() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.flac");
        flac(&p);
        // Vorbis comments have no integer-tempo field: written as BPM, read back, then taken off for good.
        write_tags(&p, &TagEdit { bpm: Some(128), key: Some("8A".into()), ..Default::default() }).unwrap();
        assert_eq!((file_tags(&p).bpm, file_tags(&p).key.as_deref()), (Some(128), Some("8A")));
        write_tags(&p, &TagEdit { bpm: Some(0), ..Default::default() }).unwrap();
        assert_eq!(file_tags(&p).bpm, None);
    }

    #[cfg(windows)]
    #[test]
    fn an_edited_song_keeps_the_day_it_was_created() {
        use std::os::windows::fs::FileTimesExt;
        let folder = tempfile::tempdir().unwrap();
        let song = folder.path().join("a.flac");
        flac(&song);
        let long_ago = SystemTime::UNIX_EPOCH + Duration::from_secs(1_000_000_000);
        std::fs::OpenOptions::new().write(true).open(&song).unwrap().set_times(std::fs::FileTimes::new().set_created(long_ago).set_modified(long_ago)).unwrap();
        // Windows gives a name just freed its old date back for 15 seconds: the edit writes under a new one.
        swapped(&song, |copy| {
            std::fs::copy(&song, copy)?;
            keep_created(&song, &std::fs::OpenOptions::new().write(true).open(copy)?);
            assert_eq!(std::fs::metadata(copy)?.created()?, long_ago);
            Ok(())
        })
        .unwrap();
        write_tags(&song, &TagEdit { title: Some("New".into()), ..Default::default() }).unwrap();
        let meta = std::fs::metadata(&song).unwrap();
        assert_eq!(meta.created().unwrap(), long_ago);
        assert!(meta.modified().unwrap() > long_ago, "a rescan reads it again");
    }

    /// Two programs on the same song: each has its own copy.
    #[test]
    fn two_edits_of_a_song_never_share_a_copy() {
        let folder = tempfile::tempdir().unwrap();
        let song = folder.path().join("a.flac");
        flac(&song);
        swapped(&song, |mine| {
            std::fs::write(mine, b"mine")?;
            swapped(&song, |theirs| Ok(std::fs::write(theirs, b"theirs")?))?;
            assert_eq!(std::fs::read(mine)?, b"mine");
            Ok(())
        })
        .unwrap();
        assert_eq!(std::fs::read(&song).unwrap(), b"mine");
    }

    #[test]
    fn a_copy_left_by_an_edit_cut_short_goes_after_a_day_its_song_never() {
        let folder = tempfile::tempdir().unwrap();
        let (song, copy) = (folder.path().join("a.flac"), folder.path().join("a.flac.0f3c.legato-tmp"));
        let tomorrow = SystemTime::now() + Duration::from_secs(25 * 3600);
        std::fs::write(&copy, b"half").unwrap();
        clear_left_copy(&copy, tomorrow);
        assert!(copy.exists(), "no song beside it: maybe all that is left");
        std::fs::write(&song, b"whole").unwrap();
        clear_left_copy(&copy, SystemTime::now());
        assert!(copy.exists(), "maybe an edit under way");
        clear_left_copy(&song, tomorrow);
        clear_left_copy(&copy, tomorrow);
        assert!(song.exists() && !copy.exists());
    }

    #[test]
    fn rewrites_tags_and_cover_keeping_the_sound() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.wav");
        wav(&p);
        let sound = |p: &Path| read(p).duration_ms;
        let before = sound(&p);
        let png = vec![0x89, b'P', b'N', b'G', 1, 2, 3];
        write_tags(&p, &TagEdit { title: Some(" New title ".into()), artist: Some("Someone".into()), album: Some("Record".into()), cover: Some(png.clone()), ..Default::default() }).unwrap();
        let t = read(&p);
        assert_eq!((t.title.as_str(), t.artist.as_str(), t.album.as_deref(), t.duration_ms), ("New title", "Someone", Some("Record"), before));
        assert_eq!(picture(&p), Some((png, "image/png".into())));
        // Album emptied, cover taken off; no copy left behind.
        write_tags(&p, &TagEdit { album: Some(String::new()), remove_cover: true, ..Default::default() }).unwrap();
        assert_eq!((read(&p).album, picture(&p)), (None, None));
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
        // Not a picture: refused, file as it was.
        let kept = std::fs::read(&p).unwrap();
        assert!(write_tags(&p, &TagEdit { title: Some("x".into()), cover: Some(b"MZ".to_vec()), ..Default::default() }).is_err());
        assert_eq!(std::fs::read(&p).unwrap(), kept);
        assert_eq!(std::fs::read_dir(dir.path()).unwrap().count(), 1);
    }

    #[test]
    fn writes_numbers_year_and_genre_only_what_is_asked() {
        let dir = tempfile::tempdir().unwrap();
        let p = dir.path().join("a.wav");
        wav(&p);
        assert_eq!(file_tags(&p), FileTags::default());
        let all = TagEdit {
            title: Some("One".into()),
            artist: Some("Band".into()),
            album: Some("Record".into()),
            album_artist: Some("Various".into()),
            genre: Some("Rock".into()),
            year: Some(1999),
            track: Some(3),
            track_total: Some(12),
            disc: Some(2),
            bpm: Some(128),
            key: Some("8A".into()),
            ..Default::default()
        };
        write_tags(&p, &all).unwrap();
        let s = |v: &str| Some(v.to_string());
        let want = FileTags { title: s("One"), artist: s("Band"), album: s("Record"), album_artist: s("Various"), genre: s("Rock"), year: Some(1999), track: Some(3), track_total: Some(12), disc: Some(2), bpm: Some(128), key: s("8A") };
        assert_eq!(file_tags(&p), want);
        // Several songs: what isn't asked stays; empty text and 0 take a field off.
        write_tags(&p, &TagEdit { genre: Some(" ".into()), year: Some(0), track: Some(4), bpm: Some(0), key: Some(String::new()), ..Default::default() }).unwrap();
        assert_eq!(file_tags(&p), FileTags { genre: None, year: None, track: Some(4), bpm: None, key: None, ..want });
        assert_eq!((year_of("2019-05-02"), year_of(" 1987"), year_of("87"), year_of("0000"), year_of("May 2019")), (Some(2019), Some(1987), None, None, None));
    }
}


