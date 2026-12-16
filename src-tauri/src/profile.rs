//! This launch's profile (`music_core::profiles`): chosen once at start, before anything opens its folder. The one door
//! to the app's folders and web windows, so none is left on another profile's: a window made elsewhere would carry the
//! first profile's Google session (a test below reads the sources). Without a `profiles.json`, everything is where it
//! always was. Phones have the one profile and never read the file.

use crate::background;
use anyhow::{Context, Result};
use music_core::library::Library;
use music_core::model::SecretStore;
use music_core::profile_share::{self, Shared, SharedSecrets};
#[cfg(desktop)]
use music_core::profiles::ProfilesView;
use music_core::profiles::{self, MAIN, MAIN_UID, Problem, ProfilePaths, Profiles};
use std::path::{Path, PathBuf};
use std::sync::Arc;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, Wry};

/// What this launch opened.
#[derive(Debug, Clone, PartialEq)]
#[cfg_attr(mobile, allow(dead_code))]
struct Open {
    id: String,
    /// Who it is in Sync Mode.
    uid: String,
    paths: ProfilePaths,
}

/// The open profile waits for its code: set at start for one that has one. `wrong`: the wrong codes tried since, one
/// try at a time.
struct Lock {
    locked: AtomicBool,
    wrong: tokio::sync::Mutex<u32>,
}

/// How long a wrong code is held back: nothing for the first four, then twice as long each time, a minute at most.
#[cfg(any(desktop, test))]
fn pause_after(wrong: u32) -> std::time::Duration {
    std::time::Duration::from_secs(if wrong < 5 { 0 } else { (1u64 << (wrong - 5).min(6)).min(60) })
}

/// The commands a locked profile still answers: the lock screen's own, and what draws it.
const BEFORE_UNLOCK: &[&str] = &["profile_list", "profile_unlock", "profile_switch", "load_settings", "system_accent", "set_ui_language"];

/// Whether `command` waits for the code.
fn waits(locked: bool, command: &str) -> bool {
    locked && !BEFORE_UNLOCK.contains(&command)
}

/// Whether `command` is refused for now: the open profile is locked and the lock screen doesn't need it.
pub fn refuses(app: &AppHandle, command: &str) -> bool {
    app.try_state::<Lock>().is_some_and(|lock| waits(lock.locked.load(Ordering::Relaxed), command))
}

/// The app's data folder: what every profile shares (covers, images, the ad lists, the diagnostics log), and the first
/// profile's own data.
pub fn root(app: &AppHandle) -> tauri::Result<PathBuf> {
    app.path().app_data_dir()
}

/// The profiles listed in `root`. A file that is there but can't be read counts as damaged: never written over.
fn listed(root: &Path) -> (Profiles, Vec<Problem>) {
    match std::fs::read_to_string(root.join(profiles::FILE)) {
        Ok(text) => Profiles::read(Some(&text)),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Profiles::read(None),
        Err(_) => Profiles::read(Some("")),
    }
}

/// The profile a launch with these arguments opens, and what the file couldn't say.
fn pick(root: &Path, local: &Path, identifier: &str, arguments: &[String]) -> Result<(Open, Vec<Problem>)> {
    let (profiles, problems) = if cfg!(mobile) { Profiles::read(None) } else { listed(root) };
    let id = profiles.launch(profiles::asked_by(arguments)).to_string();
    let uid = profiles.profiles.iter().find(|profile| profile.id == id).map_or(MAIN_UID, |profile| &profile.uid).to_string();
    let paths = ProfilePaths::of(&id, root, local, identifier)?;
    Ok((Open { id, uid, paths }, problems))
}

/// Chooses this launch's profile and makes its folder: first in `setup`, once the diagnostics log runs.
pub fn choose(app: &AppHandle, arguments: &[String]) -> Result<ProfilePaths> {
    let root = root(app)?;
    let local = app.path().app_local_data_dir().unwrap_or_else(|_| root.clone());
    let (open, problems) = pick(&root, &local, &app.config().identifier, arguments)?;
    for problem in problems {
        crate::diag::warn("profiles", problem.what, &problem.detail);
    }
    let paths = open.paths.clone();
    std::fs::create_dir_all(&paths.data)?;
    // A phone has the one profile, and no code.
    let locked = !cfg!(mobile) && listed(&root).0.profiles.iter().any(|profile| profile.id == open.id && profile.code.is_some());
    app.manage(Lock { locked: AtomicBool::new(locked), wrong: Default::default() });
    app.manage(open);
    Ok(paths)
}

