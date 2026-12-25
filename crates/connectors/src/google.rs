//! Every request to YouTube goes through `ask`. A refusal ("Sorry…" page, 429) is one block for this whole address
//! (`searchpace`): until its wait is over nothing more is sent, whoever asks. Kept here, so that no caller can forget it.

use anyhow::{Context, Result, anyhow, ensure};
use music_core::library::now_ms;
use music_core::searchpace::{Pace, refused};
use std::sync::{Arc, LazyLock, Mutex, OnceLock};
use std::time::{Duration, Instant};

/// What Google last said to this address: 5 minutes of silence after a refusal, longer after the next one.
pub(crate) type Refusals = Arc<Mutex<Pace>>;

static GOOGLE: LazyLock<Refusals> = LazyLock::new(Refusals::default);

/// Writes down when Google's wait ends (unix ms), for the app's next start.
static KEEP: OnceLock<Box<dyn Fn(i64) + Send + Sync>> = OnceLock::new();

/// At the app's start: the wait the last run was in goes on (its end as `keep` wrote it, 0: none).
pub fn go_on_waiting(until: i64, keep: impl Fn(i64) + Send + Sync + 'static) {
    let left = Duration::from_millis(until.saturating_sub(now_ms()).max(0) as u64);
    if !left.is_zero() {
        let bounded = {
            let (mut pace, now) = (GOOGLE.lock().unwrap(), Instant::now());
            pace.go_on(now, left);
            pace.wait_left(now)
        };
        // Written under a clock set back since: its real end from now on, or every start would wait again.
        if bounded < left {
            keep(now_ms() + bounded.as_millis() as i64);
        }
    }
    let _ = KEEP.set(Box::new(keep));
}

fn note_refusal(refusals: &Refusals) {
    let left = {
        let (mut pace, now) = (refusals.lock().unwrap(), Instant::now());
        pace.refused(now);
        pace.wait_left(now)
    };
    if Arc::ptr_eq(refusals, &GOOGLE)
        && let Some(keep) = KEEP.get()
    {
        keep(now_ms() + left.as_millis() as i64);
    }
}

/// The one the whole app shares. A mock server (http) isn't Google: its refusals stay with the client that met them.
pub(crate) fn refusals(api: &str) -> Refusals {
    if api.starts_with("https://") { GOOGLE.clone() } else { Refusals::default() }
}

/// Still a refusal for the callers that look (`refused`), with no request behind it.
fn may_ask(refusals: &Refusals, what: &str) -> Result<()> {
    let open = refusals.lock().unwrap().wait_left(Instant::now()).is_zero();
    ensure!(open, "{what} → 429 Too Many Requests (refused a moment ago: not asked again yet)");
    Ok(())
}

/// The answer to `request`, one of YouTube's web API ("InnerTube"), or "`what` → status, start of the body". Any answer
/// but a refusal says the block is over.
pub(crate) async fn ask(refusals: &Refusals, what: &str, request: reqwest::RequestBuilder) -> Result<reqwest::Response> {
    noted(refusals, send(refusals, what, request, true).await?)
}

/// `ask` for what makes something: no second try after a 5xx, the first may have made it.
pub(crate) async fn ask_once(refusals: &Refusals, what: &str, request: reqwest::RequestBuilder) -> Result<reqwest::Response> {
    noted(refusals, send(refusals, what, request, false).await?)
}

fn noted(refusals: &Refusals, answer: Result<reqwest::Response>) -> Result<reqwest::Response> {
    if !answer.as_ref().is_err_and(|e| refused(&e.to_string())) {
        refusals.lock().unwrap().answered(Instant::now());
    }
    answer
}

/// The same for Google's lighter services (oEmbed, search suggestions): held by the block too, but they answer while the
/// web API still refuses, so their answer ends nothing.
pub(crate) async fn ask_aside(refusals: &Refusals, what: &str, request: reqwest::RequestBuilder) -> Result<reqwest::Response> {
    send(refusals, what, request, true).await?
}

