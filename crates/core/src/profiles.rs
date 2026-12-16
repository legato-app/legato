//! The profiles of one computer (plan-v2 "Profiles"): `profiles.json` beside the first library, where each profile's
//! data lives, and its optional 4-digit code. Pure: the shell reads and writes the file, opens the folders and names the
//! keychain. "Main" is the data already there, where it already is: no file needed, nothing moved.
//!
//! A file from a newer version is kept: keys and entries this one can't use go back as they came, and a file it can't
//! read whole is never written over.

use anyhow::{Context, Result, bail, ensure};
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use sha2::{Digest, Sha256};
use std::ffi::OsString;
use std::path::{Path, PathBuf};

use crate::random;

/// The file's name, in the app's data folder.
pub const FILE: &str = "profiles.json";
/// A launch's request for a profile: `--profile <id>` or `--profile=<id>`.
pub const ARGUMENT: &str = "--profile";
/// The first profile's id: today's data.
pub const MAIN: &str = "main";
/// The first profile's id in Sync Mode, the same on every computer: a snapshot that names no profile is its.
pub const MAIN_UID: &str = "main";
/// A new avatar's colour when none is picked: the app's sky blue.
pub const DEFAULT_COLOR: &str = "#7cb8ff";
const MAX_NAME: usize = 40;
/// Random bytes in a new profile's id (its folder and keychain names) and in its uid.
const ID_BYTES: usize = 8;
const UID_BYTES: usize = 16;

/// One person's profile, as `profiles.json` lists it.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Profile {
    /// `MAIN`, or 16 hex characters: safe in a folder's name and a keychain's.
    pub id: String,
    /// Who it is in Sync Mode: `MAIN_UID`, or 32 hex characters.
    #[serde(default)]
    pub uid: String,
    /// Empty: never named (the interface says its own word for the first profile). As the file says it, unchecked: shown
    /// as text only.
    #[serde(default)]
    pub name: String,
    /// The avatar's colour as the file says it, unchecked: put in a page through `shown_color` only.
    #[serde(default)]
    pub color: String,
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub code: Option<Code>,
    #[serde(flatten)]
    pub extra: Map<String, Value>,
}

impl Profile {
    /// The avatar's colour, safe to put in a page: `DEFAULT_COLOR` for anything but `#rrggbb`.
    pub fn shown_color(&self) -> &str {
        if is_color(&self.color) { &self.color } else { DEFAULT_COLOR }
    }
}

fn check_name(name: &str, may_be_empty: bool) -> Result<()> {
    ensure!((may_be_empty || !name.is_empty()) && name.chars().count() <= MAX_NAME, "A profile's name is 1 to {MAX_NAME} characters");
    Ok(())
}

fn is_color(text: &str) -> bool {
    text.strip_prefix('#').is_some_and(|digits| digits.len() == 6 && digits.bytes().all(|byte| byte.is_ascii_hexdigit()))
}

/// A 4-digit code as kept: salted and hashed. A lock against mistakes, not protection: ten thousand codes are tried in
/// no time by whoever reads the file.
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize)]
pub struct Code {
    pub salt: String,
    pub hash: String,
}

/// Something in the file this version couldn't use, for the diagnostics log: our words and at most an id, never a name.
#[derive(Debug, Clone, PartialEq)]
pub struct Problem {
    pub what: &'static str,
    pub detail: String,
}

/// A profile as the interface sees it: never its code.
#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ProfileView {
    pub id: String,
    /// Empty: the first profile, never named.
    pub name: String,
    /// `#rrggbb`, safe to put in the page.
    pub color: String,
    pub has_code: bool,
    pub open: bool,
}

/// The computer's profiles as the interface sees them.
#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct ProfilesView {
    pub profiles: Vec<ProfileView>,
    /// The file couldn't be read whole: nothing is added or changed.
    pub damaged: bool,
    /// The open profile waits for its code.
    pub locked: bool,
}

