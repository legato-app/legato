//! The Related tab of a song: what YouTube Music puts beside it.

use super::{Shelf, YouTubeMusic};
use anyhow::{Result, bail};

impl YouTubeMusic {
    /// Empty: the song has no such tab.
    pub async fn related_to(&self, _video_id: &str) -> Result<Vec<Shelf>> {
        bail!("Not built yet")
    }
}