/// Where the open profile's data lives. After `choose` only.
pub fn dirs(app: &AppHandle) -> ProfilePaths {
    app.state::<Open>().paths.clone()
}

/// The open profile's name in Sync Mode (`MAIN_UID` for the first).
pub fn uid(app: &AppHandle) -> String {
    app.state::<Open>().uid.clone()
}

/// The folder the open profile's web views keep their data in, when known.
pub fn web_data(app: &AppHandle) -> Option<PathBuf> {
    dirs(app).web.or_else(|| app.path().app_local_data_dir().ok().map(|local| local.join("EBWebView")))
}

/// The open profile's keychain, the shared entries (the music servers' accounts) kept with the first's.
pub fn secrets(app: &AppHandle, root: &Path) -> Arc<dyn SecretStore> {
    let identifier = &app.config().identifier;
    let service = dirs(app).keychain;
    let own = crate::secrets::store(&service, root);
    if service == *identifier {
        return own;
    }
    Arc::new(SharedSecrets { own, first: crate::secrets::store(identifier, root) })
}

/// `shared.json` as it is. None: there is none. An error: there and unreadable, so left alone.
fn shared_in(root: &Path) -> Result<Option<Shared>> {
    match std::fs::read_to_string(root.join(profile_share::FILE)) {
        Ok(text) => Shared::read(&text).map(Some).context("shared.json isn't readable"),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(error) => Err(error.into()),
    }
}

/// With one profile there is nothing to share, and nothing is written: everything stays as it always was.
fn several(root: &Path) -> bool {
    !cfg!(mobile) && listed(root).0.profiles.len() > 1
}

/// A profile as it opens: what the profiles share laid over its library. The first one then gives back what it holds
/// newer (a sync, an older version), and makes the file when there is none.
fn share_in(root: &Path, id: &str, library: &Library) -> Result<()> {
    if !several(root) {
        return Ok(());
    }
    if let Some(shared) = shared_in(root)? {
        library.take_shared(&shared, id == MAIN)?;
    }
    if id == MAIN { share_out(root, id, library) } else { Ok(()) }
}

/// A profile's shared settings into `shared.json`. Only the first profile makes the file: another's untouched defaults
/// would reach everyone.
fn share_out(root: &Path, id: &str, library: &Library) -> Result<()> {
    if !several(root) {
        return Ok(());
    }
    let Some(mut shared) = shared_in(root)?.or_else(|| (id == MAIN).then(Shared::default)) else { return Ok(()) };
    library.give_shared(&mut shared, id == MAIN)?;
    replace(&root.join(profile_share::FILE), &shared.to_json()?)
}

/// `share_in` for the open profile, before anything reads its settings. A failure is only logged.
pub fn take_shared(app: &AppHandle, library: &Library) {
    if let Err(error) = root(app).map_err(Into::into).and_then(|root| share_in(&root, &app.state::<Open>().id, library)) {
        crate::diag::warn("profiles", "shared settings not read", &format!("{error:#}"));
    }
}

/// `share_out` for the open profile, once a shared setting is saved. A failure is only logged.
pub fn give_shared(app: &AppHandle, library: &Library) {
    if let Err(error) = root(app).map_err(Into::into).and_then(|root| share_out(&root, &app.state::<Open>().id, library)) {
        crate::diag::warn("profiles", "shared settings not saved", &format!("{error:#}"));
    }
}

