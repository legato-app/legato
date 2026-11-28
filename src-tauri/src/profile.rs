//! This launch's profile (`music_core::profiles`): chosen once at start, before anything opens its folder. The one door
//! to the app's folders and web windows, so none is left on another profile's: a window made elsewhere would carry the
//! first profile's Google session (a test below reads the sources). Without a `profiles.json`, everything is where it
//! always was. Phones have the one profile and never read the file.

use crate::background;
use anyhow::Result;
use music_core::profiles::{self, Problem, ProfilePaths, Profiles};
use std::path::{Path, PathBuf};
use tauri::{AppHandle, Manager, WebviewUrl, WebviewWindowBuilder, Wry};

/// What this launch opened.
#[cfg_attr(mobile, allow(dead_code))]
struct Open {
    id: String,
    paths: ProfilePaths,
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

/// The profile a launch with these arguments opens: its id, where its data lives, what its file couldn't say.
fn pick(root: &Path, local: &Path, identifier: &str, arguments: &[String]) -> Result<(String, ProfilePaths, Vec<Problem>)> {
    let (profiles, problems) = if cfg!(mobile) { Profiles::read(None) } else { listed(root) };
    let id = profiles.launch(profiles::asked_by(arguments)).to_string();
    let paths = ProfilePaths::of(&id, root, local, identifier)?;
    Ok((id, paths, problems))
}

/// Chooses this launch's profile and makes its folder: first in `setup`, once the diagnostics log runs.
pub fn choose(app: &AppHandle, arguments: &[String]) -> Result<ProfilePaths> {
    let root = root(app)?;
    let local = app.path().app_local_data_dir().unwrap_or_else(|_| root.clone());
    let (id, paths, problems) = pick(&root, &local, &app.config().identifier, arguments)?;
    for problem in problems {
        crate::diag::warn("profiles", problem.what, &problem.detail);
    }
    std::fs::create_dir_all(&paths.data)?;
    app.manage(Open { id, paths: paths.clone() });
    Ok(paths)
}

/// Where the open profile's data lives. After `choose` only.
pub fn dirs(app: &AppHandle) -> ProfilePaths {
    app.state::<Open>().paths.clone()
}

/// The folder the open profile's web views keep their data in, when known.
pub fn web_data(app: &AppHandle) -> Option<PathBuf> {
    dirs(app).web.or_else(|| app.path().app_local_data_dir().ok().map(|local| local.join("EBWebView")))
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
    // Written beside, then put in place: a torn file would count as damaged for good.
    let part = root.join(format!("{}.part", profiles::FILE));
    std::fs::write(&part, profiles.to_json()?)?;
    std::fs::rename(&part, root.join(profiles::FILE))?;
    Ok(())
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

#[cfg(desktop)]
#[tauri::command]
pub async fn profile_switch(app: AppHandle, id: String) -> crate::CmdResult<()> {
    switch(&app, &id).map_err(crate::err)
}

#[cfg(test)]
mod tests {
    use super::*;
    use music_core::profiles::{DEFAULT_COLOR, MAIN};

    const APP: &str = "app.legato.desktop";

    fn launched(root: &Path, arguments: &[&str]) -> (String, ProfilePaths, usize) {
        let arguments: Vec<String> = ["legato"].iter().chain(arguments).map(|argument| argument.to_string()).collect();
        let (id, paths, problems) = pick(root, &root.join("local"), APP, &arguments).unwrap();
        (id, paths, problems.len())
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
