//! What the account saved on YouTube Music: albums, artists, uploads. Read live, never copied into the library.

use super::{HomeItem, YouTubeMusic};
use anyhow::{Result, bail};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmLibraryPart")]
pub enum LibraryPart {
    Albums,
    Artists,
    Uploads,
}

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmLibraryPage")]
pub struct LibraryPage {
    pub items: Vec<HomeItem>,
    pub next: Option<String>,
}

impl YouTubeMusic {
    /// `next`: the last page's token.
    pub async fn library(&self, _part: LibraryPart, _next: Option<&str>) -> Result<LibraryPage> {
        bail!("Not built yet")
    }
}