/// What `profiles.json` holds. The first profile is always there.
#[derive(Debug, Clone, PartialEq)]
pub struct Profiles {
    pub profiles: Vec<Profile>,
    /// The profile to open at the next launch (`set_last`). A `last` of another shape stays in `extra`, this at `MAIN`.
    last: String,
    /// Entries this version couldn't use, each with its place in the file's list: written back there, as they came.
    unread: Vec<(usize, Value)>,
    /// Keys beside `profiles` and `last`, written back as they came.
    extra: Map<String, Value>,
    /// The file couldn't be read whole: it stays as it is.
    damaged: bool,
}

impl Default for Profiles {
    /// No file: the first profile alone.
    fn default() -> Self {
        Self { profiles: vec![main_profile()], last: MAIN.into(), unread: Vec::new(), extra: Map::new(), damaged: false }
    }
}

fn main_profile() -> Profile {
    Profile { id: MAIN.into(), uid: MAIN_UID.into(), name: String::new(), color: DEFAULT_COLOR.into(), code: None, extra: Map::new() }
}

fn hex_of_length(text: &str, length: usize) -> bool {
    text.len() == length && text.bytes().all(|byte| matches!(byte, b'0'..=b'9' | b'a'..=b'f'))
}

/// Whether `id` may name a profile: what `Profiles::add` makes, or the first one's. Nothing else becomes a folder.
pub fn valid_id(id: &str) -> bool {
    id == MAIN || hex_of_length(id, 2 * ID_BYTES)
}

impl Profiles {
    /// The file's text (`None`: there is none), with what it couldn't use. Never fails: at worst the first profile alone.
    pub fn read(text: Option<&str>) -> (Self, Vec<Problem>) {
        let mut read = Self::default();
        let mut problems = Vec::new();
        let Some(text) = text else { return (read, problems) };
        let Ok(mut file) = serde_json::from_str::<Map<String, Value>>(text) else {
            read.damaged = true;
            problems.push(Problem { what: "profiles file not read", detail: String::new() });
            return (read, problems);
        };
        let Some(Value::Array(entries)) = file.remove("profiles") else {
            read.damaged = true;
            problems.push(Problem { what: "profiles file has no list", detail: String::new() });
            return (read, problems);
        };
        match file.remove("last") {
            Some(Value::String(last)) => read.last = last,
            // A newer version's own shape: back as it came.
            Some(other) => drop(file.insert("last".into(), other)),
            None => {}
        }
        read.extra = file;
        let mut listed: Vec<Profile> = Vec::new();
        for (place, entry) in entries.into_iter().enumerate() {
            let profile = Profile::deserialize(&entry).ok().filter(|profile| {
                let uid_fits = profile.id == MAIN || hex_of_length(&profile.uid, 2 * UID_BYTES);
                valid_id(&profile.id) && uid_fits && !listed.iter().any(|other| other.id == profile.id)
            });
            match profile {
                Some(mut profile) => {
                    if profile.id == MAIN {
                        profile.uid = MAIN_UID.into();
                    }
                    listed.push(profile);
                }
                None => {
                    let id = entry.get("id").and_then(Value::as_str).filter(|id| valid_id(id)).unwrap_or_default();
                    // The first profile's own entry: writing a plain one beside it would take its place.
                    read.damaged |= id == MAIN && !listed.iter().any(|other| other.id == MAIN);
                    problems.push(Problem { what: "a profile not read", detail: id.into() });
                    read.unread.push((place, entry));
                }
            }
        }
        if !listed.iter().any(|profile| profile.id == MAIN) {
            listed.insert(0, main_profile());
            read.unread.iter_mut().for_each(|(place, _)| *place += 1);
        }
        read.profiles = listed;
        (read, problems)
    }

    /// The file's new text. Refused for a file that wasn't read whole.
    pub fn to_json(&self) -> Result<String> {
        ensure!(!self.damaged, "profiles.json couldn't be read whole: left as it is");
        let mut file = self.extra.clone();
        let mut entries = Vec::new();
        for profile in &self.profiles {
            entries.push(serde_json::to_value(profile)?);
        }
        // In the order read, so each lands where it was.
        for (place, entry) in &self.unread {
            entries.insert((*place).min(entries.len()), entry.clone());
        }
        file.insert("profiles".into(), Value::Array(entries));
        file.entry("last").or_insert_with(|| self.last.clone().into());
        Ok(serde_json::to_string_pretty(&file)?)
    }

