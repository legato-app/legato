//! The YouTube Music accounts that sync. Each PC numbers the accounts of its own session: a list from another PC names them
//! by address and channel, and waits in a row of its own until this PC's session says which ones they are here.

use crate::library::Library;
use crate::sync::DIRECTIONS;
use crate::syncmode::{Snapshot, Stamped};
use anyhow::Result;
use serde::{Deserialize, Serialize};
use serde_json::{Map, Value, json};

/// Settings row: the accounts picked here.
pub const ROW: &str = "ytm_accounts";
/// Settings row of this PC alone: the list another one sent, not found here yet (`Received`), null for none.
const RECEIVED: &str = "ytm_accounts_received";

/// One identity in the session: a Google account (authuser) or one of its brand channels (page id).
#[derive(Debug, Clone, PartialEq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "YtmAccount")]
pub struct Account {
    pub name: String,
    pub handle: Option<String>,
    /// Google account the identity belongs to.
    pub email: Option<String>,
    pub authuser: u32,
    pub page_id: Option<String>,
    /// Profile picture (still or animated).
    #[serde(default)]
    #[ts(optional = nullable)]
    pub photo: Option<String>,
}

impl Account {
    /// Stable key for settings ("1" or "1:pageid").
    pub fn key(&self) -> String {
        match &self.page_id {
            Some(p) => format!("{}:{p}", self.authuser),
            None => self.authuser.to_string(),
        }
    }

    /// The same account in another session, whatever its number there. A channel's id is its own; an account without its
    /// address can't be told from another.
    fn is(&self, other: &Account) -> bool {
        self.page_id == other.page_id
            && match (&self.email, &other.email) {
                (Some(mine), Some(theirs)) => mine.eq_ignore_ascii_case(theirs),
                _ => self.page_id.is_some(),
            }
    }
}

/// Values that may end up in request headers.
pub fn valid(accounts: &[Account]) -> bool {
    let page = |id: &String| id.len() <= 40 && id.bytes().all(|b| b.is_ascii_digit());
    accounts.len() <= 20 && accounts.iter().all(|a| a.authuser < 10 && a.name.chars().count() <= 200 && a.page_id.as_ref().is_none_or(page) && a.photo.as_ref().is_none_or(|p| p.len() <= 500))
}

/// The accounts a saved or received row names, none when it isn't a list of accounts.
fn named(row: Option<&Value>) -> Vec<Account> {
    row.and_then(|row| serde_json::from_value(row.clone()).ok()).filter(|accounts: &Vec<Account>| valid(accounts)).unwrap_or_default()
}

/// Another PC's list, waiting for this PC's session.
#[derive(Serialize, Deserialize)]
struct Received {
    accounts: Vec<Account>,
    /// That PC's sync directions, by its own numbers. None: this PC's are newer.
    directions: Option<Value>,
    /// When it was chosen there (unix ms).
    at: i64,
    /// This PC's session was looked at and doesn't hold them all: asked again when the accounts are next shown.
    asked: bool,
}

fn direction_key(account: &Account) -> String {
    format!("youtube:{}", account.key())
}

/// Another PC's sync directions, for the accounts as numbered here. Either side without a named account: as received.
fn directions_here(received: &Value, theirs: &[Account], saved: &Value, mine: &[Account]) -> Value {
    let Some(all) = received.as_object().filter(|_| !theirs.is_empty() && !mine.is_empty()) else { return received.clone() };
    let mut out: Map<String, Value> = all.clone();
    for account in theirs.iter().chain(mine) {
        out.remove(&direction_key(account));
    }
    for account in mine {
        let direction = match theirs.iter().find(|other| other.is(account)) {
            Some(other) => all.get(&direction_key(other)),
            None => saved.get(direction_key(account)),
        };
        if let Some(direction) = direction {
            out.insert(direction_key(account), direction.clone());
        }
    }
    Value::Object(out)
}

impl Library {
    /// The accounts picked here (empty = the main account only).
    pub fn ytm_accounts(&self) -> Vec<Account> {
        named(self.setting(ROW).ok().flatten().as_ref())
    }

    fn received_accounts(&self) -> Option<Received> {
        self.setting_as(RECEIVED)
    }

    /// Another PC's list waits, and this PC's session wasn't asked about it yet.
    pub fn accounts_to_find(&self) -> bool {
        self.received_accounts().is_some_and(|received| !received.asked)
    }

