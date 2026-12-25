//! The account's listening history on YouTube Music, by day. Read only.

use super::YouTubeMusic;
use anyhow::{Result, bail};
use music_core::model::Track;
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmHistoryDay")]
pub struct HistoryDay {
    /// "Today", "Last week"…, as YouTube Music says it.
    pub title: String,
    pub tracks: Vec<Track>,
}

impl YouTubeMusic {
    pub async fn history(&self) -> Result<Vec<HistoryDay>> {
        bail!("Not built yet")
    }
}
