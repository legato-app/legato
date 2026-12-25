//! YouTube Music's Explore: new releases, moods and genres, charts by country, and the page behind a shelf's "More".

use super::{Mood, More, Shelf, YouTubeMusic};
use anyhow::{Result, bail};
use serde::Serialize;

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmExplore")]
pub struct Explore {
    pub shelves: Vec<Shelf>,
}

/// "Moods & moments", "Genres": each mood's params open its page (`More` with id `FEmusic_moods_and_genres_category`).
#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmMoodGroup")]
pub struct MoodGroup {
    pub title: String,
    pub moods: Vec<Mood>,
}

/// The page behind a "More" link; a lone grid comes as one shelf without a title.
#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmMorePage")]
pub struct MorePage {
    pub shelves: Vec<Shelf>,
    pub next: Option<String>,
}

#[derive(Debug, Clone, PartialEq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmCharts")]
pub struct Charts {
    /// Two letters; "ZZ" = the whole world.
    pub country: String,
    /// The countries YouTube Music has charts for.
    pub countries: Vec<String>,
    pub shelves: Vec<Shelf>,
}

/// Two capital letters: it goes into a request.
pub fn valid_country(country: &str) -> bool {
    country.len() == 2 && country.bytes().all(|b| b.is_ascii_uppercase())
}

impl YouTubeMusic {
    pub async fn explore(&self) -> Result<Explore> {
        bail!("Not built yet")
    }

    pub async fn mood_groups(&self) -> Result<Vec<MoodGroup>> {
        bail!("Not built yet")
    }

    pub async fn charts(&self, _country: &str) -> Result<Charts> {
        bail!("Not built yet")
    }

    /// `next`: the last page's token.
    pub async fn more_page(&self, _more: &More, _next: Option<&str>) -> Result<MorePage> {
        bail!("Not built yet")
    }
}
