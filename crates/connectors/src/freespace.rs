//! The free space of the disk a folder is on, for the file sync's question to the user (`filesdisk::DiskAsk`): the bytes
//! this user may still write there, which is what a received file needs, not what an administrator could. Windows asks
//! `GetDiskFreeSpaceExW`, every other system (Linux, macOS, Android) `statvfs`. Each is one small `unsafe` call with its
//! reason written beside it.

use std::io;
use std::path::Path;

/// The bytes free for this user where `path` is, or where its nearest folder that exists is (a receiving folder that is
/// not made yet is on the disk of its parent).
pub fn free_bytes(path: &Path) -> io::Result<u64> {
    Ok(space(path)?.0)
}

/// What is free for this user, and the whole size, of the disk `path` (or its nearest existing parent) is on.
pub fn space(path: &Path) -> io::Result<(u64, u64)> {
    let existing = path.ancestors().find(|ancestor| ancestor.exists()).ok_or_else(|| io::Error::new(io::ErrorKind::NotFound, "No folder of this path exists"))?;
    // Windows wants a folder; a file is on the disk of the folder it is in.
    let folder = if existing.is_dir() { existing } else { existing.parent().unwrap_or(existing) };
    measure(folder)
}

#[cfg(unix)]
fn measure(path: &Path) -> io::Result<(u64, u64)> {
    use std::os::unix::ffi::OsStrExt;
    let path = std::ffi::CString::new(path.as_os_str().as_bytes()).map_err(|_| io::Error::new(io::ErrorKind::InvalidInput, "A path with a NUL"))?;
    let mut stat = std::mem::MaybeUninit::<libc::statvfs>::zeroed();
    // SAFETY: `path` is a NUL-terminated string that outlives the call, and `stat` is a writable `statvfs` the call fills
    // in; its result is read only when the call says it succeeded.
    let status = unsafe { libc::statvfs(path.as_ptr(), stat.as_mut_ptr()) };
    if status != 0 {
        return Err(io::Error::last_os_error());
    }
    // SAFETY: the call succeeded, so it filled the whole struct in.
    let stat = unsafe { stat.assume_init() };
    // The fields are u32 on 32-bit targets (Android's armv7, i686) and u64 on 64-bit ones: `as u64` is right on both, where
    // `u64::from` is a needless conversion on the 64-bit ones (clippy).
    #[allow(clippy::unnecessary_cast, clippy::useless_conversion)]
    let (block, available, blocks) = ((stat.f_frsize as u64).max(1), stat.f_bavail as u64, stat.f_blocks as u64);
    Ok((available.saturating_mul(block), blocks.saturating_mul(block)))
}

#[cfg(windows)]
fn measure(path: &Path) -> io::Result<(u64, u64)> {
    use std::os::windows::ffi::OsStrExt;
    use windows_sys::Win32::Storage::FileSystem::GetDiskFreeSpaceExW;
    let wide: Vec<u16> = path.as_os_str().encode_wide().chain(std::iter::once(0)).collect();
    let (mut available, mut total, mut free) = (0u64, 0u64, 0u64);
    // SAFETY: `wide` is a NUL-terminated UTF-16 string that outlives the call, and the three outputs are writable u64s.
    let ok = unsafe { GetDiskFreeSpaceExW(wide.as_ptr(), &mut available, &mut total, &mut free) };
    if ok == 0 {
        return Err(io::Error::last_os_error());
    }
    Ok((available, total))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_disk_has_some_free_space_and_no_more_than_its_size() {
        let dir = tempfile::tempdir().unwrap();
        let (free, total) = space(dir.path()).unwrap();
        assert!(free > 0, "a disk the tests can write to has room");
        assert!(total >= free && total > 0, "{free} free of {total}");
        assert!(free_bytes(dir.path()).unwrap().abs_diff(free) < (1 << 30), "the same disk, measured twice");
    }

    #[test]
    fn a_folder_that_is_not_made_yet_is_measured_on_its_parent() {
        let dir = tempfile::tempdir().unwrap();
        let later = dir.path().join("Music").join("Legato");
        assert!(free_bytes(&later).unwrap() > 0);
        // A real file's place too (a folder is not required).
        std::fs::write(dir.path().join("a.mp3"), b"x").unwrap();
        assert!(free_bytes(&dir.path().join("a.mp3")).unwrap() > 0);
    }
}
