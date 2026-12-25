//! Updates in the background: checked a few seconds after every launch, when the window comes back from the tray after
//! an hour, and every 6 hours; downloaded quietly when automatic updates are on (else only announced), installed when
//! the UI says it won't cut the music: between two songs or when nothing plays (or the user asks). The installer runs silently and starts the app again; the UI then reopens
//! where it was (session, screen, paused or not).
//! Two channels (Settings › General › Updates): Stable, promoted by hand (`promote.yml`), and Beta, every green push
//! (`release.yml`). Each has its own `latest.json`, same signature key.

use crate::AppState;
use crate::update_saved::{Installed, KEY, now, save, saved};
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager};
use tauri_plugin_updater::{Update, UpdaterExt};

const FIRST_CHECK: Duration = Duration::from_secs(5);
/// Back from the tray: checked again if the last check is older.
const STALE: i64 = 3600;
const EVERY: Duration = Duration::from_secs(6 * 3600);
/// Beta's file: the rolling `beta` release, whose latest.json `release.yml` replaces at every release. Stable's is
/// `tauri.conf.json`'s endpoint (`releases/latest/download/latest.json`, which skips prereleases): every installed
/// version reads it, so it stays.
#[cfg(not(feature = "lite"))]
const BETA_ENDPOINT: &str = "https://github.com/legato-app/legato/releases/download/beta/latest.json";
/// Lite's own files beside the full app's, same release (`tauri.lite.conf.json` has Stable's): neither edition installs
/// the other.
#[cfg(feature = "lite")]
const BETA_ENDPOINT: &str = "https://github.com/legato-app/legato/releases/download/beta/latest-lite.json";

/// Which releases this PC follows.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Channel {
    Stable,
    Beta,
}

impl Channel {
    /// From the interface's settings object (`updateChannel`). Stable unless it says "beta": older saves, bad values.
    pub fn from_ui(ui: Option<&serde_json::Value>) -> Self {
        match ui.and_then(|u| u.get("updateChannel")?.as_str()) {
            Some("beta") => Self::Beta,
            _ => Self::Stable,
        }
    }

    /// Where this channel's latest.json is; None: the endpoint of `tauri.conf.json` (Stable).
    fn endpoint(self) -> Option<&'static str> {
        match self {
            Self::Stable => None,
            Self::Beta => Some(BETA_ENDPOINT),
        }
    }
}

#[derive(Debug, Clone, Default, Serialize, ts_rs::TS)]
#[serde(tag = "state", rename_all = "camelCase", rename_all_fields = "camelCase")]
#[ts(export, rename = "UpdateState")]
pub enum State {
    #[default]
    Idle,
    Checking,
    UpToDate,
    /// Found, not downloaded: automatic updates are off.
    Available { version: String, notes: Option<String> },
    Downloading { version: String, percent: u8 },
    /// Downloaded, waits for a quiet moment.
    Ready { version: String, notes: Option<String> },
    Installing { version: String },
    Error { message: String },
}

#[derive(Debug, Clone, Default, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
struct Saved {
    /// Written right before the installer runs.
    pending: Option<Installed>,
    last: Option<Installed>,
    /// Window was in the tray when the installer ran: the new version starts there too.
    #[serde(default)]
    hidden: bool,
}

impl Saved {
    /// The last version whose installer ran, whether it went in or not.
    fn tried(&self) -> Option<String> {
        self.pending.as_ref().or(self.last.as_ref()).map(|installed| installed.to.clone())
    }
}

#[derive(Debug, Clone, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "UpdateStatus")]
pub struct Status {
    pub current: String,
    #[serde(flatten)]
    pub state: State,
    pub last_check: Option<i64>,
    pub last_update: Option<Installed>,
    /// This launch is the first after an update: the UI restores everything as it was.
    pub just_updated: bool,
}

pub struct Updater {
    status: Mutex<Status>,
    /// `Saved::tried`, as this run started.
    tried: Option<String>,
    ready: Mutex<Option<(Update, Vec<u8>)>>,
}

