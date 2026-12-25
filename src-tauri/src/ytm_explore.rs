//! YouTube Music's Explore: new releases, moods, charts, and the pages behind their "More" links. All work signed out.

use super::ytm_browse::ask_quietly;
use super::*;
use std::collections::BTreeMap;
use std::sync::Weak;
use ytmusic::{Charts, Explore, MoodGroup, More, MorePage, valid_country, valid_token};

type Turn = tokio::sync::Mutex<()>;

/// The turn of what `page` asks: held by whoever asks for it now.
fn turn(page: String) -> Arc<Turn> {
    static TURNS: Mutex<BTreeMap<String, Weak<Turn>>> = Mutex::new(BTreeMap::new());
    let mut turns = TURNS.lock().unwrap();
    turns.retain(|_, turn| turn.strong_count() > 0);
    if let Some(turn) = turns.get(&page).and_then(Weak::upgrade) {
        return turn;
    }
    let turn = Arc::default();
    turns.insert(page, Arc::downgrade(&turn));
    turn
}

/// The answer kept, else `ask`'s: one request however many want it at once (Home then Explore, two windows). `empty`:
/// nothing in it, or a shape nobody knows: asked again next time.
async fn kept<T: Clone>(answers: &Ttl<T>, page: &str, key: &str, empty: fn(&T) -> bool, ask: impl Future<Output = CmdResult<T>>) -> CmdResult<T> {
    let turn = turn(format!("{page}/{key}"));
    let _mine = turn.lock().await;
    if let Some(hit) = answers.get(key) {
        return Ok((*hit).clone());
    }
    let answer = ask.await?;
    Ok((*answers.put_unless(empty(&answer), key, answer)).clone())
}

#[tauri::command]
pub async fn ytm_explore(state: State<'_, AppState>) -> CmdResult<Explore> {
    kept(&state.cache.ytm_explore, "explore", "", |explore| explore.shelves.is_empty(), ask_quietly(async { state.ytm_or_public().explore().await })).await
}

#[tauri::command]
pub async fn ytm_moods(state: State<'_, AppState>) -> CmdResult<Vec<MoodGroup>> {
    kept(&state.cache.ytm_moods, "moods", "", |groups| groups.is_empty(), ask_quietly(async { state.ytm_or_public().mood_groups().await })).await
}

/// `country`: two capital letters, "ZZ" = the whole world.
#[tauri::command]
pub async fn ytm_charts(state: State<'_, AppState>, country: String) -> CmdResult<Charts> {
    // Trust boundary: it goes into a YouTube request.
    if !valid_country(&country) {
        return Err("Invalid country".into());
    }
    kept(&state.cache.ytm_charts, "charts", &country, |charts| charts.shelves.is_empty(), ask_quietly(async { state.ytm_or_public().charts(&country).await })).await
}

/// `next`: the last page's token.
#[tauri::command]
pub async fn ytm_more(state: State<'_, AppState>, more: More, next: Option<String>) -> CmdResult<MorePage> {
    // Trust boundary: id, params and token go into a YouTube request.
    if !more.valid() || !next.as_deref().is_none_or(valid_token) {
        return Err("Invalid page".into());
    }
    let key = format!("{}/{}", more.key(), next.as_deref().unwrap_or(""));
    kept(&state.cache.ytm_more, "more", &key, |page| page.shelves.is_empty(), ask_quietly(async { state.ytm_or_public().more_page(&more, next.as_deref()).await })).await
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn a_page_wanted_twice_at_once_is_asked_once() {
        let answers = Ttl::new(Duration::from_secs(60), 4);
        let asked = AtomicU32::new(0);
        let read = |key: &'static str, answer: Vec<u8>| {
            kept(&answers, "test", key, |found: &Vec<u8>| found.is_empty(), async {
                asked.fetch_add(1, Ordering::Relaxed);
                tokio::task::yield_now().await;
                Ok(answer)
            })
        };
        tauri::async_runtime::block_on(async {
            let (home, explore) = tokio::join!(read("one", vec![1]), read("one", vec![2]));
            assert_eq!((home, explore, asked.load(Ordering::Relaxed)), (Ok(vec![1]), Ok(vec![1]), 1));
            let (first, second) = tokio::join!(read("empty", vec![]), read("empty", vec![3]));
            assert_eq!((first, second, asked.load(Ordering::Relaxed)), (Ok(vec![]), Ok(vec![3]), 3), "nothing found isn't kept");
        });
    }
}
