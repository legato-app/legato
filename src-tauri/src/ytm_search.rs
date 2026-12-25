//! YouTube Music's search over every kind (the Search page).

use super::ytm_browse::{ask_quietly, kept};
use super::*;
use ytmusic::{SearchScope, YtmSearch, valid_token};

/// Nothing found, or a shape nobody knows: asked again next time.
fn found_nothing(answer: &YtmSearch) -> bool {
    answer.top.is_none() && answer.sections.is_empty()
}

/// `next`: the last page's token, of one kind only. Signed out: the public catalog.
#[tauri::command]
pub async fn ytm_search(state: State<'_, AppState>, query: String, scope: SearchScope, next: Option<String>) -> CmdResult<YtmSearch> {
    // Trust boundary: free text and a token go into a YouTube search.
    let query = query.trim();
    if query.is_empty() || query.chars().count() > 200 || next.as_deref().is_some_and(|token| scope == SearchScope::All || !valid_token(token)) {
        return Err("Invalid search".into());
    }
    let key = format!("{scope:?}/{}/{}", next.as_deref().unwrap_or(""), query.to_lowercase());
    let search = async {
        let ytm = state.ytm_or_public();
        match scope {
            SearchScope::All => ytm.search_all(query).await,
            _ => ytm.search_scope(query, scope, next.as_deref()).await,
        }
    };
    kept(&state.cache.ytm_searches, &key, found_nothing, ask_quietly(search)).await
}

#[cfg(test)]
mod tests {
    use super::*;
    use ytmusic::SearchSection;

    #[test]
    fn a_search_found_nothing_only_with_no_top_and_no_section() {
        let empty = YtmSearch { top: None, sections: vec![], corrected: None, next: None };
        assert!(found_nothing(&empty));
        assert!(!found_nothing(&YtmSearch { sections: vec![SearchSection { scope: SearchScope::Albums, items: vec![] }], ..empty }));
    }
}
