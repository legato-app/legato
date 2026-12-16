//! Remix files (`.lmix`, music_dsp::lmix): read from a dropped or picked file, written to one the user chose. The
//! parser lives in the crate; here only the file's path and size are checked before it is read. The local-file form
//! (version 2, docs/lmix.md): its audio is copied to the cache to play, and only a library's own local file is carried.

use crate::{AppState, CmdResult, err};
use music_core::model::Source;
use music_dsp::lmix::{self, Lmix};
use sha2::Digest;
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, State};

/// An absolute path to a `.lmix` file: the OS's drop or dialog, not trusted further.
fn lmix_path(path: &str) -> Result<PathBuf, String> {
    crate::picked::expected_file(path, &["lmix"])
}

/// A remix file: its video and settings, checked (size first, never read whole when too big). One that carries audio
/// gives the path of its copy in the cache (`audio`), to play like a file of this PC.
#[tauri::command]
pub async fn lmix_read(app: AppHandle, path: String) -> CmdResult<Lmix> {
    let p = lmix_path(&path)?;
    let cache = app.path().app_cache_dir().map_err(err)?.join("remix");
    tauri::async_runtime::spawn_blocking(move || {
        if std::fs::metadata(&p).map_err(err)?.len() > lmix::MAX_FILE {
            return Err("This remix file is too big".to_string());
        }
        let bytes = std::fs::read(&p).map_err(err)?;
        let (mix, audio) = lmix::read(&bytes)?;
        let Some((kind, audio)) = audio else { return Ok(mix) };
        let copy = keep_audio(&cache, kind, audio, std::time::SystemTime::now()).map_err(err)?;
        Ok(Lmix { audio: Some(copy.to_string_lossy().into_owned()), ..mix })
    })
    .await
    .map_err(err)?
}

/// Copies kept a week: long enough to play the mix again from the queue, short enough not to pile up.
const KEEP: std::time::Duration = std::time::Duration::from_secs(7 * 24 * 3600);

/// A remix's audio in the cache under the hash of its bytes (the same mix opened twice is one copy), older ones swept.
fn keep_audio(dir: &Path, kind: lmix::AudioKind, audio: &[u8], now: std::time::SystemTime) -> std::io::Result<PathBuf> {
    std::fs::create_dir_all(dir)?;
    sweep(dir, now);
    let hash = sha2::Sha256::digest(audio);
    let name: String = hash.iter().take(16).map(|b| format!("{b:02x}")).collect();
    let path = dir.join(format!("{name}.{}", kind.ext()));
    if std::fs::metadata(&path).map(|m| m.len()).ok() != Some(audio.len() as u64) {
        std::fs::write(&path, audio)?;
    }
    Ok(path)
}

/// Copies untouched for `KEEP` leave the folder; this folder holds nothing else.
fn sweep(dir: &Path, now: std::time::SystemTime) {
    let Ok(entries) = std::fs::read_dir(dir) else { return };
    for e in entries.flatten() {
        let old = e.metadata().and_then(|m| m.modified()).ok().and_then(|at| now.duration_since(at).ok()).is_some_and(|age| age > KEEP);
        if old {
            let _ = std::fs::remove_file(e.path());
        }
    }
}

/// A remix as a file the user chose. With `audio`: that file's own bytes go in it, and it must be one of the library's
/// local songs (the page can't have any other file of the PC read and sent).
#[tauri::command]
pub async fn lmix_write(state: State<'_, AppState>, path: String, mix: Lmix) -> CmdResult<()> {
    let p = lmix_path(&path)?;
    let Some(song) = mix.audio.clone() else {
        let text = lmix::pack(&mix)?;
        return tauri::async_runtime::spawn_blocking(move || std::fs::write(p, text).map_err(err)).await.map_err(err)?;
    };
    let known = state.lib().tracks().map_err(err)?.iter().any(|t| t.track.ids.get(&Source::Local) == Some(&song));
    if !known {
        return Err("Only a song of your library's own files can be shared with its audio".into());
    }
    tauri::async_runtime::spawn_blocking(move || {
        if std::fs::metadata(&song).map_err(err)?.len() > lmix::MAX_AUDIO {
            return Err("This song is too big to share as a remix file".to_string());
        }
        let file = lmix::pack_with_audio(&mix, &std::fs::read(&song).map_err(err)?)?;
        std::fs::write(p, file).map_err(err)
    })
    .await
    .map_err(err)?
}

/// A remix as a link to copy.
#[tauri::command]
pub async fn lmix_link(mix: Lmix) -> CmdResult<String> {
    lmix::to_link(&mix)
}

/// A remix from a pasted or opened link: checked like a file.
#[tauri::command]
pub async fn lmix_from_link(link: String) -> CmdResult<Lmix> {
    lmix::from_link(&link)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_an_absolute_lmix_path() {
        // An absolute path is the system's own kind: a drive letter on Windows, a root elsewhere.
        let dir = if cfg!(windows) { r"C:\Mixes" } else { "/mixes" };
        let at = |name: &str| std::path::Path::new(dir).join(name).to_string_lossy().into_owned();
        assert!(lmix_path(&at("a.lmix")).is_ok() && lmix_path(&at("A.LMIX")).is_ok());
        assert!(lmix_path("a.lmix").is_err() && lmix_path(&at("a.exe")).is_err() && lmix_path(&at("a.lmix.exe")).is_err());
    }

    #[test]
    fn a_carried_song_is_kept_once_and_swept_after_a_week() {
        let dir = tempfile::tempdir().unwrap();
        let song = [b"fLaC".as_slice(), &[7u8; 100]].concat();
        let now = std::time::SystemTime::now();
        let first = keep_audio(dir.path(), lmix::AudioKind::Flac, &song, now).unwrap();
        assert_eq!(keep_audio(dir.path(), lmix::AudioKind::Flac, &song, now).unwrap(), first, "the same mix twice is one copy");
        assert!(first.extension().is_some_and(|e| e == "flac") && std::fs::read(&first).unwrap() == song);
        let later = now + KEEP + std::time::Duration::from_secs(60);
        let other = keep_audio(dir.path(), lmix::AudioKind::Flac, &[b"fLaC".as_slice(), &[8u8; 100]].concat(), later).unwrap();
        assert!(!first.exists() && other.exists());
    }
}
