//! The artists the account follows on YouTube Music.

use super::{ArtistLink, YouTubeMusic};
use anyhow::{Result, bail};

impl YouTubeMusic {
    pub async fn follow(&self, _channel: &str, _on: bool) -> Result<()> {
        bail!("Not built yet")
    }

    /// Every page of them.
    pub async fn followed(&self) -> Result<Vec<ArtistLink>> {
        bail!("Not built yet")
    }
}
