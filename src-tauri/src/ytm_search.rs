//! YouTube Music's search over every kind (the Search page).

use super::ytm_browse::ask_quietly;
use super::*;
use ytmusic::{SearchScope, YtmSearch, valid_token};

/// Kept for the next time these words are asked; nothing found, or a shape nobody knows, is asked again.
fn kept(searches: &Ttl<YtmSearch>, key: &str, found: YtmSearch) -> YtmSearch {
    if found.top.is_none() && found.sections.is_empty() {
        return found;
    }
    (*searches.put(key, found)).clone()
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
    if let Some(hit) = state.cache.ytm_searches.get(&key) {
        return Ok((*hit).clone());
    }
    let ytm = state.ytm_or_public();
    let found = match scope {
        SearchScope::All => ask_quietly(ytm.search_all(query)).await?,
        _ => ask_quietly(ytm.search_scope(query, scope, next.as_deref())).await?,
    };
    Ok(kept(&state.cache.ytm_searches, &key, found))
}

#[cfg(test)]
mod tests {
    use super::*;
    use ytmusic::SearchSection;

    #[test]
    fn an_empty_search_is_asked_again_and_a_found_one_kept() {
        let searches = Ttl::new(Duration::from_secs(60), 4);
        let empty = YtmSearch { top: None, sections: vec![], corrected: None, next: None };
        assert_eq!(kept(&searches, "all//harbour", empty.clone()), empty);
        assert!(searches.get("all//harbour").is_none());
        let found = YtmSearch { sections: vec![SearchSection { scope: SearchScope::Albums, items: vec![] }], ..empty };
        assert_eq!(kept(&searches, "all//harbour", found.clone()), found);
        assert_eq!(searches.get("all//harbour").as_deref(), Some(&found));
    }
}