impl Updater {
    /// After the library is managed: reads what the last run was installing.
    pub fn new(app: &AppHandle) -> Self {
        let current = app.package_info().version.to_string();
        let mut s: Saved = saved(app);
        // Pending and now running its version: it went in.
        let tried = s.tried();
        let just_updated = s.pending.as_ref().is_some_and(|p| p.to == current);
        if let Some(p) = s.pending.take() {
            if p.to == current {
                s.last = Some(p);
            }
            save(app, &s);
        }
        Self { status: Mutex::new(Status { current, state: State::Idle, last_check: None, last_update: s.last, just_updated }), tried, ready: Mutex::default() }
    }

    pub fn status(&self) -> Status {
        self.status.lock().unwrap().clone()
    }

    /// The status once `state` is in (the caller tells the interface).
    fn put(&self, state: State) -> Status {
        let mut s = self.status.lock().unwrap();
        s.state = state;
        s.clone()
    }

    fn set(&self, app: &AppHandle, state: State) {
        let _ = app.emit("update", self.put(state));
    }

    /// The error About shows, kept in the diagnostics log too (`phase` = check, download or install).
    fn failed(&self, app: &AppHandle, phase: &str, message: String) {
        crate::diag::warn("update", &format!("{phase} failed"), &message);
        self.set(app, State::Error { message });
    }

    /// Check, then download what's new (download = false: only announce it). Busy or already downloaded: nothing.
    pub async fn check(&self, app: &AppHandle, download: bool) {
        // A guest build (bench, say) never reaches for updates; a dev build only when asked from About, and it can't install
        // (`install` ends in an error then).
        if !crate::identity::installed() && !cfg!(debug_assertions) {
            return self.set(app, State::Error { message: "Updates only run in the installed app".into() });
        }
        {
            let mut s = self.status.lock().unwrap();
            if matches!(s.state, State::Checking | State::Downloading { .. } | State::Ready { .. } | State::Installing { .. }) {
                return;
            }
            s.last_check = Some(now());
        }
        loop {
            let channel = channel_of(app);
            self.run(app, download, channel).await;
            // Switched meanwhile: what it found or downloaded is the other channel's. Dropped, then again.
            if channel == channel_of(app) || matches!(self.status().state, State::Installing { .. }) {
                return;
            }
            *self.ready.lock().unwrap() = None;
        }
    }

    /// One pass on one channel; ends with the state it reached (up to date, available, ready or error).
    async fn run(&self, app: &AppHandle, download: bool, channel: Channel) {
        self.set(app, State::Checking);
        // The updater's own client: noted here (Settings › Privacy).
        music_core::netlog::note("github.com", music_core::netlog::Via::App, false);
        let found = match updater_for(app, channel) {
            Ok(u) => u.check().await,
            Err(e) => Err(e),
        };
        let update = match found {
            Ok(Some(u)) => u,
            Ok(None) => return self.set(app, State::UpToDate),
            Err(e) => return self.failed(app, "check", e.to_string()),
        };
        let version = update.version.clone();
        // A .deb only says a new version is out: the interface offers its page.
        if !download || !crate::desktop::installs_updates() {
            return self.set(app, State::Available { version, notes: update.body.clone() });
        }
        self.set(app, State::Downloading { version: version.clone(), percent: 0 });
        let (mut got, mut shown) = (0usize, 0u8);
        music_core::netlog::note("github.com", music_core::netlog::Via::App, false);
        let bytes = update
            .download(
                |chunk, total| {
                    got += chunk;
                    let percent = total.filter(|t| *t > 0).map_or(0, |t| (got as u64 * 100 / t).min(100) as u8);
                    // A message per 5 %, not per chunk.
                    if percent >= shown + 5 {
                        shown = percent;
                        self.set(app, State::Downloading { version: version.clone(), percent });
                    }
                },
                || {},
            )
            .await;
        match bytes {
            Ok(bytes) => {
                crate::diag::downloaded(&version, bytes.len() as u64);
                let notes = update.body.clone();
                *self.ready.lock().unwrap() = Some((update, bytes));
                self.set(app, State::Ready { version, notes });
            }
            Err(e) => self.failed(app, "download", e.to_string()),
        }
    }

