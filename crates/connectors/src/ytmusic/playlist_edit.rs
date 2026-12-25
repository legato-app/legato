//! A YouTube Music playlist's own details: name, description, who sees it.

use super::YouTubeMusic;
use anyhow::{Result, bail};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmPrivacy")]
pub enum Privacy {
    Public,
    Unlisted,
    Private,
}

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmPlaylistDetails")]
pub struct PlaylistDetails {
    pub name: String,
    pub description: String,
    pub privacy: Privacy,
    /// False: another account's, nothing can be changed.
    pub owned: bool,
}

/// Only what changes; None: left as it is.
#[derive(Debug, Clone, Default, PartialEq, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase", default)]
#[ts(export, optional_fields = nullable, rename = "YtmPlaylistChange")]
pub struct PlaylistChange {
    pub name: Option<String>,
    pub description: Option<String>,
    pub privacy: Option<Privacy>,
}

impl PlaylistChange {
    /// Within what YouTube takes: a name of 1 to 150 characters without `<` or `>`, a description of 5000.
    pub fn valid(&self) -> bool {
        let name = self.name.as_deref().is_none_or(|name| !name.trim().is_empty() && name.chars().count() <= 150 && !name.contains(['<', '>']));
        name && self.description.as_deref().is_none_or(|about| about.chars().count() <= 5000)
    }
}

/// A playlist made here that lives on YouTube Music.
#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmCreated")]
pub struct Created {
    /// Its row in the library.
    pub id: i64,
    /// Songs without a YouTube version, left out of it.
    pub left_out: usize,
}

impl YouTubeMusic {
    pub async fn playlist_details(&self, _playlist_id: &str) -> Result<PlaylistDetails> {
        bail!("Not built yet")
    }

    pub async fn change_playlist(&self, _playlist_id: &str, _change: &PlaylistChange) -> Result<()> {
        bail!("Not built yet")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_change_stays_within_what_youtube_takes() {
        let named = |name: &str| PlaylistChange { name: Some(name.into()), ..Default::default() };
        assert!(PlaylistChange::default().valid() && named("Road trip").valid() && named(&"é".repeat(150)).valid());
        assert!(!named(" ").valid() && !named("a <b>").valid() && !named(&"a".repeat(151)).valid());
        assert!(!PlaylistChange { description: Some("a".repeat(5001)), ..Default::default() }.valid());
    }
}