    /// For the interface, `open` the profile this run opened.
    pub fn view(&self, open: &str, locked: bool) -> ProfilesView {
        let seen = |profile: &Profile| ProfileView { id: profile.id.clone(), name: profile.name.clone(), color: profile.shown_color().into(), has_code: profile.code.is_some(), open: profile.id == open };
        ProfilesView { profiles: self.profiles.iter().map(seen).collect(), damaged: self.damaged, locked }
    }

    /// The file couldn't be read whole: nothing is added to it or written until it can be.
    pub fn is_damaged(&self) -> bool {
        self.damaged
    }

    /// The profile a launch opens: the one it asks for, else the last one; the first for one that isn't listed.
    pub fn launch(&self, asked: Option<&str>) -> &str {
        let wanted = asked.unwrap_or(&self.last);
        self.profiles.iter().map(|profile| profile.id.as_str()).find(|id| *id == wanted).unwrap_or(MAIN)
    }

    /// Keeps `id`, a listed profile, as the one to open next. A `last` this version couldn't read gives way: the pick
    /// is the user's.
    pub fn set_last(&mut self, id: &str) -> Result<()> {
        ensure!(self.profiles.iter().any(|profile| profile.id == id), "No such profile");
        self.extra.remove("last");
        self.last = id.into();
        Ok(())
    }

    fn listed(&mut self, id: &str) -> Result<&mut Profile> {
        ensure!(!self.damaged, "profiles.json couldn't be read whole: left as it is");
        self.profiles.iter_mut().find(|profile| profile.id == id).context("No such profile")
    }

    /// A listed profile's name and colour. The first one may go unnamed again.
    pub fn edit(&mut self, id: &str, name: &str, color: &str) -> Result<()> {
        let name = name.trim();
        check_name(name, id == MAIN)?;
        ensure!(is_color(color), "A profile's colour is #rrggbb");
        let profile = self.listed(id)?;
        profile.name = name.into();
        profile.color = color.into();
        Ok(())
    }

    /// Sets a listed profile's 4-digit code (None: takes it off). `current`: the code it has, asked before either.
    pub fn set_code(&mut self, id: &str, current: Option<&str>, code: Option<&str>) -> Result<()> {
        let profile = self.listed(id)?;
        if let Some(kept) = &profile.code {
            ensure!(current.is_some_and(|current| check_code(kept, current)), "Wrong code");
        }
        profile.code = code.map(hash_code).transpose()?;
        Ok(())
    }

    /// A new profile, with an id and uid of its own.
    pub fn add(&mut self, name: &str, color: &str) -> Result<&Profile> {
        ensure!(!self.damaged, "profiles.json couldn't be read whole: no profile added");
        let name = name.trim();
        check_name(name, false)?;
        ensure!(is_color(color), "A profile's colour is #rrggbb");
        let profile = Profile { id: random::hex(ID_BYTES), uid: random::hex(UID_BYTES), name: name.into(), color: color.into(), code: None, extra: Map::new() };
        self.profiles.push(profile);
        Ok(&self.profiles[self.profiles.len() - 1])
    }

    /// Takes a listed profile off the list, `code` its own when it has one. Never the first one, nor `open`, the one this
    /// run uses: its library and web views are in use. The next launch goes to the first profile if it was the last.
    pub fn remove(&mut self, id: &str, open: &str, code: Option<&str>) -> Result<Profile> {
        ensure!(id != MAIN, "The first profile is never removed");
        ensure!(id != open, "The open profile is never removed");
        let profile = self.listed(id)?;
        if let Some(kept) = &profile.code {
            ensure!(code.is_some_and(|code| check_code(kept, code)), "Wrong code");
        }
        let place = self.profiles.iter().position(|profile| profile.id == id).context("No such profile")?;
        if self.last == id {
            self.last = MAIN.into();
        }
        Ok(self.profiles.remove(place))
    }
}