/// This profile takes others' settings (a sync joined): when it is the first and others share with it, the file's
/// settings stop counting as chosen at a time, as the library's do. A failure is only logged.
pub fn take_others_settings(app: &AppHandle) {
    let forget = || -> Result<()> {
        let root = root(app)?;
        if app.state::<Open>().id != MAIN || !several(&root) {
            return Ok(());
        }
        let Some(mut shared) = shared_in(&root)? else { return Ok(()) };
        shared.forget_setting_times(music_core::library::now_ms());
        replace(&root.join(profile_share::FILE), &shared.to_json()?)
    };
    if let Err(error) = forget() {
        crate::diag::warn("profiles", "shared settings not saved", &format!("{error:#}"));
    }
}

/// Written beside, then put in place: a torn file would count as damaged for good.
fn replace(file: &Path, text: &str) -> Result<()> {
    let part = file.with_extension("json.part");
    std::fs::write(&part, text)?;
    std::fs::rename(&part, file)?;
    Ok(())
}

// Every web view of one launch: the same browser arguments and, past the first profile, the same data folder (WebView2
// starts one browser a folder, with one set of arguments). The first profile names none: the web view's own default.

/// The app's window, as `tauri.conf.json` describes it.
pub fn main_window(app: &AppHandle) -> tauri::Result<WebviewWindowBuilder<'_, Wry, AppHandle>> {
    Ok(in_profile(app, WebviewWindowBuilder::from_config(app, &app.config().app.windows[0])?))
}

/// Another window on a page: a sign-in, a service's own site.
pub fn web_window<'a>(app: &'a AppHandle, label: &str, page: WebviewUrl) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    in_profile(app, WebviewWindowBuilder::new(app, label, page))
}

fn in_profile<'a>(app: &AppHandle, window: WebviewWindowBuilder<'a, Wry, AppHandle>) -> WebviewWindowBuilder<'a, Wry, AppHandle> {
    let window = window.additional_browser_args(&background::browser_args());
    match dirs(app).web {
        Some(folder) => window.data_directory(folder),
        None => window,
    }
}

/// A web view inside a window (the watch page).
#[cfg(desktop)]
pub fn web_view(app: &AppHandle, label: &str, page: WebviewUrl) -> tauri::webview::WebviewBuilder<Wry> {
    let view = tauri::webview::WebviewBuilder::new(label, page).additional_browser_args(&background::browser_args());
    match dirs(app).web {
        Some(folder) => view.data_directory(folder),
        None => view,
    }
}

/// Keeps `id` as the profile to open next: it must be listed.
#[cfg(any(desktop, test))]
fn remember(root: &Path, id: &str) -> Result<()> {
    let (mut profiles, _) = listed(root);
    profiles.set_last(id)?;
    replace(&root.join(profiles::FILE), &profiles.to_json()?)
}

/// Opens another profile: kept as the one to open next, then the app starts again on it (a web view's folder is fixed
/// at start, and two people's data never mix in one run).
#[cfg(desktop)]
fn switch(app: &AppHandle, id: &str) -> Result<()> {
    // Nothing chosen yet, or the open one asked again: nothing to do.
    if app.try_state::<Open>().is_none_or(|open| open.id == id) {
        return Ok(());
    }
    remember(&root(app)?, id)?;
    // The next profile may open before the first ever saved a setting with it there: what is shared goes out now.
    if let Some(state) = app.try_state::<crate::AppState>() {
        give_shared(app, &state.lib());
    }
    let handle = app.clone();
    app.run_on_main_thread(move || restart(&handle))?;
    Ok(())
}

/// Starts the app again without the launch's `--profile`, which would win over the profile just picked.
#[cfg(desktop)]
fn restart(app: &AppHandle) {
    crate::diag::closing();
    crate::window_place::save(app);
    app.cleanup_before_exit();
    // Freed first, or the new launch would hand itself to this one and quit.
    tauri_plugin_single_instance::destroy(app);
    let mut env = app.env();
    env.args_os = profiles::without_asking(env.args_os);
    tauri::process::restart(&env)
}

/// A second launch asked for a profile (`--profile`): the running app switches to it.
#[cfg(desktop)]
pub fn asked_while_running(app: &AppHandle, id: &str) {
    if let Err(error) = switch(app, id) {
        crate::diag::warn("profiles", "profile not switched", &format!("{error:#}"));
    }
}

