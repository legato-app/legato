//! A YouTube Music album's or playlist's page: its header, its songs, its other versions, and Save.

use super::{ArtistLink, ListRef, Shelf, YouTubeMusic};
use anyhow::{Result, bail};
use music_core::model::Track;
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmListPage")]
pub struct ListPage {
    pub title: String,
    /// Album, EP, Single, Playlist, as YouTube Music says it.
    pub kind: Option<String>,
    pub by: Vec<ArtistLink>,
    pub year: Option<u16>,
    pub about: Option<String>,
    pub art: Option<String>,
    pub tracks: Vec<Track>,
    /// False: some songs couldn't be read.
    pub complete: bool,
    /// The list's id for `save_list` (an album's is not its page's id).
    pub save_id: Option<String>,
    /// In the account's library; None when signed out.
    pub saved: Option<bool>,
    /// Other versions, related lists.
    pub shelves: Vec<Shelf>,
}

impl YouTubeMusic {
    /// The page of an album or a playlist (`ListRef::Browse`); a radio has none.
    pub async fn page(&self, _list: &ListRef) -> Result<ListPage> {
        bail!("Not built yet")
    }

    /// Into the account's library, or out of it. `save_id`: the page's.
    pub async fn save_list(&self, _save_id: &str, _on: bool) -> Result<()> {
        bail!("Not built yet")
    }
}