/// What removing a profile deletes, once its library is copied. Only its own folders: never the app's own, the first
/// profile's or another's.
#[derive(Debug, Clone, PartialEq)]
pub struct Removal {
    /// Copied before anything goes.
    pub library: PathBuf,
    /// `profiles/<id>` in the data folder and in the local one: one on Linux.
    pub folders: Vec<PathBuf>,
    /// Its keychain service: each known key in it is cleared (a keychain can't be listed).
    pub keychain: String,
    /// No other profile left: `shared.json` would be laid over the first one's settings again, stale.
    pub drop_shared: bool,
}

impl Removal {
    /// For `id`, as `ProfilePaths::of` places it; `left`: the profiles listed once it is gone.
    pub fn of(id: &str, data_dir: &Path, local_data_dir: &Path, identifier: &str, left: usize) -> Result<Self> {
        ensure!(id != MAIN, "The first profile is never removed");
        let paths = ProfilePaths::of(id, data_dir, local_data_dir, identifier)?;
        let mut folders = vec![paths.data.clone()];
        let local = local_data_dir.join("profiles").join(id);
        if !folders.contains(&local) {
            folders.push(local);
        }
        Ok(Self { library: paths.library, folders, keychain: paths.keychain, drop_shared: left < 2 })
    }
}


/// The profile a launch's arguments (the program's name first) ask for. None when they carry a `legato:` link: a link's
/// text, which anyone may write, never picks whose data opens.
pub fn asked_by(arguments: &[String]) -> Option<&str> {
    let mut rest = arguments.iter().skip(1).map(String::as_str);
    if arguments.iter().any(|argument| argument.get(..7).is_some_and(|start| start.eq_ignore_ascii_case("legato:"))) {
        return None;
    }
    while let Some(argument) = rest.next() {
        match argument.strip_prefix(ARGUMENT) {
            Some("") => return rest.next(),
            Some(joined) if joined.starts_with('=') => return Some(&joined[1..]),
            _ => {}
        }
    }
    None
}

/// A launch's arguments without that request: what a restart on another profile starts with.
pub fn without_asking(arguments: Vec<OsString>) -> Vec<OsString> {
    let mut kept = Vec::new();
    let mut rest = arguments.into_iter();
    while let Some(argument) = rest.next() {
        match argument.to_str().and_then(|text| text.strip_prefix(ARGUMENT)) {
            Some("") => drop(rest.next()),
            Some(joined) if joined.starts_with('=') => {}
            _ => kept.push(argument),
        }
    }
    kept
}

/// Where one profile's own data lives. What every profile shares (the image cache, covers, the diagnostics log) stays
/// where it is today.
#[derive(Debug, Clone, PartialEq)]
pub struct ProfilePaths {
    /// Its folder: the library and its copies.
    pub data: PathBuf,
    pub library: PathBuf,
    pub plugins: PathBuf,
    /// Its web views' folder (cookies, so its Google session). None: the web view's own default, the first profile's.
    pub web: Option<PathBuf>,
    /// Its keychain service.
    pub keychain: String,
}

impl ProfilePaths {
    /// `data_dir` and `local_data_dir` are the app's two folders (one and the same on Linux), `identifier` its own.
    pub fn of(id: &str, data_dir: &Path, local_data_dir: &Path, identifier: &str) -> Result<Self> {
        if !valid_id(id) {
            bail!("Not a profile's id");
        }
        let main = id == MAIN;
        let own = |root: &Path| root.join("profiles").join(id);
        let data = if main { data_dir.to_path_buf() } else { own(data_dir) };
        Ok(Self {
            library: data.join("library.db"),
            plugins: data.join("plugins"),
            web: (!main).then(|| own(local_data_dir).join("webview")),
            keychain: if main { identifier.into() } else { format!("{identifier}.p.{id}") },
            data,
        })
    }
}