    /// The directions `s` brings, as this PC numbers its accounts.
    pub(crate) fn directions_from(&self, s: &Snapshot, directions: &Value) -> Result<Value> {
        let theirs = named(s.settings.get(ROW).map(|row| &row.value));
        if let Some(mut waiting) = self.received_accounts().filter(|waiting| waiting.accounts == theirs) {
            waiting.directions = Some(directions.clone());
            self.set_setting(RECEIVED, &json!(waiting))?;
        }
        Ok(directions_here(directions, &theirs, &self.setting(DIRECTIONS)?.unwrap_or_default(), &self.ytm_accounts()))
    }

    /// The list `s` brings, newer than this PC's: kept until its accounts are found here (`settle_accounts`). True: they
    /// are among those picked here already, and that changed the choice.
    pub(crate) fn receive_accounts(&self, s: &Snapshot, row: &Stamped, directions_at: i64) -> Result<bool> {
        let accounts = named(Some(&row.value));
        // Empty: that PC's main account, which it doesn't name.
        if accounts.is_empty() || self.received_accounts().is_some_and(|waiting| waiting.at >= row.at) {
            return Ok(false);
        }
        let directions = s.settings.get(DIRECTIONS).filter(|directions| directions.at >= directions_at).map(|directions| directions.value.clone());
        self.set_setting(RECEIVED, &json!(Received { accounts, directions, at: row.at, asked: false }))?;
        let mine = self.ytm_accounts();
        self.find_accounts(&mine)
    }

    /// The list waiting, looked for in `session` (every account of this PC's). All there: they are the ones that sync, by
    /// this PC's numbers. One missing: the choice made here stays. True when the choice changed.
    pub fn settle_accounts(&self, session: &[Account]) -> Result<bool> {
        self.tx(|| {
            let changed = self.find_accounts(session)?;
            if let Some(mut waiting) = self.received_accounts().filter(|waiting| !waiting.asked) {
                waiting.asked = true;
                self.set_setting(RECEIVED, &json!(waiting))?;
            }
            Ok(changed)
        })
    }

