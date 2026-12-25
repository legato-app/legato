//! Work nobody waits for: when it may run, and how it stays out of the way.

/// Not on battery. Unknown (a desktop that doesn't say) counts as mains.
#[cfg(windows)]
pub fn on_mains() -> bool {
    use windows::Win32::System::Power::{GetSystemPowerStatus, SYSTEM_POWER_STATUS};
    let mut status = SYSTEM_POWER_STATUS::default();
    unsafe { GetSystemPowerStatus(&mut status) }.is_err() || status.ACLineStatus != 0
}

#[cfg(target_os = "linux")]
pub fn on_mains() -> bool {
    let Ok(supplies) = std::fs::read_dir("/sys/class/power_supply") else { return true };
    let online: Vec<bool> = supplies.filter_map(Result::ok).filter_map(|s| std::fs::read_to_string(s.path().join("online")).ok()).map(|on| on.trim() != "0").collect();
    online.is_empty() || online.contains(&true)
}

#[cfg(not(any(windows, target_os = "linux")))]
pub fn on_mains() -> bool {
    true
}

/// While it lives, this thread works in Windows' background mode: lowest priority for the processor and the disk.
/// Elsewhere: nothing.
pub struct Quiet;

impl Quiet {
    pub fn start() -> Self {
        #[cfg(windows)]
        mode(windows::Win32::System::Threading::THREAD_MODE_BACKGROUND_BEGIN);
        Self
    }
}

impl Drop for Quiet {
    fn drop(&mut self) {
        // The thread goes back to a pool: its next work is not in the background.
        #[cfg(windows)]
        mode(windows::Win32::System::Threading::THREAD_MODE_BACKGROUND_END);
    }
}

#[cfg(windows)]
fn mode(mode: windows::Win32::System::Threading::THREAD_PRIORITY) {
    use windows::Win32::System::Threading::{GetCurrentThread, SetThreadPriority};
    let _ = unsafe { SetThreadPriority(GetCurrentThread(), mode) };
}
