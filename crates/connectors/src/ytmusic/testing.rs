//! What the tests of YouTube Music's pages share.

use super::*;
use mockito::{Matcher, Mock, ServerGuard};

pub fn signed_in(server: &ServerGuard) -> YouTubeMusic {
    YouTubeMusic::with_api(&server.url(), "SAPISID=abc; other=1").unwrap()
}

/// A request on `path` whose body holds `asked`, to be given its answer.
pub fn asks(server: &mut ServerGuard, path: &str, asked: Value) -> Mock {
    server.mock("POST", path).match_query(Matcher::Any).match_body(Matcher::PartialJson(asked))
}
