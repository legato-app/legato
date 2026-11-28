//! What a plugin may do. Every call from a plugin names a method; each method needs one permission (or none: its own
//! storage, its log, its timers). Checked in Rust before anything happens. Never available: secrets, files, other
//! plugins' data, raw app commands. A theme's code runs the same way with tables of its own (`Kind::Theme`).

use anyhow::{Result, bail, ensure};
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Eq, Hash, Serialize)]
#[serde(rename_all = "camelCase", tag = "kind", content = "host")]
pub enum Permission {
    /// What plays, play / pause, position; player events.
    PlayerRead,
    /// Play, pause, skip, seek, volume, play songs.
    PlayerControl,
    /// Songs and playlists in the library.
    LibraryRead,
    /// Make playlists, add songs to them.
    LibraryWrite,
    /// Menu items, a panel, notifications.
    Ui,
    /// Restyle the whole interface (CSS).
    UiStyle,
    /// Read and change the Live Editor's settings.
    Editor,
    /// A look for the visualizer: the music's levels in, a drawing out.
    Visualizer,
    /// Show what plays on the user's Discord profile (API 2).
    DiscordPresence,
    /// See the play queue (API 2).
    PlayerQueue,
    /// See what was listened to and when (API 2).
    HistoryRead,
    /// HTTPS requests to this host only, through the app.
    Network(String),
    /// The timed lyrics of what plays: a theme's only, so far.
    LyricsRead,
}

/// Whose code runs: each kind has its own methods and events.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Plugin,
    Theme,
}

/// Host names a plugin may ask for: plain DNS names, no IPs, no wildcards, no local names.
fn host_ok(h: &str) -> bool {
    let labels: Vec<&str> = h.split('.').collect();
    h.len() <= 253
        && labels.len() >= 2
        && labels.iter().all(|l| !l.is_empty() && l.len() <= 63 && l.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-') && !l.starts_with('-') && !l.ends_with('-'))
        && !labels.last().unwrap().bytes().all(|b| b.is_ascii_digit())
        && !["localhost", "local", "internal", "lan", "home"].contains(labels.last().unwrap())
}

impl Permission {
    pub fn parse(s: &str) -> Result<Self> {
        Ok(match s {
            "player:read" => Self::PlayerRead,
            "player:control" => Self::PlayerControl,
            "library:read" => Self::LibraryRead,
            "library:write" => Self::LibraryWrite,
            "ui" => Self::Ui,
            "ui:style" => Self::UiStyle,
            "editor" => Self::Editor,
            "visualizer" => Self::Visualizer,
            "discord:presence" => Self::DiscordPresence,
            "player:queue" => Self::PlayerQueue,
            "history:read" => Self::HistoryRead,
            "lyrics:read" => Self::LyricsRead,
            _ => match s.strip_prefix("network:") {
                Some(h) => {
                    ensure!(host_ok(h), "Not a host name a plugin can ask for: {h}");
                    Self::Network(h.to_string())
                }
                None => bail!("Unknown permission: {s}"),
            },
        })
    }

    /// May a plugin's manifest ask for it?
    pub fn for_plugins(&self) -> bool {
        !matches!(self, Self::LyricsRead)
    }

    /// May a theme's script ask for it? What plays and its controls, nothing that holds or leaves with the user's things.
    pub fn for_themes(&self) -> bool {
        matches!(self, Self::PlayerRead | Self::PlayerQueue | Self::PlayerControl | Self::Visualizer | Self::LyricsRead)
    }

    /// The first plugin API that has it: an older manifest can't ask for it.
    pub fn since_api(&self) -> u32 {
        match self {
            Self::DiscordPresence | Self::PlayerQueue | Self::HistoryRead => 2,
            _ => 1,
        }
    }

    pub fn as_string(&self) -> String {
        match self {
            Self::PlayerRead => "player:read".into(),
            Self::PlayerControl => "player:control".into(),
            Self::LibraryRead => "library:read".into(),
            Self::LibraryWrite => "library:write".into(),
            Self::Ui => "ui".into(),
            Self::UiStyle => "ui:style".into(),
            Self::Editor => "editor".into(),
            Self::Visualizer => "visualizer".into(),
            Self::DiscordPresence => "discord:presence".into(),
            Self::PlayerQueue => "player:queue".into(),
            Self::HistoryRead => "history:read".into(),
            Self::Network(h) => format!("network:{h}"),
            Self::LyricsRead => "lyrics:read".into(),
        }
    }
}

/// The permissions in `wanted` the user hasn't approved yet (`granted`), as the manifest writes them: what an install
/// or an update points out. Another network host is another permission; dropped ones don't count.
pub fn added(granted: &[String], wanted: &[String]) -> Vec<String> {
    wanted.iter().filter(|permission| !granted.contains(permission)).cloned().collect()
}

/// Who handles a call: the plugin's own thread, the app's Rust side, or the interface.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Route {
    Shell,
    Ui,
    /// The interface takes it and nothing comes back: the visualizer's drawings, many a second.
    UiNote,
}