/// `profiles.json` changed by `edit`: read, changed, written whole.
#[cfg(any(desktop, test))]
fn change(root: &Path, edit: impl FnOnce(&mut Profiles) -> Result<()>) -> Result<Profiles> {
    let (mut profiles, _) = listed(root);
    edit(&mut profiles)?;
    replace(&root.join(profiles::FILE), &profiles.to_json()?)?;
    Ok(profiles)
}

#[cfg(desktop)]
fn view(app: &AppHandle, profiles: &Profiles) -> ProfilesView {
    profiles.view(&app.state::<Open>().id, app.state::<Lock>().locked.load(Ordering::Relaxed))
}

/// The open profile changed by `edit`, as the interface then sees them all.
#[cfg(desktop)]
fn change_open(app: &AppHandle, edit: impl FnOnce(&mut Profiles, &str) -> Result<()>) -> crate::CmdResult<ProfilesView> {
    let id = app.state::<Open>().id.clone();
    let profiles = change(&root(app).map_err(crate::err)?, |profiles| edit(profiles, &id)).map_err(crate::err)?;
    Ok(view(app, &profiles))
}

#[cfg(desktop)]
#[tauri::command]
pub async fn profile_list(app: AppHandle) -> crate::CmdResult<ProfilesView> {
    Ok(view(&app, &listed(&root(&app).map_err(crate::err)?).0))
}

#[cfg(desktop)]
#[tauri::command]
pub async fn profile_add(app: AppHandle, name: String, color: String) -> crate::CmdResult<ProfilesView> {
    let profiles = change(&root(&app).map_err(crate::err)?, |profiles| profiles.add(&name, &color).map(drop)).map_err(crate::err)?;
    // The new one opens with this look: the first profile writes what is shared, now there is someone to share with.
    give_shared(&app, &app.state::<crate::AppState>().lib());
    Ok(view(&app, &profiles))
}

/// The open profile's name and colour.
#[cfg(desktop)]
#[tauri::command]
pub async fn profile_edit(app: AppHandle, name: String, color: String) -> crate::CmdResult<ProfilesView> {
    change_open(&app, |profiles, id| profiles.edit(id, &name, &color))
}

/// The open profile's code: set, changed or taken off (`code` None). `current`: the one it has.
#[cfg(desktop)]
#[tauri::command]
pub async fn profile_code(app: AppHandle, current: Option<String>, code: Option<String>) -> crate::CmdResult<ProfilesView> {
    change_open(&app, |profiles, id| profiles.set_code(id, current.as_deref(), code.as_deref()))
}

/// The lock screen's code. True: unlocked.
#[cfg(desktop)]
#[tauri::command]
pub async fn profile_unlock(app: AppHandle, code: String) -> crate::CmdResult<bool> {
    let profiles = listed(&root(&app).map_err(crate::err)?).0;
    let id = app.state::<Open>().id.clone();
    let kept = profiles.profiles.iter().find(|profile| profile.id == id).and_then(|profile| profile.code.as_ref());
    let lock = app.state::<Lock>();
    // Held through the pause: tries queue rather than run side by side.
    let mut wrong = lock.wrong.lock().await;
    // A file damaged since the start says no code: the lock stays.
    let right = kept.is_some_and(|kept| profiles::check_code(kept, &code));
    if right {
        *wrong = 0;
        lock.locked.store(false, Ordering::Relaxed);
    } else {
        *wrong = wrong.saturating_add(1);
        tokio::time::sleep(pause_after(*wrong)).await;
    }
    Ok(right)
}

/// Every key the app keeps in a profile's keychain service. A keychain can't be listed, so removing a profile clears
/// these; a test below reads the sources so a new key isn't left behind. `sync_peer_<id>` keys belong to the first
/// profile alone (only it pairs over the network), which is never removed.
#[cfg(any(desktop, test))]
const KNOWN_SECRET_KEYS: &[&str] = &["lastfm", "listenbrainz", "audd_token", "servers", "phone_remote_token", "sync_key", "discord-login", "spotify", "credentials"];

/// Where the libraries of removed profiles wait before they leave: never a profile's id.
fn removed_folder(root: &Path) -> PathBuf {
    root.join("profiles").join("removed")
}