/// What Google said, yes or no. The outer error: nothing was sent, or nothing came back.
async fn send(refusals: &Refusals, what: &str, request: reqwest::RequestBuilder, again: bool) -> Result<Result<reqwest::Response>> {
    may_ask(refusals, what)?;
    let mut res = request.try_clone().context("request not retryable")?.send().await?;
    // Unofficial backend: brief 5xx blips happen. One retry.
    if again && res.status().is_server_error() {
        tokio::time::sleep(Duration::from_secs(1)).await;
        may_ask(refusals, what)?;
        res = request.send().await?;
    }
    let status = res.status();
    if status.is_success() {
        return Ok(Ok(res));
    }
    let said = format!("{what} → {status} {}", res.text().await.unwrap_or_default().chars().take(300).collect::<String>());
    if refused(&said) {
        note_refusal(refusals);
    }
    Ok(Err(anyhow!(said)))
}

#[cfg(test)]
mod tests {
    use super::*;
    use music_core::searchpace::unreached;

    #[test]
    fn the_app_shares_one_block_and_a_mock_keeps_its_own() {
        assert!(Arc::ptr_eq(&refusals(crate::ytmusic::API), &refusals(crate::ytweb::API)));
        assert!(Arc::ptr_eq(&refusals(crate::youtube::OEMBED), &refusals(crate::ytweb::SUGGEST)));
        assert!(!Arc::ptr_eq(&refusals("http://127.0.0.1:1"), &refusals("http://127.0.0.1:1")));
    }

    #[tokio::test]
    async fn a_network_that_is_down_is_told_from_an_answer() {
        // Nothing listens there: this PC's own port, no network.
        let down = ask(&Refusals::default(), "search", crate::http().get("http://127.0.0.1:1")).await.unwrap_err();
        assert!(unreached(&format!("{down:#}")), "{down:#}");
        let mut server = mockito::Server::new_async().await;
        server.mock("GET", "/").with_status(404).create_async().await;
        let answered = ask(&Refusals::default(), "search", crate::http().get(server.url())).await.unwrap_err();
        assert!(!unreached(&format!("{answered:#}")), "{answered:#}");
    }

    #[tokio::test]
    async fn only_the_web_api_says_the_block_is_over() {
        let mut server = mockito::Server::new_async().await;
        server.mock("GET", "/").create_async().await;
        let get = || crate::http().get(server.url());
        // A first wait just over, then an answer, then a refusal: how long the next wait is.
        let after_a_wait = || {
            let refusals = Refusals::default();
            refusals.lock().unwrap().go_on(Instant::now(), Duration::ZERO);
            refusals
        };
        let next_wait = |refusals: &Refusals| {
            note_refusal(refusals);
            refusals.lock().unwrap().wait_left(Instant::now()).as_secs_f32().round()
        };
        let suggested = after_a_wait();
        ask_aside(&suggested, "suggestions", get()).await.unwrap();
        assert_eq!(next_wait(&suggested), 600.0, "still the same block");
        let searched = after_a_wait();
        ask(&searched, "search", get()).await.unwrap();
        assert_eq!(next_wait(&searched), 300.0);
        // Under a wait, neither is sent.
        for refused_at_once in [ask_aside(&suggested, "suggestions", get()).await, ask(&searched, "search", get()).await] {
            assert!(refused(&refused_at_once.unwrap_err().to_string()));
        }
    }

    #[test]
    fn a_wait_is_written_down_and_goes_on_at_the_next_start() {
        static WRITTEN: Mutex<Vec<i64>> = Mutex::new(Vec::new());
        // Saved for next year by a clock since set right: one wait of 15 minutes, not one at each start.
        go_on_waiting(now_ms() + 365 * 86_400_000, |until| WRITTEN.lock().unwrap().push(until));
        assert!(WRITTEN.lock().unwrap().drain(..).next().expect("written again").abs_diff(now_ms() + 15 * 60_000) < 5_000);
        *GOOGLE.lock().unwrap() = Pace::default();
        let until = now_ms() + 60_000;
        go_on_waiting(until, |until| WRITTEN.lock().unwrap().push(until));
        let google = refusals(crate::ytmusic::API);
        assert!(may_ask(&google, "search").is_err());
        // A mock's refusal is not Google's.
        note_refusal(&Refusals::default());
        assert!(WRITTEN.lock().unwrap().is_empty());
        note_refusal(&google);
        assert!(WRITTEN.lock().unwrap()[0].abs_diff(until) < 5_000);
    }
}