/// Methods a plugin can call, the permission each needs (None = its own things), and where it goes.
pub const METHODS: &[(&str, Option<&str>, Route)] = &[
    ("log", None, Route::Shell),
    ("storage.get", None, Route::Shell),
    ("storage.set", None, Route::Shell),
    ("storage.remove", None, Route::Shell),
    ("storage.keys", None, Route::Shell),
    ("player.state", Some("player:read"), Route::Ui),
    ("player.queue", Some("player:queue"), Route::Ui),
    ("player.enqueue", Some("player:control"), Route::Ui),
    ("player.play", Some("player:control"), Route::Ui),
    ("player.pause", Some("player:control"), Route::Ui),
    ("player.toggle", Some("player:control"), Route::Ui),
    ("player.next", Some("player:control"), Route::Ui),
    ("player.previous", Some("player:control"), Route::Ui),
    ("player.seek", Some("player:control"), Route::Ui),
    ("player.volume", Some("player:control"), Route::Ui),
    ("player.playTracks", Some("player:control"), Route::Ui),
    ("library.tracks", Some("library:read"), Route::Shell),
    ("library.playlists", Some("library:read"), Route::Shell),
    ("library.playlist", Some("library:read"), Route::Shell),
    ("library.search", Some("library:read"), Route::Shell),
    ("history.recent", Some("history:read"), Route::Shell),
    ("playlists.create", Some("library:write"), Route::Ui),
    ("playlists.add", Some("library:write"), Route::Ui),
    ("ui.notify", Some("ui"), Route::Ui),
    ("ui.addCommand", Some("ui"), Route::Ui),
    ("ui.removeCommand", Some("ui"), Route::Ui),
    ("ui.setPanel", Some("ui"), Route::Ui),
    ("ui.setStyle", Some("ui:style"), Route::Ui),
    ("editor.get", Some("editor"), Route::Ui),
    ("editor.set", Some("editor"), Route::Ui),
    ("visualizer.register", Some("visualizer"), Route::Ui),
    ("visualizer.draw", Some("visualizer"), Route::UiNote),
    ("net.fetch", Some("network"), Route::Shell),
    ("discord.set", Some("discord:presence"), Route::Shell),
    ("discord.clear", Some("discord:presence"), Route::Shell),
    ("discord.status", Some("discord:presence"), Route::Shell),
];

/// Events a plugin may receive, and the permission each needs.
pub const EVENTS: &[(&str, &str)] = &[("track", "player:read"), ("playing", "player:read"), ("ended", "player:read"), ("seek", "player:read"), ("volume", "player:read"), ("queue", "player:queue"), ("command", "ui"), ("panel", "ui"), ("visualizer", "visualizer")];

/// All a theme's code can call: its own things, what plays, and how the app looks. Nothing else exists for it.
pub const THEME_METHODS: &[(&str, Option<&str>, Route)] = &[
    ("log", None, Route::Shell),
    ("storage.get", None, Route::Shell),
    ("storage.set", None, Route::Shell),
    ("storage.remove", None, Route::Shell),
    ("storage.keys", None, Route::Shell),
    ("player.state", Some("player:read"), Route::Ui),
    ("player.queue", Some("player:queue"), Route::Ui),
    ("theme.style", None, Route::Ui),
    ("theme.vars", None, Route::UiNote),
    ("theme.classes", None, Route::Ui),
    ("theme.layout", None, Route::Ui),
    ("theme.slot", None, Route::Ui),
    ("theme.navigate", None, Route::Ui),
    // Which permission: the action's own (`THEME_ACTIONS`).
    ("theme.action", None, Route::Ui),
];

/// What `theme.action` can do, and the permission each needs.
pub const THEME_ACTIONS: &[(&str, Option<&str>)] = &[
    ("search", None),
    ("sidebar", None),
    ("nowPlaying", None),
    ("play", Some("player:control")),
    ("pause", Some("player:control")),
    ("toggle", Some("player:control")),
    ("next", Some("player:control")),
    ("previous", Some("player:control")),
];

