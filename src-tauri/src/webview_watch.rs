//! The main window's web processes: one that dies is logged (a page that stops drawing left no line before, Nov
//! 2026 report: the window went blank, nothing in the log), a page whose renderer died is loaded again instead of
//! staying empty under the user (`Reloads`: not for ever), and WebView2's dead browser process restarts the app once (Nov
//! 2026: the window stayed frozen on its last frame, every webview gone with it, until the user killed the app).
//! Given up on, its last picture looks alive with nothing behind it: the music stops, a box of the system's says so.
//! The page is what installs updates: given up on, or never up at all, Rust does it (`update::Rescue`), or a bad version
//! would stay for ever.
//! Linux (Dec 2026): WebKitGTK's web process, the same. macOS: Tauri loads the page again by itself. Android:
//! `MainActivity.pageGone`.

use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};
use tauri::{AppHandle, Manager};
use tauri_plugin_dialog::{DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult};

/// A page that dies as it loads would blink for ever: this many reloads in `RELOADS_WITHIN`, no more.
const RELOADS_MOST: usize = 3;
const RELOADS_WITHIN: Duration = Duration::from_secs(60);
/// An interface not there this many seconds after the start won't come (an old disk as the session starts: over 60).
#[cfg(desktop)]
const BLANK: u32 = 120;

/// When the page was loaded again after its process died, and whether it is left dead now.
#[derive(Default)]
struct Reloads {
    at: Vec<Instant>,
    given_up: bool,
}

static RELOADS: Mutex<Reloads> = Mutex::new(Reloads { at: Vec::new(), given_up: false });
/// The box is on screen: the tray's Show may have loaded a page that died again under it.
static BOX_OPEN: AtomicBool = AtomicBool::new(false);
/// The interface came up once (`lib.rs` `unless_locked`).
#[cfg(desktop)]
static UP: AtomicBool = AtomicBool::new(false);

#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
impl Reloads {
    /// The page just died: load it again?
    fn again(&mut self, now: Instant) -> bool {
        self.at.retain(|at| now.duration_since(*at) < RELOADS_WITHIN);
        self.given_up = self.at.len() >= RELOADS_MOST;
        if !self.given_up {
            self.at.push(now);
        }
        !self.given_up
    }

    /// Asked for by the user: was it given up on? Then all its tries again.
    fn asked(&mut self) -> bool {
        self.given_up && std::mem::take(self).given_up
    }

    /// The time to come up is over: given up on, unless it is up, or given up on already.
    fn blank(&mut self, up: bool) -> bool {
        !up && !std::mem::replace(&mut self.given_up, true)
    }

    /// Only slow, unless its process died too often since.
    fn came_up(&mut self) {
        self.given_up &= !self.at.is_empty();
    }
}

/// The page's process just died: load it again? No: the music stops, and the user is asked.
#[cfg_attr(not(any(windows, target_os = "linux")), allow(dead_code))]
fn died(app: &AppHandle) -> bool {
    let again = RELOADS.lock().unwrap().again(Instant::now());
    if !again {
        crate::diag::error("webview", "the page's process keeps dying, not loading it again", "");
        let words = crate::lang::tr("Legato's window stopped working several times in a row, so the music was stopped.");
        tauri::async_runtime::spawn(give_up(app.clone(), words));
    }
    again
}

/// The interface isn't there yet.
#[cfg(desktop)]
pub fn coming_up() -> bool {
    !UP.load(Ordering::Relaxed)
}

/// It is.
#[cfg(desktop)]
pub fn came_up() {
    UP.store(true, Ordering::Relaxed);
    RELOADS.lock().unwrap().came_up();
}

/// At the end of setup. A page whose process lives but whose interface failed as it loaded says nothing to anyone.
#[cfg(desktop)]
pub fn watch_for_blank(app: &AppHandle) {
    let app = app.clone();
    tauri::async_runtime::spawn(async move {
        // One second at a time: the clock runs on while the PC sleeps, a tick is one second at most of it.
        for _ in 0..BLANK {
            tokio::time::sleep(Duration::from_secs(1)).await;
        }
        if RELOADS.lock().unwrap().blank(!coming_up()) {
            crate::diag::error("webview", "the page never came up", "");
            // Still true if it opens under the box, which nothing takes down: "Load it again" only shows it then.
            give_up(app, crate::lang::tr("Legato's window took too long to open.")).await;
        }
    });
}