/// `code` salted and hashed, to keep: 4 digits, nothing else.
pub fn hash_code(code: &str) -> Result<Code> {
    ensure!(is_code(code), "A code is 4 digits");
    let salt = random::hex(16);
    let hash = hashed(&salt, code);
    Ok(Code { salt, hash })
}

/// Whether `code` is the one kept.
pub fn check_code(kept: &Code, code: &str) -> bool {
    is_code(code) && hashed(&kept.salt, code) == kept.hash
}

fn is_code(code: &str) -> bool {
    code.len() == 4 && code.bytes().all(|byte| byte.is_ascii_digit())
}

fn hashed(salt: &str, code: &str) -> String {
    Sha256::digest(format!("{salt}\n{code}").as_bytes()).iter().map(|byte| format!("{byte:02x}")).collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    const ID: &str = "0123456789abcdef";
    const UID: &str = "0123456789abcdef0123456789abcdef";

    fn read(file: &Value) -> (Profiles, Vec<Problem>) {
        Profiles::read(Some(&file.to_string()))
    }

    fn ids(profiles: &Profiles) -> Vec<&str> {
        profiles.profiles.iter().map(|profile| profile.id.as_str()).collect()
    }

    #[test]
    fn no_file_is_the_first_profile_alone() {
        let (profiles, problems) = Profiles::read(None);
        assert_eq!((ids(&profiles), profiles.last.as_str(), problems.len()), (vec![MAIN], MAIN, 0));
        assert!(!profiles.is_damaged());
        assert_eq!((profiles.profiles[0].uid.as_str(), profiles.profiles[0].name.as_str()), (MAIN_UID, ""));
        // Written and read again: the same.
        let (again, problems) = Profiles::read(Some(&profiles.to_json().unwrap()));
        assert_eq!((again, problems.len()), (profiles, 0));
    }

    #[test]
    fn a_damaged_file_gives_the_first_profile_and_is_never_written_over() {
        for damaged in ["", "{\"profiles\": [", "[1, 2]", "{\"last\": \"main\"}", "{\"profiles\": {\"Alex\": 1}}", "{\"profiles\": [{\"id\": \"main\", \"name\": 5}]}"] {
            let (mut profiles, problems) = Profiles::read(Some(damaged));
            assert_eq!(ids(&profiles), [MAIN], "{damaged}");
            assert_eq!(problems.len(), 1, "{damaged}");
            assert!(!format!("{problems:?}").contains("Alex"), "{problems:?}");
            assert!(profiles.is_damaged() && profiles.to_json().is_err(), "{damaged}");
            assert!(profiles.add("Sam", DEFAULT_COLOR).is_err(), "{damaged}");
        }
    }

    #[test]
    fn what_a_newer_version_wrote_goes_back_as_it_came() {
        let newer = json!({
            "version": 2,
            "last": ID,
            "profiles": [
                { "id": "main", "uid": "main", "name": "Alex", "color": "#112233", "picture": "a.png" },
                { "id": "a-newer-shape", "name": "Robin" },
                { "id": ID, "uid": UID, "name": "Sam", "color": "#445566", "code": { "salt": "00", "hash": "ff" } },
                "a bare word"
            ]
        });
        let (profiles, problems) = read(&newer);
        assert_eq!((ids(&profiles), profiles.last.as_str()), (vec![MAIN, ID], ID));
        assert_eq!(problems, vec![Problem { what: "a profile not read", detail: String::new() }; 2]);
        let written: Value = serde_json::from_str(&profiles.to_json().unwrap()).unwrap();
        assert_eq!(written, newer);
        // A list without the first profile gains it at the head, the rest in order after it.
        let (profiles, _) = read(&json!({ "profiles": ["a bare word", { "id": ID, "uid": UID }] }));
        let written: Value = serde_json::from_str(&profiles.to_json().unwrap()).unwrap();
        let places: Vec<&Value> = written["profiles"].as_array().unwrap().iter().collect();
        assert_eq!((places[0]["id"].as_str(), places[1].as_str(), places[2]["id"].as_str()), (Some(MAIN), Some("a bare word"), Some(ID)));
    }

    #[test]
    fn only_a_real_colour_is_shown() {
        let (profiles, _) = read(&json!({ "profiles": [{ "id": "main", "color": "#A1b2C3" }, { "id": ID, "uid": UID, "color": "red; } body {" }] }));
        let shown: Vec<&str> = profiles.profiles.iter().map(Profile::shown_color).collect();
        assert_eq!(shown, ["#A1b2C3", DEFAULT_COLOR]);
        // Kept as it came all the same.
        assert!(profiles.to_json().unwrap().contains("red; } body {"));
    }

    #[test]
    fn a_last_that_isnt_text_stays_until_a_profile_is_picked() {
        let newer = json!({ "profiles": [{ "id": "main" }], "last": { "id": ID, "since": 3 } });
        let (mut profiles, problems) = read(&newer);
        assert_eq!((profiles.launch(None), problems.len()), (MAIN, 0));
        profiles.add("Sam", DEFAULT_COLOR).unwrap();
        let written = |profiles: &Profiles| serde_json::from_str::<Value>(&profiles.to_json().unwrap()).unwrap()["last"].clone();
        assert_eq!(written(&profiles), newer["last"]);
        assert!(profiles.set_last(ID).is_err());
        assert_eq!(written(&profiles), newer["last"]);
        profiles.set_last(MAIN).unwrap();
        assert_eq!(written(&profiles), json!(MAIN));
    }

    #[test]
    fn an_entry_with_an_unsafe_id_or_no_uid_is_not_a_profile() {
        for id in ["../x", "..", "a/b", "con", "MAIN", "0123456789ABCDEF", "0123456789abcdef0", ""] {
            assert!(!valid_id(id), "{id}");
            let (profiles, problems) = read(&json!({ "profiles": [{ "id": id, "uid": UID }] }));
            assert_eq!((ids(&profiles), problems[0].detail.as_str()), (vec![MAIN], ""), "{id}");
            assert!(ProfilePaths::of(id, Path::new("/data"), Path::new("/local"), "app").is_err(), "{id}");
        }
        for uid in ["", "main", "../../0123456789abcdef0123456789"] {
            let (profiles, problems) = read(&json!({ "profiles": [{ "id": ID, "uid": uid }] }));
            assert_eq!((ids(&profiles), problems[0].detail.as_str()), (vec![MAIN], ID), "{uid}");
        }
        // Twice the same: the first one.
        let (profiles, problems) = read(&json!({ "profiles": [{ "id": ID, "uid": UID, "name": "Sam" }, { "id": ID, "uid": UID }] }));
        assert_eq!((ids(&profiles), profiles.profiles[1].name.as_str(), problems.len()), (vec![MAIN, ID], "Sam", 1));
        // The first profile keeps its own uid, whatever the file says.
        let (profiles, _) = read(&json!({ "profiles": [{ "id": "main", "uid": UID }] }));
        assert_eq!(profiles.profiles[0].uid, MAIN_UID);
    }

    #[test]
    fn a_new_profile_has_names_of_its_own() {
        let mut profiles = Profiles::default();
        let first = profiles.add("  Sam  ", "#A1b2C3").unwrap().clone();
        let second = profiles.add("Sam", DEFAULT_COLOR).unwrap().clone();
        assert_eq!(first.name, "Sam");
        assert!(valid_id(&first.id) && first.id != MAIN && first.id != second.id && first.uid != second.uid);
        let (again, problems) = Profiles::read(Some(&profiles.to_json().unwrap()));
        assert_eq!((again, problems.len()), (profiles.clone(), 0));
        for (name, color) in [("", DEFAULT_COLOR), ("   ", DEFAULT_COLOR), (&"n".repeat(MAX_NAME + 1), DEFAULT_COLOR), ("Sam", "red"), ("Sam", "#12345"), ("Sam", "#12345g")] {
            assert!(profiles.add(name, color).is_err(), "{name:?} {color}");
        }
        assert!(profiles.add(&"é".repeat(MAX_NAME), DEFAULT_COLOR).is_ok());
    }

    #[test]
    fn a_launch_takes_what_it_asks_then_the_last_then_the_first() {
        let mut profiles = Profiles::default();
        let other = profiles.add("Sam", DEFAULT_COLOR).unwrap().id.clone();
        assert_eq!(profiles.launch(None), MAIN);
        assert_eq!(profiles.launch(Some(&other)), other);
        profiles.last = other.clone();
        assert_eq!(profiles.launch(None), other);
        assert_eq!(profiles.launch(Some(MAIN)), MAIN);
        // Not listed, asked or last: the first.
        assert_eq!(profiles.launch(Some(ID)), MAIN);
        profiles.last = ID.into();
        assert_eq!(profiles.launch(None), MAIN);
        assert_eq!(Profiles::read(Some("torn")).0.launch(Some(&other)), MAIN);
    }

    #[test]
    fn a_launchs_request_is_read_and_taken_out() {
        let arguments = |list: &[&str]| list.iter().map(|argument| argument.to_string()).collect::<Vec<_>>();
        for (given, asked) in [
            (&["app", "--profile", ID][..], Some(ID)),
            (&["app", "--other", "--profile=main"], Some("main")),
            (&["app", "--profile"], None),
            (&["app", "--profiles", ID], None),
            (&["app", ID], None),
            (&["--profile"], None),
            (&["app", "LEGATO://playlist/x", "--profile", ID], None),
            (&["app", "--profile", ID, "legato://x"], None),
        ] {
            assert_eq!(asked_by(&arguments(given)), asked, "{given:?}");
        }
        let kept = |list: &[&str]| without_asking(list.iter().map(OsString::from).collect());
        assert_eq!(kept(&["app", "--profile", ID, "--keep"]), ["app", "--keep"]);
        assert_eq!(kept(&["app", "--profile=main", "--profiles", "--keep"]), ["app", "--profiles", "--keep"]);
        assert_eq!(kept(&["app", "--profile"]), ["app"]);
    }

    #[test]
    fn the_first_profiles_data_stays_where_it_is() {
        let (data, local) = (Path::new("/data/app.legato.desktop"), Path::new("/local/app.legato.desktop"));
        let main = ProfilePaths::of(MAIN, data, local, "app.legato.desktop").unwrap();
        assert_eq!(
            main,
            ProfilePaths { data: data.into(), library: data.join("library.db"), plugins: data.join("plugins"), web: None, keychain: "app.legato.desktop".into() }
        );
        let other = ProfilePaths::of(ID, data, local, "app.legato.desktop").unwrap();
        assert_eq!(other.data, data.join("profiles").join(ID));
        assert_eq!(other.web, Some(local.join("profiles").join(ID).join("webview")));
        assert_eq!(other.keychain, format!("app.legato.desktop.p.{ID}"));
    }

    #[test]
    fn no_two_profiles_share_a_folder_even_where_both_app_folders_are_one() {
        // Linux: the data and local data folders are the same.
        let data = Path::new("/home/me/.local/share/app.legato.desktop");
        let of = |id: &str| ProfilePaths::of(id, data, data, "app.legato.desktop").unwrap();
        let (main, one, two) = (of(MAIN), of(ID), of("fedcba9876543210"));
        let mains_own = [main.library.clone(), main.plugins.clone(), data.join("covers"), data.join("EBWebView")];
        let owns = |paths: &ProfilePaths| [paths.data.clone(), paths.library.clone(), paths.plugins.clone(), paths.web.clone().unwrap()];
        for path in owns(&one) {
            assert!(path.starts_with(&one.data), "{path:?}");
            assert!(!mains_own.iter().any(|main| path.starts_with(main) || main.starts_with(&path)), "{path:?}");
            assert!(!owns(&two).iter().any(|other| path.starts_with(other) || other.starts_with(&path)), "{path:?}");
        }
        assert_ne!(one.keychain, two.keychain);
        assert_ne!(one.keychain, main.keychain);
    }

    #[test]
    fn a_profile_is_renamed_and_its_code_asks_for_the_one_it_has() {
        let mut profiles = Profiles::default();
        let id = profiles.add("Sam", DEFAULT_COLOR).unwrap().id.clone();
        profiles.edit(&id, " Robin ", "#112233").unwrap();
        profiles.edit(MAIN, "", DEFAULT_COLOR).unwrap();
        assert_eq!((profiles.profiles[1].name.as_str(), profiles.profiles[1].color.as_str()), ("Robin", "#112233"));
        assert!(profiles.edit(&id, "", DEFAULT_COLOR).is_err() && profiles.edit(&id, "Robin", "red").is_err() && profiles.edit(ID, "Robin", DEFAULT_COLOR).is_err());

        profiles.set_code(&id, None, Some("1234")).unwrap();
        assert!(profiles.set_code(&id, None, None).is_err() && profiles.set_code(&id, Some("4321"), Some("0000")).is_err());
        assert!(check_code(profiles.profiles[1].code.as_ref().unwrap(), "1234"));
        assert!(profiles.set_code(&id, Some("1234"), Some("12")).is_err());
        profiles.set_code(&id, Some("1234"), None).unwrap();
        assert_eq!(profiles.profiles[1].code, None);
        assert!(Profiles::read(Some("torn")).0.edit(MAIN, "Sam", DEFAULT_COLOR).is_err());
    }

    #[test]
    fn a_code_is_four_digits_salted() {
        let kept = hash_code("0042").unwrap();
        assert!(check_code(&kept, "0042"));
        assert!(!check_code(&kept, "0043") && !check_code(&kept, "42") && !check_code(&kept, ""));
        assert!(!kept.hash.contains("0042"));
        assert_ne!(hash_code("0042").unwrap(), kept, "a salt of its own");
        for bad in ["", "123", "12345", "12a4", " 123", "١٢٣٤"] {
            assert!(hash_code(bad).is_err(), "{bad:?}");
        }
    }

    #[test]
    fn a_profile_is_removed_but_never_the_first_nor_the_open_one() {
        let mut profiles = Profiles::default();
        let (sam, robin) = (profiles.add("Sam", DEFAULT_COLOR).unwrap().id.clone(), profiles.add("Robin", DEFAULT_COLOR).unwrap().id.clone());
        profiles.set_code(&robin, None, Some("1234")).unwrap();
        profiles.set_last(&sam).unwrap();
        assert!(profiles.remove(MAIN, &sam, None).is_err() && profiles.remove(&sam, &sam, None).is_err() && profiles.remove(ID, MAIN, None).is_err());
        // Its own code first.
        assert!(profiles.remove(&robin, MAIN, None).is_err() && profiles.remove(&robin, MAIN, Some("4321")).is_err());
        assert_eq!(profiles.remove(&robin, MAIN, Some("1234")).unwrap().name, "Robin");
        assert_eq!(profiles.remove(&sam, MAIN, None).unwrap().name, "Sam");
        assert_eq!((ids(&profiles), profiles.launch(None)), (vec![MAIN], MAIN));
        let (again, _) = Profiles::read(Some(&profiles.to_json().unwrap()));
        assert_eq!(again, profiles);
        assert!(Profiles::read(Some("torn")).0.remove(ID, MAIN, None).is_err());
    }

    #[test]
    fn a_removal_deletes_the_profiles_own_folders_only() {
        let (data, local) = (Path::new("/data/app"), Path::new("/local/app"));
        let removal = Removal::of(ID, data, local, "app", 2).unwrap();
        assert_eq!(removal.folders, [data.join("profiles").join(ID), local.join("profiles").join(ID)]);
        assert_eq!((removal.library, removal.keychain.as_str(), removal.drop_shared), (data.join("profiles").join(ID).join("library.db"), "app.p.0123456789abcdef", false));
        // Linux: the two folders are one.
        let removal = Removal::of(ID, data, data, "app", 1).unwrap();
        assert_eq!((removal.folders, removal.drop_shared), (vec![data.join("profiles").join(ID)], true));
        for id in [MAIN, "..", "../x", ""] {
            assert!(Removal::of(id, data, local, "app", 1).is_err(), "{id}");
        }
    }
}