/// Events a theme's code may receive; those about the app's own window need no permission.
pub const THEME_EVENTS: &[(&str, Option<&str>)] = &[
    ("state", Some("player:read")),
    ("position", Some("player:read")),
    ("queue", Some("player:queue")),
    ("visualizer", Some("visualizer")),
    ("lyrics", Some("lyrics:read")),
    ("page", None),
    ("window", None),
    ("scheme", None),
];

/// Is the permission `need` names among those `granted`? None: nothing is needed.
fn holds(granted: &[Permission], need: Option<&str>) -> Result<(), String> {
    let Some(need) = need else { return Ok(()) };
    let permission = Permission::parse(need).expect("known permission");
    if granted.contains(&permission) { Ok(()) } else { Err(format!("Permission needed: {need}")) }
}

/// May a theme's code with `granted` call `method` with `args`? Where does the call go?
fn check_theme(granted: &[Permission], method: &str, args: &serde_json::Value) -> Result<Route, String> {
    let Some((_, need, route)) = THEME_METHODS.iter().find(|(name, _, _)| *name == method) else { return Err(format!("Unknown method: {method}")) };
    holds(granted, *need)?;
    if method == "theme.action" {
        let action = args.get("id").and_then(|id| id.as_str()).unwrap_or_default();
        let Some((_, need)) = THEME_ACTIONS.iter().find(|(name, _)| *name == action) else { return Err(format!("Unknown action: {action}")) };
        holds(granted, *need)?;
    }
    Ok(*route)
}

impl Kind {
    /// May code of this kind, with `granted`, call `method` with `args`? Where does the call go?
    pub fn check(self, granted: &[Permission], method: &str, args: &serde_json::Value) -> Result<Route, String> {
        match self {
            Self::Plugin => check(granted, method, args),
            Self::Theme => check_theme(granted, method, args),
        }
    }

    /// May code of this kind, with `granted`, receive `event`?
    pub fn may_receive(self, granted: &[Permission], event: &str) -> bool {
        match self {
            Self::Plugin => may_receive(granted, event),
            Self::Theme => THEME_EVENTS.iter().find(|(name, _)| *name == event).is_some_and(|(_, need)| holds(granted, *need).is_ok()),
        }
    }
}

/// May a plugin with `granted` call `method` with `args`? Where does the call go?
pub fn check(granted: &[Permission], method: &str, args: &serde_json::Value) -> Result<Route, String> {
    let Some((_, need, route)) = METHODS.iter().find(|(m, _, _)| *m == method) else { return Err(format!("Unknown method: {method}")) };
    match need {
        None => {}
        Some("network") => {
            let url = args.get("url").and_then(|u| u.as_str()).unwrap_or_default();
            let host = crate::net::https_host(url).ok_or_else(|| "net.fetch: only https:// links".to_string())?;
            if !granted.contains(&Permission::Network(host.clone())) {
                return Err(format!("Permission needed: network:{host}"));
            }
        }
        Some(p) => {
            let p = Permission::parse(p).expect("known permission");
            if !granted.contains(&p) {
                return Err(format!("Permission needed: {}", p.as_string()));
            }
        }
    }
    Ok(*route)
}