    /// The channel setting changed (`save_settings`): an update found or downloaded came from the other channel, so it
    /// goes and the new one is checked now, for the status to follow. A pass running sees the change when it ends.
    pub fn switched(&self, app: &AppHandle) {
        // Debug builds only check when asked; guest builds never.
        if cfg!(debug_assertions) || !crate::identity::installed() {
            return;
        }
        {
            let mut s = self.status.lock().unwrap();
            if matches!(s.state, State::Checking | State::Downloading { .. } | State::Installing { .. }) {
                return;
            }
            s.state = State::Idle;
        }
        *self.ready.lock().unwrap() = None;
        let app = app.clone();
        tauri::async_runtime::spawn(async move { app.state::<Updater>().check(&app, automatic(&app)).await });
    }

    /// An install asked of a build that is not the installed app: the installer is the real app's. Out of Ready, like a
    /// failed install: the interface installs a Ready update at the first quiet moment and would ask every 5 s. The download
    /// goes too, nothing here can run it.
    fn refuse(&self) -> (Status, String) {
        let message = String::from("Updates install from the installed app only");
        crate::diag::warn("update", "install refused", &message);
        *self.ready.lock().unwrap() = None;
        (self.put(State::Error { message: message.clone() }), message)
    }

    /// Runs the downloaded installer (silent), which closes the app and starts it again.
    pub fn install(&self, app: &AppHandle) -> Result<(), String> {
        // The installer is the real app's: no other build may run it.
        if !crate::identity::installed() {
            let (status, message) = self.refuse();
            let _ = app.emit("update", status);
            return Err(message);
        }
        let (update, bytes) = self.ready.lock().unwrap().take().ok_or("No update downloaded")?;
        let current = self.status().current;
        let hidden = app.get_window("main").is_some_and(|w| !w.is_visible().unwrap_or(true));
        save(app, &Saved { pending: Some(Installed { from: current, to: update.version.clone(), at: now(), notes: update.body.clone() }), last: self.status().last_update, hidden });
        self.set(app, State::Installing { version: update.version.clone() });
        // Windows installer ends the process: no exit event.
        crate::diag::closing();
        crate::window_place::save(app);
        if let Err(e) = update.install(&bytes) {
            let message = e.to_string();
            *self.ready.lock().unwrap() = Some((update, bytes));
            self.failed(app, "install", message.clone());
            return Err(message);
        }
        // Not Windows: the new version is in place, start it.
        app.restart();
    }
}

/// What Rust does about updates once the page, which installs them, is given up on (`webview_watch.rs`).
#[derive(Debug, PartialEq, Eq)]
enum Rescue {
    Nothing,
    /// Look at the channel's feed and download what is newer.
    Look,
    /// The one downloaded can go in.
    Install,
}

/// `tried`: a version installed once is not the way out of a page that dies again. `may_look`: automatic updates are on, in
/// an app that installs its own.
fn rescue(state: &State, tried: Option<&str>, may_look: bool) -> Rescue {
    match state {
        State::Ready { version, .. } if tried != Some(version) => Rescue::Install,
        State::Available { version, .. } if tried == Some(version) => Rescue::Nothing,
        State::Idle | State::UpToDate | State::Available { .. } | State::Error { .. } if may_look => Rescue::Look,
        // On its way already, or nothing to be had.
        _ => Rescue::Nothing,
    }
}

/// The page was just given up on: one look, downloaded as any other.
pub async fn look_for_rescue(app: &AppHandle) {
    let Some(updater) = app.try_state::<Updater>() else { return };
    let may_look = !cfg!(debug_assertions) && crate::identity::installed() && crate::desktop::installs_updates() && automatic(app);
    if rescue(&updater.status().state, updater.tried.as_deref(), may_look) == Rescue::Look {
        updater.check(app, true).await;
    }
}