    fn find_accounts(&self, session: &[Account]) -> Result<bool> {
        let Some(waiting) = self.received_accounts() else { return Ok(false) };
        // Chosen here since: that choice is the newer one.
        if self.shared_setting_time(ROW)? >= waiting.at {
            self.set_setting(RECEIVED, &Value::Null)?;
            return Ok(false);
        }
        let found: Option<Vec<Account>> = waiting.accounts.iter().map(|account| session.iter().find(|here| here.is(account)).cloned()).collect();
        let Some(found) = found.filter(|found| valid(found)) else { return Ok(false) };
        let before = self.ytm_accounts();
        if let Some(theirs) = &waiting.directions {
            let mut directions = self.setting(DIRECTIONS)?.and_then(|saved| saved.as_object().cloned()).unwrap_or_default();
            // Those picked here before have theirs already (`directions_from`).
            for (there, here) in waiting.accounts.iter().zip(&found).filter(|(_, here)| !before.iter().any(|mine| mine.is(here))) {
                match theirs.get(direction_key(there)) {
                    Some(direction) => directions.insert(direction_key(here), direction.clone()),
                    None => directions.remove(&direction_key(here)),
                };
            }
            self.set_setting(DIRECTIONS, &Value::Object(directions))?;
        }
        // The other PC's time: the same choice, nothing to send back.
        self.save_shared_setting(ROW, &json!(found), waiting.at)?;
        self.set_setting(RECEIVED, &Value::Null)?;
        Ok(found != before)
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn account(name: &str, authuser: u32, page_id: Option<&str>) -> Account {
        Account { name: name.into(), handle: None, email: Some(format!("{name}@example.com")), authuser, page_id: page_id.map(Into::into), photo: None }
    }

    fn pick(library: &Library, accounts: &[Account], at: i64) {
        library.save_shared_setting(ROW, &json!(accounts), at).unwrap();
    }

    fn send(from: &Library, to: &Library) -> usize {
        to.merge(&from.snapshot("a", "PC", Default::default(), None).unwrap()).unwrap().settings
    }

    #[test]
    fn accounts_from_another_pc_are_found_by_address_and_channel() {
        let (there, here) = (Library::in_memory().unwrap(), Library::in_memory().unwrap());
        pick(&there, &[account("ann", 1, None), account("ann", 1, Some("77"))], 200);
        there.save_shared_setting(DIRECTIONS, &json!({ "spotify": "off", "youtube:1": "pull" }), 200).unwrap();
        pick(&here, &[account("bob", 1, None)], 100);
        here.save_shared_setting(DIRECTIONS, &json!({ "youtube:1": "push" }), 100).unwrap();
        send(&there, &here);
        // Until this PC's session is asked: its own choice, and its own direction for it.
        assert_eq!(here.ytm_accounts(), [account("bob", 1, None)]);
        assert_eq!(here.setting(DIRECTIONS).unwrap().unwrap(), json!({ "spotify": "off", "youtube:1": "push" }));
        assert!(here.accounts_to_find());
        let session = [Account { email: Some("Ann@Example.com".into()), ..account("ann", 0, None) }, account("ann", 0, Some("77")), account("bob", 1, None)];
        assert!(here.settle_accounts(&session).unwrap());
        assert_eq!(here.ytm_accounts(), session[..2]);
        let directions = here.setting(DIRECTIONS).unwrap().unwrap();
        assert_eq!((&directions["youtube:0"], directions.get("youtube:0:77")), (&json!("pull"), None));
        // The same choice on both sides: each PC keeps its numbers.
        assert_eq!((send(&here, &there), send(&there, &here)), (0, 0));
        assert_eq!(there.ytm_accounts()[0].authuser, 1);
        assert!(!here.accounts_to_find());
    }

    #[test]
    fn accounts_this_pc_doesnt_have_leave_its_choice() {
        let (there, here) = (Library::in_memory().unwrap(), Library::in_memory().unwrap());
        pick(&there, &[account("ann", 0, None), account("cleo", 1, None)], 200);
        pick(&here, &[account("bob", 0, None)], 100);
        send(&there, &here);
        let session = [account("bob", 0, None), account("ann", 1, None)];
        assert!(!here.settle_accounts(&session).unwrap());
        assert_eq!(here.ytm_accounts(), [account("bob", 0, None)]);
        // Asked once, then only when the accounts are shown: signed in since, they are found.
        send(&there, &here);
        assert!(!here.accounts_to_find());
        assert!(here.settle_accounts(&[session[1].clone(), account("cleo", 2, None)]).unwrap());
        assert_eq!(here.ytm_accounts().iter().map(Account::key).collect::<Vec<_>>(), ["1", "2"]);
        // A choice made here since is the newer one.
        pick(&there, &[account("ann", 0, None)], 300);
        send(&there, &here);
        pick(&here, &[account("bob", 0, None)], 400);
        assert!(!here.settle_accounts(&session).unwrap() && here.received_accounts().is_none());
        assert_eq!(here.ytm_accounts(), [account("bob", 0, None)]);
    }

    #[test]
    fn a_direction_changed_there_reaches_the_same_account_here() {
        let (there, here) = (Library::in_memory().unwrap(), Library::in_memory().unwrap());
        pick(&there, &[account("ann", 1, None)], 100);
        pick(&here, &[account("ann", 0, None), account("bob", 1, None)], 200);
        here.save_shared_setting(DIRECTIONS, &json!({ "youtube:1": "push" }), 100).unwrap();
        there.save_shared_setting(DIRECTIONS, &json!({ "youtube:1": "off" }), 300).unwrap();
        // A live push says whose directions they are.
        let push = crate::syncmode::changes_since(&there.snapshot("a", "PC", Default::default(), None).unwrap(), 250);
        here.merge(&push).unwrap();
        assert_eq!(here.setting(DIRECTIONS).unwrap().unwrap(), json!({ "youtube:0": "off", "youtube:1": "push" }));
    }

    #[test]
    fn a_received_list_passes_the_check_of_one_picked_here() {
        let here = Library::in_memory().unwrap();
        pick(&here, &[account("bob", 0, None)], 100);
        for wrong in [json!([account("ann", 10, None)]), json!([account("ann", 0, Some("7\r\n7"))]), json!(vec![account("ann", 0, None); 21]), json!(["a"]), json!("x"), json!([])] {
            let there = Library::in_memory().unwrap();
            there.save_shared_setting(ROW, &wrong, 200).unwrap();
            send(&there, &here);
            assert!(!here.accounts_to_find(), "{wrong}");
            assert_eq!(here.ytm_accounts(), [account("bob", 0, None)]);
        }
    }

    #[test]
    fn a_list_written_by_an_older_version_still_reads() {
        // Before the pictures, and a channel without its account's address.
        let row = json!([{ "name": "Ann", "handle": "@ann", "email": null, "authuser": 1, "pageId": "77" }]);
        let (there, here) = (Library::in_memory().unwrap(), Library::in_memory().unwrap());
        there.save_shared_setting(ROW, &row, 200).unwrap();
        assert_eq!(there.ytm_accounts()[0].key(), "1:77");
        send(&there, &here);
        assert!(here.settle_accounts(&[account("ann", 0, None), account("ann", 0, Some("77"))]).unwrap());
        assert_eq!(here.ytm_accounts()[0].key(), "0:77");
    }
}