/// How long a removed profile's library is kept.
const REMOVED_KEPT: std::time::Duration = std::time::Duration::from_secs(30 * 86_400);

/// After the first screen: removed profiles' libraries past 30 days leave. A failure is only logged.
pub fn drop_old_removed(app: &AppHandle) {
    let dropped = root(app).map_err(Into::into).and_then(|root| music_core::library::remove_old_removed_libraries(&removed_folder(&root), REMOVED_KEPT));
    if let Err(error) = dropped {
        crate::diag::warn("profiles", "a removed profile's library not dropped", &format!("{error:#}"));
    }
}

/// Removes another profile: its library copied aside first, then off the list, then its folders, its keychain keys and,
/// with no other profile left, `shared.json`. Past the list, each step is best effort: a failure is logged, the rest
/// goes on.
#[cfg(any(desktop, test))]
fn remove(root: &Path, local: &Path, identifier: &str, open: &str, id: &str, code: Option<&str>) -> Result<(Profiles, profiles::Removal)> {
    let (listed_now, _) = listed(root);
    let left = listed_now.profiles.len().saturating_sub(1);
    let removal = profiles::Removal::of(id, root, local, identifier, left)?;
    // Checked before the copy: a wrong code or the open profile leaves nothing behind.
    listed_now.clone().remove(id, open, code)?;
    music_core::library::keep_removed_library(&removal.library, &removed_folder(root), id)?;
    let profiles = change(root, |profiles| profiles.remove(id, open, code).map(drop))?;
    for folder in &removal.folders {
        if let Err(error) = std::fs::remove_dir_all(folder)
            && error.kind() != std::io::ErrorKind::NotFound
        {
            crate::diag::warn("profiles", "a removed profile's folder not deleted", &format!("{id}: {error}"));
        }
    }
    if removal.drop_shared
        && let Err(error) = std::fs::remove_file(root.join(profile_share::FILE))
        && error.kind() != std::io::ErrorKind::NotFound
    {
        crate::diag::warn("profiles", "shared settings not dropped", &error.to_string());
    }
    Ok((profiles, removal))
}

/// Another profile removed (never the first, nor the open one), `code` its own when it has one.
#[cfg(desktop)]
#[tauri::command]
pub async fn profile_remove(app: AppHandle, id: String, code: Option<String>) -> crate::CmdResult<ProfilesView> {
    let root = root(&app).map_err(crate::err)?;
    let local = app.path().app_local_data_dir().unwrap_or_else(|_| root.clone());
    let identifier = app.config().identifier.clone();
    let open = app.state::<Open>().id.clone();
    let (profiles, removal) = tauri::async_runtime::spawn_blocking(move || remove(&root, &local, &identifier, &open, &id, code.as_deref())).await.map_err(crate::err)?.map_err(crate::err)?;
    // Its own service only: the shared entries stay under the first profile's.
    let keychain = crate::secrets::store(&removal.keychain, &removal.folders[0]);
    for key in KNOWN_SECRET_KEYS {
        if let Err(error) = keychain.set(key, None) {
            crate::diag::warn("profiles", "a removed profile's sign-in not cleared", &format!("{key}: {error:#}"));
        }
    }
    Ok(view(&app, &profiles))
}