/// "Load it again": the app starts again on the update downloaded, if any. Comes back when there is none, or it failed.
pub fn install_rescue(app: &AppHandle) {
    let Some(updater) = app.try_state::<Updater>() else { return };
    if rescue(&updater.status().state, updater.tried.as_deref(), false) == Rescue::Install {
        crate::diag::info("update", "installed for a page that was given up on", "");
        // Asked for: the new version opens on screen, not in the tray (`hidden`).
        if let Some(window) = app.get_window("main") {
            let _ = window.show();
        }
        let _ = updater.install(app);
    }
}

/// Launch right after an update installed from the tray: stay there (before `Updater::new`, which clears the record).
pub fn back_to_tray(lib: &music_core::library::Library, current: &str) -> bool {
    let s: Saved = lib.setting_as(KEY).unwrap_or_default();
    s.hidden && s.pending.is_some_and(|p| p.to == current)
}

/// Settings › About › Automatic updates (UI settings, on by default).
fn automatic(app: &AppHandle) -> bool {
    app.try_state::<AppState>().and_then(|s| s.lib().setting("ui").ok().flatten()).and_then(|u| u.get("autoUpdate")?.as_bool()).unwrap_or(true)
}

/// Settings › General › Updates (UI settings, Stable unless Beta was picked).
fn channel_of(app: &AppHandle) -> Channel {
    Channel::from_ui(app.try_state::<AppState>().and_then(|s| s.lib().setting("ui").ok().flatten()).as_ref())
}

/// The updater of a channel: Stable as `tauri.conf.json` has it, Beta with its own file. The plugin's default
/// comparator only takes a version newer than the installed one, so going back from Beta to Stable never downgrades:
/// the app stays on its beta until a Stable passes it.
fn updater_for(app: &AppHandle, channel: Channel) -> tauri_plugin_updater::Result<tauri_plugin_updater::Updater> {
    match channel.endpoint() {
        None => app.updater(),
        Some(url) => app.updater_builder().endpoints(vec![url.parse::<tauri::Url>()?])?.build(),
    }
}

/// Background checks. Debug builds only check when asked (Settings › About); guest builds (`identity.rs`) never.
pub fn spawn(app: AppHandle) {
    if cfg!(debug_assertions) || !crate::identity::installed() {
        return;
    }
    tauri::async_runtime::spawn(async move {
        tokio::time::sleep(FIRST_CHECK).await;
        loop {
            app.state::<Updater>().check(&app, automatic(&app)).await;
            tokio::time::sleep(EVERY).await;
        }
    });
}

