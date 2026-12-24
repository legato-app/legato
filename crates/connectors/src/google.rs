//! Every request to YouTube goes through `ask`. A refusal ("Sorry…" page, 429) is one block for this whole address
//! (`searchpace`): until its wait is over nothing more is sent, whoever asks. Kept here, so that no caller can forget it.

use anyhow::{Context, Result, bail, ensure};
use music_core::searchpace::{Pace, refused};
use std::sync::{Arc, LazyLock, Mutex};
use std::time::{Duration, Instant};

/// What Google last said to this address: 5 minutes of silence after a refusal, longer after the next one.
pub(crate) type Refusals = Arc<Mutex<Pace>>;

/// The one the whole app shares. A mock server (http) isn't Google: its refusals stay with the client that met them.
pub(crate) fn refusals(api: &str) -> Refusals {
    static GOOGLE: LazyLock<Refusals> = LazyLock::new(Refusals::default);
    if api.starts_with("https://") { GOOGLE.clone() } else { Refusals::default() }
}

/// Still a refusal for the callers that look (`refused`), with no request behind it.
fn may_ask(refusals: &Refusals, what: &str) -> Result<()> {
    let open = refusals.lock().unwrap().wait_left(Instant::now()).is_zero();
    ensure!(open, "{what} → 429 Too Many Requests (refused a moment ago: not asked again yet)");
    Ok(())
}

/// The answer to `request`, or "`what` → status, start of the body".
pub(crate) async fn ask(refusals: &Refusals, what: &str, request: reqwest::RequestBuilder) -> Result<reqwest::Response> {
    may_ask(refusals, what)?;
    let mut res = request.try_clone().context("request not retryable")?.send().await?;
    // Unofficial backend: brief 5xx blips happen. One retry.
    if res.status().is_server_error() {
        tokio::time::sleep(Duration::from_secs(1)).await;
        may_ask(refusals, what)?;
        res = request.send().await?;
    }
    let status = res.status();
    if status.is_success() {
        refusals.lock().unwrap().answered(Instant::now());
        return Ok(res);
    }
    let said = format!("{what} → {status} {}", res.text().await.unwrap_or_default().chars().take(300).collect::<String>());
    let mut pace = refusals.lock().unwrap();
    if refused(&said) { pace.refused(Instant::now()) } else { pace.answered(Instant::now()) }
    bail!(said)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_app_shares_one_block_and_a_mock_keeps_its_own() {
        assert!(Arc::ptr_eq(&refusals(crate::ytmusic::API), &refusals(crate::ytweb::API)));
        assert!(Arc::ptr_eq(&refusals(crate::youtube::OEMBED), &refusals(crate::ytweb::SUGGEST)));
        assert!(!Arc::ptr_eq(&refusals("http://127.0.0.1:1"), &refusals("http://127.0.0.1:1")));
    }
}