async fn give_up(app: AppHandle, words: &'static str) {
    let state = app.state::<crate::AppState>();
    state.player.send(music_player::Command::Stop);
    let _ = crate::ytwatch::close(&app);
    // What the page would say of a stop: the tray, the media panel and the phone remote show no song any more.
    let _ = crate::media_update(app.clone(), app.state(), None, None, None, false, 1).await;
    // A plugin hears of a stop from the page alone: its song would stay on Discord.
    state.discord.send(crate::discord::Update::Off);
    ask(&app, words);
    // Behind the box, which never waits for the network.
    #[cfg(desktop)]
    crate::update::look_for_rescue(&app).await;
}

fn ask(app: &AppHandle, words: &'static str) {
    if BOX_OPEN.swap(true, Ordering::Relaxed) {
        return;
    }
    let quit = crate::lang::tr("Quit");
    let answered = app.clone();
    app.dialog()
        .message(words)
        .title(crate::identity::PRODUCT)
        .kind(MessageDialogKind::Error)
        .buttons(MessageDialogButtons::OkCancelCustom(crate::lang::tr("Load it again").into(), quit.into()))
        .show_with_result(move |answer| {
            BOX_OPEN.store(false, Ordering::Relaxed);
            match answer {
                // Closed without a choice too: the plugin gives the second button's words then.
                MessageDialogResult::Custom(label) if label == quit => crate::background::quit(&answered),
                MessageDialogResult::Custom(_) => {
                    // Not over a page the tray's Show brought back meanwhile.
                    #[cfg(desktop)]
                    if RELOADS.lock().unwrap().given_up {
                        crate::update::install_rescue(&answered);
                    }
                    crate::background::show(&answered);
                }
                _ => {}
            }
        });
}

/// The window asked for: a page given up on gets its tries again.
pub fn load_again(app: &AppHandle) {
    let given_up = RELOADS.lock().unwrap().asked();
    if given_up && let Some(webview) = app.get_webview("main") {
        crate::diag::info("webview", "the page is loaded again, as asked", "");
        let _ = webview.reload();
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
                    if let Some(core) = sender.filter(|_| died(&app)) {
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
pub fn install(app: &tauri::AppHandle, webview: &tauri::Webview) -> tauri::Result<()> {
    use webkit2gtk::{WebProcessTerminationReason, WebViewExt, glib};
    let app = app.clone();
    webview.with_webview(move |platform| {
        platform.inner().connect_web_process_terminated(move |view, reason| {
            let why = if reason == WebProcessTerminationReason::ExceededMemoryLimit { "over its memory limit" } else { "crashed" };
            if died(&app) {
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
        // Loaded again by hand: three more. The window only shown, its page alive: none.
        assert!(reloads.asked() && !reloads.asked());
        assert_eq!([9, 10, 11].map(|seconds| reloads.again(at(seconds))), [true; 3]);
        assert!(!reloads.asked());
        assert!(!reloads.again(at(12)));
        // Left alone since, it gets its chance again.
        assert!(reloads.again(at(72)) && !reloads.asked());
        // Now and then, all day long.
        assert!((2..100).all(|minutes| reloads.again(at(minutes * 60 + 20))));
    }

    #[test]
    fn a_page_that_never_came_up_is_given_up_on_once() {
        let mut reloads = Reloads::default();
        assert!(!reloads.blank(true) && !reloads.given_up);
        assert!(reloads.blank(false) && reloads.given_up);
        // Its process died too often first: said already.
        assert!(!reloads.blank(false));
        // Only slow: a window shown later doesn't load it again under the music.
        reloads.came_up();
        assert!(!reloads.asked());
        let now = Instant::now();
        assert_eq!([0; 4].map(|_| reloads.again(now)), [true, true, true, false]);
        reloads.came_up();
        assert!(reloads.asked());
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