/// Window back from the tray: "at every opening", without waiting for the 6-hour round.
pub fn check_if_stale(app: &AppHandle) {
    let Some(updater) = app.try_state::<Updater>() else { return };
    if cfg!(debug_assertions) || !crate::identity::installed() || updater.status().last_check.is_some_and(|t| now() - t < STALE) {
        return;
    }
    let app = app.clone();
    tauri::async_runtime::spawn(async move { app.state::<Updater>().check(&app, automatic(&app)).await });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn older_saves_load_without_notes() {
        let s: Saved = serde_json::from_str(r#"{"pending":null,"last":{"from":"0.1.246","to":"0.1.270","at":1}}"#).unwrap();
        assert_eq!(s.last.unwrap().notes, None);
        let s: Saved = serde_json::from_str(r#"{"last":{"from":"a","to":"b","at":1,"notes":"feat: x"}}"#).unwrap();
        assert_eq!(s.last.unwrap().notes.as_deref(), Some("feat: x"));
    }

    #[test]
    fn channel_comes_from_the_ui_setting_and_defaults_to_stable() {
        let ui = |v: serde_json::Value| Channel::from_ui(Some(&v));
        assert_eq!(Channel::from_ui(None), Channel::Stable, "nothing saved");
        assert_eq!(ui(serde_json::json!({})), Channel::Stable, "saved before channels");
        assert_eq!(ui(serde_json::json!({ "updateChannel": "stable" })), Channel::Stable);
        assert_eq!(ui(serde_json::json!({ "updateChannel": "beta" })), Channel::Beta);
        assert_eq!(ui(serde_json::json!({ "updateChannel": "nightly" })), Channel::Stable, "unknown name");
        assert_eq!(ui(serde_json::json!({ "updateChannel": true })), Channel::Stable, "wrong type");
    }

    #[test]
    fn stable_keeps_the_endpoint_installed_versions_read() {
        // CLAUDE.md: installed versions read this URL, and GitHub's `latest` skips prereleases: it stays Stable's.
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.conf.json")).unwrap();
        assert_eq!(conf["plugins"]["updater"]["endpoints"], serde_json::json!(["https://github.com/legato-app/legato/releases/latest/download/latest.json"]));
        assert_eq!(Channel::Stable.endpoint(), None, "Stable reads the configured endpoint");
    }

    #[test]
    fn lite_reads_its_own_files_of_the_same_releases() {
        let conf: serde_json::Value = serde_json::from_str(include_str!("../tauri.lite.conf.json")).unwrap();
        assert_eq!(conf["plugins"]["updater"]["endpoints"], serde_json::json!(["https://github.com/legato-app/legato/releases/latest/download/latest-lite.json"]));
        // The full app's key: one signature for both editions.
        assert!(conf["plugins"]["updater"].get("pubkey").is_none());
        let release = include_str!("../../.github/workflows/release.yml");
        assert!(release.contains("gh release upload beta lite/latest-lite.json"), "nothing feeds the Lite's Beta file");
        // The full app's latest.json names no Lite file: a second tauri-action run would write its own over it.
        assert_eq!(release.matches("uses: tauri-apps/tauri-action").count(), 1, "tauri-action runs once, for the full app");
        #[cfg(feature = "lite")]
        assert_eq!(Channel::Beta.endpoint(), Some("https://github.com/legato-app/legato/releases/download/beta/latest-lite.json"));
    }

    #[test]
    fn linux_feeds_both_updater_files_without_holding_the_others_back() {
        let release = include_str!("../../.github/workflows/release.yml").replace("\r\n", "\n");
        let jobs: Vec<&str> = release.lines().filter(|line| line.trim_start().starts_with("needs:") && line.contains("linux")).collect();
        assert_eq!(jobs, ["    needs: linux", "    needs: [release, lite-attach, linux, flatpak]"], "only the .flatpak and attach jobs wait for Linux");
        assert!(release.contains(r#""latest.json Legato" "latest-lite.json Legato.Lite""#));
        // The AppImage packs the build machine's GStreamer plugins: PulseAudio's output among them, in both workflows.
        assert!([release.as_str(), include_str!("../../.github/workflows/linux-trial.yml")].iter().all(|workflow| workflow.contains("gstreamer1.0-libav gstreamer1.0-pulseaudio")));
        // The .deb brings the libraries the binary links, under either of their names (before and after Ubuntu 24.04).
        let linux = include_str!("../tauri.linux.conf.json");
        assert!(linux.contains(r#""libasound2t64 | libasound2", "libssl3t64 | libssl3""#));
        // The .rpm asks for them by soname: Fedora and openSUSE name the packages differently, both provide these.
        for library in ["libwebkit2gtk-4.1.so.0", "libgtk-3.so.0", "libayatana-appindicator3.so.1", "libasound.so.2", "libssl.so.3"] {
            assert!(linux.contains(&format!(r#""{library}()(64bit)""#)), "{library}");
        }
        // The full app's packages are copied out before the Lite's build, which writes to the same folders.
        let step = |text: &str| release.find(text).unwrap_or_else(|| panic!("{text}"));
        let full = step("take target/release/bundle/appimage/Legato_*.AppImage target/release/bundle/deb/Legato_*.deb target/release/bundle/rpm/Legato-*.rpm");
        assert!(step("pnpm tauri build --bundles appimage,deb,rpm") < full && full < step("--config src-tauri/tauri.lite-linux.conf.json"));
        assert!(step(r#"take "target/release/bundle/appimage/Legato Lite_"*.AppImage "target/release/bundle/deb/Legato Lite_"*.deb "target/release/bundle/rpm/Legato Lite-"*.rpm"#) > full);
        // A failed Lite build holds nothing back: what was taken is signed, then uploaded, and only once signed.
        assert!(release.contains("        id: sign\n        if: ${{ !cancelled() }}\n"));
        assert!(release.contains("      - uses: actions/upload-artifact@v7\n        if: ${{ !cancelled() && steps.sign.outcome == 'success' }}\n        with:\n          name: linux-"));
        // Two .deb or .rpm packages can't own the same file.
        let lite: serde_json::Value = serde_json::from_str(include_str!("../tauri.lite-linux.conf.json")).unwrap();
        assert_eq!(lite["mainBinaryName"], "legato-lite");
        for package in ["deb", "rpm"] {
            assert_eq!(lite["bundle"]["linux"][package].get("files"), Some(&serde_json::Value::Null), "the Lite .{package} owns no file of the full app's");
        }
    }

    #[test]
    fn the_flatpak_is_repacked_from_the_release_under_one_id() {
        let release = include_str!("../../.github/workflows/release.yml").replace("\r\n", "\n");
        let manifest = include_str!("../../packaging/flatpak/io.github.legato_app.legato.yml");
        let metainfo = include_str!("../../packaging/flatpak/io.github.legato_app.legato.metainfo.xml");
        // The build's container holds the runtime the manifest names.
        assert!(manifest.contains("runtime-version: '51'") && release.contains("image: ghcr.io/flathub-infra/flatpak-github-actions:gnome-51"));
        assert!(manifest.starts_with('#') && manifest.contains("\nid: io.github.legato_app.legato"));
        assert!(metainfo.contains("<id>io.github.legato_app.legato</id>") && metainfo.contains(">io.github.legato_app.legato.desktop</launchable>"));
        // The sign-ins' service by name, never the whole home folder.
        assert!(manifest.contains("--talk-name=org.freedesktop.secrets") && !manifest.contains("--filesystem=home") && !manifest.contains("--filesystem=host"));
        // The full app's package only, and under a name `linux-attach` picks up.
        assert!(release.contains("deb=$(ls linux/Legato_*.deb)") && release.contains("name: linux-flatpak-${{ matrix.arch }}"));
        // Another's action, at one commit.
        assert!(release.contains("flatpak/flatpak-github-actions/flatpak-builder@79327416609af08178ad73b352877e51450790b3"));
    }

    #[test]
    fn only_the_signing_step_gets_the_android_keystore() {
        let release = include_str!("../../.github/workflows/release.yml").replace("\r\n", "\n");
        let with_keystore: Vec<&str> = release.split("\n      - ").filter(|step| step.contains("${{ secrets.ANDROID_KEYSTORE }}") || step.contains("${{ secrets.ANDROID_KEYSTORE_PASSWORD }}")).collect();
        assert_eq!(with_keystore.len(), 1, "one signing step in the Android job");
        assert!(with_keystore[0].contains(r#""$apksigner" sign "#) && !with_keystore[0].contains("pnpm "), "{}", with_keystore[0]);
        // The build leaves the APK unsigned: it writes no keystore for Gradle to read.
        assert!(!release.contains("keystore.properties"));
    }

    #[test]
    fn only_the_signing_steps_get_the_updater_key() {
        let release = include_str!("../../.github/workflows/release.yml").replace("\r\n", "\n");
        let with_key: Vec<&str> = release.split("\n      - ").filter(|step| step.contains("${{ secrets.TAURI_SIGNING_PRIVATE_KEY }}")).collect();
        assert_eq!(with_key.len(), 3, "one signing step for the Windows, Lite and Linux jobs");
        for step in with_key {
            assert!(step.contains("pnpm tauri signer sign --app-version") && !step.contains("pnpm tauri build"), "{step}");
        }
        // Every build leaves the signature to those steps, and tauri-action publishes without building again.
        let builds: Vec<&str> = release.lines().filter(|line| line.contains("pnpm tauri build")).collect();
        assert!(builds.len() == 4 && builds.iter().all(|line| line.contains("--no-sign")), "{builds:?}");
        assert!(release.contains("tauriScript: node scripts/already-built.mjs"));
    }

    #[test]
    #[cfg(not(feature = "lite"))]
    fn beta_reads_the_rolling_beta_release_that_the_workflow_feeds() {
        let url = Channel::Beta.endpoint().unwrap();
        assert_eq!(url, "https://github.com/legato-app/legato/releases/download/beta/latest.json");
        assert!(url.parse::<tauri::Url>().is_ok());
        // A push must reach Beta only: releases are prereleases (GitHub's latest skips them) and feed that release.
        let release = include_str!("../../.github/workflows/release.yml");
        assert!(release.contains("prerelease: true") && !release.contains("prerelease: false"), "a normal release would reach Stable");
        assert!(release.contains("gh release upload beta "), "nothing feeds Beta's file");
    }

    #[test]
    fn back_to_tray_only_right_after_an_update_from_there() {
        let lib = music_core::library::Library::in_memory().unwrap();
        assert!(!back_to_tray(&lib, "0.2.0"), "nothing saved");
        let pending = |hidden| serde_json::json!({ "pending": { "from": "0.1.0", "to": "0.2.0", "at": 1 }, "last": null, "hidden": hidden });
        lib.set_setting(KEY, &pending(true)).unwrap();
        assert!(back_to_tray(&lib, "0.2.0"));
        assert!(!back_to_tray(&lib, "0.1.0"), "install failed: old version runs");
        lib.set_setting(KEY, &pending(false)).unwrap();
        assert!(!back_to_tray(&lib, "0.2.0"), "window was on screen");
    }

    #[test]
    fn a_page_given_up_on_gets_the_update_that_may_repair_it() {
        let version = || String::from("1.0.9");
        let ready = State::Ready { version: version(), notes: None };
        let available = State::Available { version: version(), notes: None };
        let went_in = |to: &str| Some(Installed { from: "1.0.0".into(), to: to.into(), at: 1, notes: None });
        assert_eq!(Saved { pending: went_in("1.0.9"), last: went_in("1.0.8"), hidden: false }.tried().as_deref(), Some("1.0.9"));
        assert_eq!(Saved { pending: None, last: went_in("1.0.8"), hidden: false }.tried().as_deref(), Some("1.0.8"));
        // Downloaded: in it goes, automatic updates or not. Never the one that went in and died, or never went in.
        for may_look in [true, false] {
            assert_eq!(rescue(&ready, None, may_look), Rescue::Install);
            assert_eq!(rescue(&ready, Some("1.0.8"), may_look), Rescue::Install);
            assert_eq!(rescue(&ready, Some("1.0.9"), may_look), Rescue::Nothing);
            assert_eq!(rescue(&available, Some("1.0.9"), may_look), Rescue::Nothing);
        }
        for state in [State::Idle, State::UpToDate, State::Error { message: "offline".into() }, available] {
            assert_eq!(rescue(&state, None, true), Rescue::Look, "{state:?}");
            assert_eq!(rescue(&state, None, false), Rescue::Nothing, "turned off, or not ours to install: {state:?}");
        }
        for state in [State::Checking, State::Downloading { version: version(), percent: 40 }, State::Installing { version: version() }] {
            assert_eq!(rescue(&state, None, true), Rescue::Nothing, "{state:?}");
        }
    }

    #[test]
    fn a_refused_install_leaves_ready() {
        // A debug guest reaches Ready (About's button downloads) and cannot install. Left in Ready, the interface asked
        // again every 5 s, a toast each time, and held the music back between two songs.
        let ready = Status { current: "1.0.0".into(), state: State::Ready { version: "1.0.9".into(), notes: None }, last_check: Some(1), last_update: None, just_updated: false };
        let updater = Updater { status: Mutex::new(ready), tried: None, ready: Mutex::default() };
        let (told, message) = updater.refuse();
        assert_eq!(message, "Updates install from the installed app only");
        assert!(matches!(&told.state, State::Error { message: m } if *m == message), "told: {:?}", told.state);
        assert!(matches!(&updater.status().state, State::Error { message: m } if *m == message), "kept: {:?}", updater.status().state);
        assert!(updater.ready.lock().unwrap().is_none(), "the download is dropped");
        // Asked again: the same, nothing comes back to Ready by itself.
        assert!(matches!(updater.refuse().0.state, State::Error { .. }));
    }
}