/// May a plugin with `granted` receive `event`?
pub fn may_receive(granted: &[Permission], event: &str) -> bool {
    EVENTS.iter().find(|(e, _)| *e == event).is_some_and(|(_, p)| granted.contains(&Permission::parse(p).expect("known permission")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn only_new_permissions_count_as_added() {
        let list = |names: &[&str]| names.iter().map(|name| name.to_string()).collect::<Vec<_>>();
        let granted = list(&["ui", "network:api.example.com", "player:read"]);
        assert_eq!(added(&granted, &list(&["ui", "network:other.example.com", "editor"])), list(&["network:other.example.com", "editor"]));
        // Fewer than approved: nothing to ask about.
        assert!(added(&granted, &list(&["ui"])).is_empty());
        assert_eq!(added(&[], &list(&["ui"])), list(&["ui"]));
    }

    #[test]
    fn permissions_and_hosts() {
        assert_eq!(Permission::parse("network:api.example.com").unwrap(), Permission::Network("api.example.com".into()));
        for bad in ["network:localhost", "network:192.168.1.2", "network:*.example.com", "network:example", "network:printer.local", "network:Example.com", "files"] {
            assert!(Permission::parse(bad).is_err(), "{bad}");
        }
        for p in ["player:read", "player:control", "library:read", "library:write", "ui", "ui:style", "editor", "visualizer", "network:a.b", "lyrics:read"] {
            assert_eq!(Permission::parse(p).unwrap().as_string(), p);
        }
    }

    /// Everything there is to grant, to show that granting it all opens nothing more.
    fn everything() -> Vec<Permission> {
        ["player:read", "player:control", "player:queue", "library:read", "library:write", "history:read", "ui", "ui:style", "editor", "visualizer", "discord:presence", "lyrics:read", "network:api.example.com"].map(|name| Permission::parse(name).unwrap()).to_vec()
    }

    #[test]
    fn a_themes_code_calls_only_what_its_table_holds() {
        let args = json!({ "url": "https://api.example.com/", "id": "search" });
        let theirs = |method: &str| THEME_METHODS.iter().any(|(name, _, _)| *name == method);
        for (method, _, _) in METHODS.iter().filter(|(method, _, _)| !theirs(method)) {
            assert_eq!(Kind::Theme.check(&everything(), method, &args), Err(format!("Unknown method: {method}")));
        }
        for method in ["secrets.get", "files.read", "invoke", "net.fetch", "library.tracks", "history.recent", "editor.set", "player.next", "ui.setStyle"] {
            assert!(Kind::Theme.check(&everything(), method, &args).is_err(), "{method}");
        }
        // And a plugin has none of a theme's.
        for (method, _, _) in THEME_METHODS.iter().filter(|(method, _, _)| method.starts_with("theme.")) {
            assert!(Kind::Plugin.check(&everything(), method, &args).is_err(), "{method}");
        }
        assert_eq!(Kind::Theme.check(&[], "theme.style", &json!({})), Ok(Route::Ui));
        assert_eq!(Kind::Theme.check(&[], "theme.vars", &json!({})), Ok(Route::UiNote));
        assert_eq!(Kind::Theme.check(&[], "storage.set", &json!({})), Ok(Route::Shell));
        assert!(Kind::Theme.check(&[], "player.state", &json!({})).unwrap_err().contains("player:read"));
        assert_eq!(Kind::Theme.check(&[Permission::PlayerQueue], "player.queue", &json!({})), Ok(Route::Ui));
    }

    #[test]
    fn a_themes_action_needs_its_own_permission() {
        let action = |granted: &[Permission], id: &str| Kind::Theme.check(granted, "theme.action", &json!({ "id": id }));
        assert_eq!(action(&[], "nowPlaying"), Ok(Route::Ui));
        assert!(action(&[], "next").unwrap_err().contains("player:control"));
        assert_eq!(action(&[Permission::PlayerControl], "next"), Ok(Route::Ui));
        assert!(action(&everything(), "quit").unwrap_err().contains("Unknown action"));
        assert!(Kind::Theme.check(&everything(), "theme.action", &json!({})).is_err());
    }

    #[test]
    fn a_themes_events_need_their_permission() {
        for open in ["page", "window", "scheme"] {
            assert!(Kind::Theme.may_receive(&[], open), "{open}");
        }
        for (event, need) in [("state", "player:read"), ("position", "player:read"), ("queue", "player:queue"), ("visualizer", "visualizer"), ("lyrics", "lyrics:read")] {
            assert!(!Kind::Theme.may_receive(&[], event), "{event}");
            assert!(Kind::Theme.may_receive(&[Permission::parse(need).unwrap()], event), "{event}");
        }
        // A plugin's events are not a theme's, nor the other way round.
        assert!(!Kind::Theme.may_receive(&everything(), "command") && !Kind::Plugin.may_receive(&everything(), "lyrics"));
    }

    #[test]
    fn calls_need_their_permission() {
        let granted = [Permission::PlayerRead, Permission::Network("api.example.com".into())];
        assert_eq!(check(&granted, "player.state", &json!({})), Ok(Route::Ui));
        assert!(check(&granted, "player.next", &json!({})).unwrap_err().contains("player:control"));
        assert_eq!(check(&granted, "storage.set", &json!({})), Ok(Route::Shell));
        assert_eq!(check(&granted, "net.fetch", &json!({ "url": "https://api.example.com/v1?q=1" })), Ok(Route::Shell));
        assert!(check(&granted, "net.fetch", &json!({ "url": "https://evil.example.org/" })).is_err());
        assert!(check(&granted, "net.fetch", &json!({ "url": "http://api.example.com/" })).is_err());
        assert!(check(&granted, "secrets.get", &json!({})).is_err());
        assert!(may_receive(&granted, "track"));
        assert!(!may_receive(&granted, "command"));
        assert!(check(&granted, "visualizer.draw", &json!({})).unwrap_err().contains("visualizer"));
        assert_eq!(check(&[Permission::Visualizer], "visualizer.draw", &json!({})), Ok(Route::UiNote));
        assert!(may_receive(&[Permission::Visualizer], "visualizer"));
        assert!(!may_receive(&granted, "visualizer"));
    }
}
