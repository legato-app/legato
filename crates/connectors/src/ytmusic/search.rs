//! YouTube Music's search over every kind: songs, videos, albums, artists, playlists, its top result and corrections.

use super::{HomeItem, YouTubeMusic};
use anyhow::{Result, bail};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmSearchScope")]
pub enum SearchScope {
    All,
    Songs,
    Videos,
    Albums,
    Artists,
    Playlists,
}

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmSearchSection")]
pub struct SearchSection {
    pub scope: SearchScope,
    pub items: Vec<HomeItem>,
}

/// YouTube Music read the words another way.
#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmCorrected")]
pub struct Corrected {
    pub query: String,
    /// True: these are its results ("Showing results for"); false: only a suggestion ("Did you mean").
    pub applied: bool,
}

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export)]
pub struct YtmSearch {
    pub top: Option<HomeItem>,
    pub sections: Vec<SearchSection>,
    pub corrected: Option<Corrected>,
    /// The next page's token (one kind only).
    pub next: Option<String>,
}

impl YouTubeMusic {
    /// Every kind at once, a few of each.
    pub async fn search_all(&self, _query: &str) -> Result<YtmSearch> {
        bail!("Not built yet")
    }

    /// One kind, page by page (`next`: the last page's token).
    pub async fn search_scope(&self, _query: &str, _scope: SearchScope, _next: Option<&str>) -> Result<YtmSearch> {
        bail!("Not built yet")
    }
}
