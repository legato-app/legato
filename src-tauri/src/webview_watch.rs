//! The main window's web processes: one that dies is logged (a page that stops drawing left no line before, Nov
//! 2026 report: the window went blank, nothing in the log), a page whose renderer died is loaded again instead of
//! staying empty under the user (`Reloads`: not for ever), and WebView2's dead browser process restarts the app once (Nov
//! 2026: the window stayed frozen on its last frame, every webview gone with it, until the user killed the app).
//! Linux (Dec 2026): WebKitGTK's web process, the same. macOS: Tauri loads the page again by itself. Android:
//! `MainActivity.pageGone`.

use std::time::{Duration, Instant};

/// A page that dies as it loads would blink for ever: this many reloads in `RELOADS_WITHIN`, no more.
const RELOADS_MOST: usize = 3;
const RELOADS_WITHIN: Duration = Duration::from_secs(60);

/// When the page was loaded again after its process died.
#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
#[derive(Default)]
pub struct Reloads(Vec<Instant>);

#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
impl Reloads {
    /// The page just died: load it again?
    pub fn again(&mut self, now: Instant) -> bool {
        self.0.retain(|at| now.duration_since(*at) < RELOADS_WITHIN);
        let again = self.0.len() < RELOADS_MOST;
        if again {
            self.0.push(now);
        } else {
            crate::diag::error("webview", "the page's process keeps dying, not loading it again", "");
        }
        again
    }
}

/// Set just before a restart for a dead browser process; the new process inherits it and never restarts again for the
/// same reason (a browser that keeps dying would otherwise blink the window forever).
#[cfg(windows)]
const RESTARTED_ONCE: &str = "LEGATO_RESTARTED_FOR_DEAD_BROWSER";

/// What follows a failed WebView2 process.
#[derive(Debug, PartialEq, Eq, Clone, Copy)]
pub enum Then {
    Nothing,
    /// The page loaded again in the same webview.
    Reload,
    /// The whole app started again: no webview survives its browser process.
    Restart,
}

#[cfg_attr(not(windows), allow(dead_code))]
/// What a failed WebView2 process means here: the log's words, and what follows. `already_restarted` = this process was
/// itself started by such a restart.
/// Kinds: `COREWEBVIEW2_PROCESS_FAILED_KIND` (0 browser, 1 renderer, 2 renderer unresponsive, 3 a frame's renderer,
/// 4 utility, 5 sandbox helper, 6 GPU, 7-8 plugin, 9 unknown).
pub fn after(kind: i32, already_restarted: bool) -> (&'static str, Then) {
    match kind {
        0 if already_restarted => ("the WebView2 browser process exited again, not restarting twice", Then::Nothing),
        0 => ("the WebView2 browser process exited, restarting the app", Then::Restart),
        1 => ("the page's renderer exited, loading the page again", Then::Reload),
        2 => ("the page stopped answering", Then::Nothing),
        3 => ("a frame's renderer exited", Then::Nothing),
        6 => ("the WebView2 GPU process exited", Then::Nothing),
        _ => ("a WebView2 helper process exited", Then::Nothing),
    }
}

#[cfg(windows)]
pub fn install(app: &tauri::AppHandle, webview: &tauri::Webview) -> tauri::Result<()> {
    let app = app.clone();
    let already_restarted = std::env::var_os(RESTARTED_ONCE).is_some();
    let mut reloads = Reloads::default();
    webview.with_webview(move |platform_webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::COREWEBVIEW2_PROCESS_FAILED_KIND;
        use webview2_com::ProcessFailedEventHandler;
        let Ok(core) = platform_webview.controller().CoreWebView2() else { return };
        let handler = ProcessFailedEventHandler::create(Box::new(move |sender, args| {
            let mut kind = COREWEBVIEW2_PROCESS_FAILED_KIND::default();
            if let Some(args) = args {
                args.ProcessFailedKind(&mut kind)?;
            }
            let (words, then) = after(kind.0, already_restarted);
            crate::diag::warn("webview", words, "");
            match then {
                Then::Reload => {
                    if let Some(core) = sender.filter(|_| reloads.again(Instant::now())) {
                        core.Reload()?;
                    }
                }
                Then::Restart => {
                    crate::diag::closing();
                    // No window_place::save: it reaches the dead webviews (watch page, PiP). The new process reads the
                    // mark; the UI thread is the only one touching the environment here.
                    std::env::set_var(RESTARTED_ONCE, "1");
                    app.restart();
                }
                Then::Nothing => {}
            }
            Ok(())
        }));
        let mut token = Default::default();
        let _ = core.add_ProcessFailed(&handler, &mut token);
    })
}

#[cfg(target_os = "linux")]
pub fn install(_: &tauri::AppHandle, webview: &tauri::Webview) -> tauri::Result<()> {
    use webkit2gtk::{WebProcessTerminationReason, WebViewExt, glib};
    let reloads = std::cell::RefCell::new(Reloads::default());
    webview.with_webview(move |platform| {
        platform.inner().connect_web_process_terminated(move |view, reason| {
            let why = if reason == WebProcessTerminationReason::ExceededMemoryLimit { "over its memory limit" } else { "crashed" };
            if reloads.borrow_mut().again(Instant::now()) {
                crate::diag::warn("webview", "the page's process exited, loading the page again", why);
                // Once WebKit is done with the dead one.
                let view = view.clone();
                glib::idle_add_local_once(move || view.reload());
            }
        });
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_that_keeps_dying_is_not_loaded_again_for_ever() {
        let start = Instant::now();
        let at = |seconds| start + Duration::from_secs(seconds);
        let mut reloads = Reloads::default();
        assert_eq!([0, 2, 4, 6, 8].map(|seconds| reloads.again(at(seconds))), [true, true, true, false, false]);
        // Left alone since, it gets its chance again.
        assert!(reloads.again(at(70)));
        // Now and then, all day long.
        assert!((2..100).all(|minutes| reloads.again(at(minutes * 60 + 20))));
    }

    #[test]
    fn a_dead_renderer_reloads_and_a_dead_browser_restarts_the_app_once() {
        assert_eq!(after(1, false).1, Then::Reload);
        assert_eq!(after(0, false).1, Then::Restart);
        // Started by such a restart: a browser that keeps dying never loops.
        assert_eq!(after(0, true).1, Then::Nothing);
        for kind in [2, 3, 4, 5, 6, 7, 8, 9, 42] {
            let (words, then) = after(kind, false);
            assert_eq!(then, Then::Nothing, "{kind}");
            assert!(!words.is_empty());
        }
    }
}
