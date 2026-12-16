//! Third-party plugins: local folders with a `plugin.json` and one script. Each runs isolated in its own QuickJS
//! runtime (no DOM, no network, no files), reaching the app only through `app` calls that the user's approved
//! permissions allow. Network goes through a gateway that keeps to approved hosts. Docs: docs/plugins.md.

pub mod discord_move;
pub mod icon;
pub mod manifest;
pub mod net;
pub mod perms;
pub mod quiz;
pub mod runtime;
pub mod storage;
pub mod theme;
pub mod verify;

pub use manifest::{API, Manifest};
pub use perms::{Kind, Permission, Route};
pub use runtime::{Call, Outbox, Running};
pub use theme::{Approvals, SafeStart, THEME_API, ThemeScript};