#[cfg(desktop)]
#[tauri::command]
pub async fn profile_switch(app: AppHandle, id: String) -> crate::CmdResult<()> {
    switch(&app, &id).map_err(crate::err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use music_core::profiles::DEFAULT_COLOR;
    use serde_json::json;

    const APP: &str = "app.legato.desktop";

    fn launched(root: &Path, arguments: &[&str]) -> (String, ProfilePaths, usize) {
        let arguments: Vec<String> = ["legato"].iter().chain(arguments).map(|argument| argument.to_string()).collect();
        let (open, problems) = pick(root, &root.join("local"), APP, &arguments).unwrap();
        assert_eq!(open.uid == MAIN_UID, open.id == MAIN, "{open:?}");
        (open.id, open.paths, problems.len())
    }

    #[test]
    fn without_a_profiles_file_everything_is_where_it_was() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let today = ProfilePaths { data: root.into(), library: root.join("library.db"), plugins: root.join("plugins"), web: None, keychain: APP.into() };
        for arguments in [&[][..], &["--profile", "0123456789abcdef"], &["--profile=../x"], &["--profile"]] {
            assert_eq!(launched(root, arguments), (MAIN.into(), today.clone(), 0), "{arguments:?}");
        }
        // Asking again for the first profile writes nothing either.
        assert_eq!(std::fs::read_dir(root).unwrap().count(), 0);
    }

    #[test]
    fn a_launch_opens_the_profile_asked_else_the_last_else_the_first() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let mut profiles = Profiles::default();
        let other = profiles.add("Sam", DEFAULT_COLOR).unwrap().id.clone();
        std::fs::write(root.join(profiles::FILE), profiles.to_json().unwrap()).unwrap();
        assert_eq!(launched(root, &[]).0, MAIN);
        let (id, paths, _) = launched(root, &["--profile", &other]);
        assert_eq!((id.as_str(), paths.data.clone()), (other.as_str(), root.join("profiles").join(&other)));

        remember(root, &other).unwrap();
        assert_eq!(launched(root, &[]).0, other);
        assert_eq!(launched(root, &["--profile", MAIN]).0, MAIN);
        // A link's launch picks no profile of its own.
        assert_eq!(launched(root, &["--profile", MAIN, "legato://playlist/x"]).0, other);
        assert!(remember(root, "0123456789abcdef").is_err());
        assert_eq!(launched(root, &[]).0, other);

        // The last one gone: the first.
        let gone = std::fs::read_to_string(root.join(profiles::FILE)).unwrap().replace(&format!("\"last\": \"{other}\""), "\"last\": \"0123456789abcdef\"");
        std::fs::write(root.join(profiles::FILE), gone).unwrap();
        assert_eq!(launched(root, &[]).0, MAIN);
    }

    #[test]
    fn a_file_that_cant_be_read_opens_the_first_profile_and_stays() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let file = root.join(profiles::FILE);
        std::fs::write(&file, "{ torn").unwrap();
        let (id, paths, problems) = launched(root, &[]);
        assert_eq!((id.as_str(), paths.web, problems), (MAIN, None, 1));
        assert!(remember(root, MAIN).is_err());
        assert_eq!(std::fs::read_to_string(&file).unwrap(), "{ torn");
        // There, but not a file that reads.
        std::fs::remove_file(&file).unwrap();
        std::fs::create_dir(&file).unwrap();
        assert_eq!((launched(root, &[]).0.as_str(), launched(root, &[]).2), (MAIN, 1));
    }

    fn library(ui: serde_json::Value) -> Library {
        let library = Library::in_memory().unwrap();
        library.set_setting("ui", &ui).unwrap();
        library
    }

    fn theme(library: &Library) -> serde_json::Value {
        library.setting("ui").unwrap().unwrap()["theme"].clone()
    }

    #[test]
    fn one_profile_shares_nothing_and_writes_nothing() {
        let folder = tempfile::tempdir().unwrap();
        let first = library(json!({ "theme": "dark" }));
        share_in(folder.path(), MAIN, &first).unwrap();
        share_out(folder.path(), MAIN, &first).unwrap();
        assert_eq!(std::fs::read_dir(folder.path()).unwrap().count(), 0);
    }

    #[test]
    fn the_first_profile_starts_what_is_shared_and_each_change_reaches_the_others() {
        let folder = tempfile::tempdir().unwrap();
        let root = folder.path();
        let mut profiles = Profiles::default();
        let id = profiles.add("Sam", DEFAULT_COLOR).unwrap().id.clone();
        std::fs::write(root.join(profiles::FILE), profiles.to_json().unwrap()).unwrap();
        let (first, other) = (library(json!({ "theme": "dark", "language": "fr" })), library(json!({})));

        // Another profile alone never starts the file.
        share_in(root, &id, &other).unwrap();
        share_out(root, &id, &other).unwrap();
        assert_eq!(shared_in(root).unwrap(), None);

        share_in(root, MAIN, &first).unwrap();
        share_in(root, &id, &other).unwrap();
        assert_eq!(theme(&other), json!("dark"));
        other.save_ui_settings(&json!({ "theme": "sepia", "language": "de" }), 1_000).unwrap();
        share_out(root, &id, &other).unwrap();
        share_in(root, MAIN, &first).unwrap();
        // The first library holds it all: an older version opens it as usual.
        assert_eq!(first.setting("ui").unwrap().unwrap(), json!({ "theme": "sepia", "language": "fr" }));

        let file = root.join(profile_share::FILE);
        std::fs::write(&file, "{ torn").unwrap();
        assert!(share_in(root, MAIN, &first).is_err() && share_out(root, MAIN, &first).is_err());
        assert_eq!((std::fs::read_to_string(&file).unwrap().as_str(), theme(&first)), ("{ torn", json!("sepia")));
    }

    #[test]
    fn a_locked_profile_answers_only_its_lock_screen() {
        for command in ["library", "playlist_tracks", "save_settings", "profile_add", "profile_code", "profile_edit"] {
            assert!(waits(true, command) && !waits(false, command), "{command}");
        }
        let handler = include_str!("lib.rs");
        for command in BEFORE_UNLOCK {
            assert!(!waits(true, command));
            // A name the app answers: one misspelt would lock the lock screen out.
            assert!(handler.contains(command), "{command}");
        }
    }

    #[test]
    fn wrong_codes_wait_longer_and_longer() {
        let seconds: Vec<u64> = [1, 4, 5, 6, 8, 11, 12, u32::MAX].iter().map(|wrong| pause_after(*wrong).as_secs()).collect();
        assert_eq!(seconds, [0, 0, 1, 2, 8, 60, 60, 60]);
    }

    #[test]
    fn a_profile_is_added_to_a_new_file() {
        let folder = tempfile::tempdir().unwrap();
        let profiles = change(folder.path(), |profiles| profiles.add("Sam", DEFAULT_COLOR).map(drop)).unwrap();
        assert_eq!(listed(folder.path()).0, profiles);
        assert!(change(folder.path(), |profiles| profiles.add("", DEFAULT_COLOR).map(drop)).is_err());
        assert_eq!(listed(folder.path()).0, profiles);
    }

    #[test]
    fn removing_a_profile_keeps_its_library_aside_and_deletes_its_own_folders() {
        let folder = tempfile::tempdir().unwrap();
        let (root, local) = (folder.path().join("data"), folder.path().join("local"));
        std::fs::create_dir_all(&root).unwrap();
        let mut profiles = Profiles::default();
        let sam = profiles.add("Sam", DEFAULT_COLOR).unwrap().id.clone();
        let robin = profiles.add("Robin", DEFAULT_COLOR).unwrap().id.clone();
        profiles.set_code(&robin, None, Some("1234")).unwrap();
        std::fs::write(root.join(profiles::FILE), profiles.to_json().unwrap()).unwrap();
        std::fs::write(root.join(profile_share::FILE), "{}").unwrap();
        for id in [&sam, &robin] {
            let paths = ProfilePaths::of(id, &root, &local, APP).unwrap();
            std::fs::create_dir_all(paths.web.as_ref().unwrap()).unwrap();
            std::fs::create_dir_all(&paths.data).unwrap();
            Library::open(&paths.library).unwrap();
        }
        let first_library = root.join("library.db");
        std::fs::write(&first_library, "the first one's").unwrap();

        // Never the first, nor the open one, nor without its code: nothing moves.
        assert!(remove(&root, &local, APP, &sam, MAIN, None).is_err());
        assert!(remove(&root, &local, APP, &sam, &sam, None).is_err());
        assert!(remove(&root, &local, APP, MAIN, &robin, Some("4321")).is_err());
        assert_eq!(listed(&root).0.profiles.len(), 3);
        assert!(!removed_folder(&root).exists());

        let (left, removal) = remove(&root, &local, APP, MAIN, &robin, Some("1234")).unwrap();
        assert_eq!((left.profiles.len(), removal.keychain, removal.drop_shared), (2, format!("{APP}.p.{robin}"), false));
        assert!(removed_folder(&root).join(format!("{robin}.db")).exists());
        assert!(!root.join("profiles").join(&robin).exists() && !local.join("profiles").join(&robin).exists());
        assert!(root.join("profiles").join(&sam).join("library.db").exists() && root.join(profile_share::FILE).exists());

        // The last other one: what was shared goes too.
        let (left, removal) = remove(&root, &local, APP, MAIN, &sam, None).unwrap();
        assert_eq!((left.profiles.len(), removal.drop_shared), (1, true));
        assert!(!root.join(profile_share::FILE).exists());
        assert_eq!(listed(&root).0.profiles.len(), 1);
        assert_eq!(std::fs::read_to_string(&first_library).unwrap(), "the first one's");
    }

    /// A key kept in a profile's keychain and missing from the list would outlive the removed profile.
    #[test]
    fn every_keychain_key_is_known() {
        let roots = [Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), Path::new(env!("CARGO_MANIFEST_DIR")).join("../crates/connectors/src")];
        let mut found = Vec::new();
        for root in &roots {
            for entry in std::fs::read_dir(root).unwrap().flatten() {
                let path = entry.path();
                if path.extension().is_none_or(|extension| extension != "rs") {
                    continue;
                }
                let text = std::fs::read_to_string(&path).unwrap();
                // What tests keep is theirs.
                let code = text.split("mod tests {").next().unwrap();
                let constant = |name: &str| -> Option<String> {
                    let wanted = format!("const {name}: &str = \"");
                    [code.to_string(), include_str!("secrets.rs").to_string()].iter().find_map(|text| text.split(&wanted).nth(1).map(|rest| rest.split('"').next().unwrap().to_string()))
                };
                for call in ["store.save(", "store.set(", "store.load(", "store.load::<String>("] {
                    for rest in code.split(call).skip(1) {
                        let argument = rest.split([',', ')']).next().unwrap().trim();
                        let key = if let Some(quoted) = argument.strip_prefix('"') {
                            quoted.trim_end_matches('"').to_string()
                        } else if argument.starts_with("&format!(\"{KEY}") && path.ends_with("devices.rs") {
                            // The first profile's paired devices.
                            continue;
                        } else if argument == "self.cfg.key" || argument == "key" {
                            // OAuth: its `key: "…"` below.
                            continue;
                        } else {
                            constant(argument).unwrap_or_else(|| panic!("{}: {argument}", path.display()))
                        };
                        found.push(key);
                    }
                }
                if code.contains("OAuthConfig {") {
                    for rest in code.split("key: \"").skip(1) {
                        found.push(rest.split('"').next().unwrap().to_string());
                    }
                }
            }
        }
        assert!(found.len() > 10, "{found:?}");
        let unknown: Vec<&String> = found.iter().filter(|key| !KNOWN_SECRET_KEYS.contains(&key.as_str())).collect();
        assert!(unknown.is_empty(), "add to KNOWN_SECRET_KEYS: {unknown:?}");
    }

    /// A window or a folder taken elsewhere would be the first profile's, whoever's is open.
    #[test]
    fn folders_and_web_windows_come_from_here_alone() {
        fn sources(folder: &Path, found: &mut Vec<PathBuf>) {
            for entry in std::fs::read_dir(folder).unwrap().flatten() {
                match entry.path() {
                    path if path.is_dir() => sources(&path, found),
                    path if path.extension().is_some_and(|extension| extension == "rs") => found.push(path),
                    _ => {}
                }
            }
        }
        let mut files = Vec::new();
        sources(&Path::new(env!("CARGO_MANIFEST_DIR")).join("src"), &mut files);
        assert!(files.len() > 50);
        let mut elsewhere = Vec::new();
        for file in files.iter().filter(|file| !file.ends_with("profile.rs")) {
            let text = std::fs::read_to_string(file).unwrap();
            for taken in ["app_data_dir()", "app_local_data_dir()", "WebviewWindowBuilder::new", "WebviewWindowBuilder::from_config", "WebviewBuilder::new"] {
                if text.contains(taken) {
                    elsewhere.push(format!("{}: {taken}", file.display()));
                }
            }
        }
        assert!(elsewhere.is_empty(), "use `profile` instead: {elsewhere:#?}");
    }
}
