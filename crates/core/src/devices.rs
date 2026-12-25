//! Your devices on the same network (Sync Mode v2, `docs/sync-mode.md`): what a device is, its mDNS words, the QR link
//! a code is shown with, who starts a sync and when, the rows Settings shows. Wire and mDNS:
//! `music_connectors::devices`; shell: `src-tauri` `devices.rs`.

use crate::remote::private;
use crate::syncmode::device_file;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::collections::HashMap;
use std::net::{IpAddr, SocketAddr, SocketAddrV4};

/// Longest name kept from another device.
const NAME_MAX: usize = 60;
/// Most addresses in a QR link, or kept per device.
pub const ADDRS_MAX: usize = 4;
/// Addresses taken from what mDNS says of one device: anyone on the network may announce a long list.
const HEARD_MAX: usize = 12;
/// Devices heard that are not paired, kept at most: far more than a home or an office shows.
const NEAR_MAX: usize = 64;
/// What mDNS hears is told to the interface at most this often (ms).
const TELL_EVERY: i64 = 500;
/// Wrong codes taken from one address for the code shown, and from all of them: the code closes then.
const WRONG_EACH: usize = 5;
const WRONG_ALL: usize = 20;
/// Reached this recently (ms): here, whatever mDNS says.
pub const HERE_FOR: i64 = 3 * 60_000;
/// No stamp heard: an automatic sync anyway after this (ms).
pub const PULL_EVERY: i64 = 10 * 60_000;
/// The automatic round: at least this often (ms).
pub const ROUND_EVERY: i64 = 60_000;
/// A change here or on a trusted device: a round this soon after the last at the earliest (ms)...
pub const ROUND_SOON: i64 = 5_000;
/// ...once the changes here have settled this long (a slider dragged is one change, not twenty).
pub const SETTLE: i64 = 2_000;
/// A device that answers at its address but isn't heard is asked again this often (ms): about as often as mDNS asks after
/// one it hears.
const STILL_EVERY: i64 = 2 * 60_000;
/// Every trusted device is asked this often while the user looks at the list (ms).
const LOOKED_EVERY: i64 = 10_000;
/// The list was read this recently (ms): the user looks at it (the page reads it every 10 s).
const LOOKED_FOR: i64 = 15_000;
pub const PAIR_LINK: &str = "legato://pair?";
/// mDNS words' version: another one is not ours to read.
const VERSION: &str = "2";

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "DeviceOs")]
pub enum Os {
    Windows,
    Macos,
    Linux,
    Android,
    Ios,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize, ts_rs::TS)]
#[serde(rename_all = "lowercase")]
#[ts(export, rename = "DeviceForm")]
pub enum Form {
    Tower,
    Laptop,
    Desktop,
    Phone,
    Tablet,
}

const OSES: [(Os, &str); 5] = [(Os::Windows, "windows"), (Os::Macos, "macos"), (Os::Linux, "linux"), (Os::Android, "android"), (Os::Ios, "ios")];
const FORMS: [(Form, &str); 5] = [(Form::Tower, "tower"), (Form::Laptop, "laptop"), (Form::Desktop, "desktop"), (Form::Phone, "phone"), (Form::Tablet, "tablet")];

impl Os {
    /// The one this build runs on.
    pub fn this() -> Os {
        if cfg!(target_os = "android") {
            Os::Android
        } else if cfg!(target_os = "ios") {
            Os::Ios
        } else if cfg!(target_os = "macos") {
            Os::Macos
        } else if cfg!(target_os = "linux") {
            Os::Linux
        } else {
            Os::Windows
        }
    }

    pub fn word(self) -> &'static str {
        OSES.iter().find(|(o, _)| *o == self).map_or("windows", |(_, w)| w)
    }

    pub fn from_word(w: &str) -> Option<Os> {
        OSES.iter().find(|(_, x)| *x == w).map(|(o, _)| *o)
    }
}

impl Form {
    /// From its system and whether it has a battery. A phone's tablet is the shell's to say.
    pub fn of(os: Os, battery: bool) -> Form {
        match os {
            Os::Android | Os::Ios => Form::Phone,
            Os::Macos if !battery => Form::Desktop,
            Os::Windows | Os::Linux if !battery => Form::Tower,
            _ => Form::Laptop,
        }
    }

    pub fn word(self) -> &'static str {
        FORMS.iter().find(|(f, _)| *f == self).map_or("laptop", |(_, w)| w)
    }

    pub fn from_word(w: &str) -> Option<Form> {
        FORMS.iter().find(|(_, x)| *x == w).map(|(f, _)| *f)
    }
}

/// What a device says about itself: in its mDNS record, and sealed in its intro.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct Card {
    /// Its Sync Mode id (32 hex).
    pub id: String,
    pub name: String,
    pub os: Os,
    pub form: Form,
}

impl Card {
    /// Another device's words checked: a sync id, a name without control characters, 60 at most.
    pub fn checked(self) -> Option<Card> {
        device_file(&self.id)?;
        let name = clean_name(&self.name)?;
        Some(Card { name, ..self })
    }
}

pub fn clean_name(name: &str) -> Option<String> {
    let n: String = name.chars().filter(|c| !c.is_control()).take(NAME_MAX).collect();
    let n = n.trim();
    (!n.is_empty()).then(|| n.to_string())
}

/// A device heard over mDNS.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Heard {
    pub card: Card,
    /// Showing a code now.
    pub offering: bool,
    /// Syncs automatically.
    pub auto: bool,
    /// Its snapshot's stamp, when it says.
    pub stamp: Option<String>,
    /// Takes live pushes (`Hello::Live`): automatic, and new enough. Older apps never say it.
    pub live: bool,
}

impl Heard {
    /// Heard again after `old`: a round now is worth it (new on the network, its stamp or its automatic flag moved).
    pub fn wakes(&self, old: Option<&Heard>) -> bool {
        old.is_none_or(|o| o.stamp != self.stamp || o.auto != self.auto)
    }
}

/// The devices mDNS hears now, by id, each with its addresses. Paired ones always stay; of the others the `NEAR_MAX` heard
/// last.
#[derive(Debug, Default)]
pub struct Near {
    devices: HashMap<String, (Heard, Vec<SocketAddr>)>,
    /// Their ids, the one heard longest ago first.
    order: Vec<String>,
}

impl std::ops::Deref for Near {
    type Target = HashMap<String, (Heard, Vec<SocketAddr>)>;
    fn deref(&self) -> &Self::Target {
        &self.devices
    }
}

impl Near {
    /// Heard, now: what it last said, if it was heard before.
    pub fn hear(&mut self, device: Heard, addrs: Vec<SocketAddr>, paired: impl Fn(&str) -> bool) -> Option<Heard> {
        let id = device.card.id.clone();
        self.order.retain(|other| *other != id);
        self.order.push(id.clone());
        let before = self.devices.insert(id, (device, addrs)).map(|(before, _)| before);
        if self.order.iter().filter(|id| !paired(id)).count() > NEAR_MAX
            && let Some(oldest) = self.order.iter().position(|id| !paired(id))
        {
            self.devices.remove(&self.order.remove(oldest));
        }
        before
    }

    pub fn lose(&mut self, id: &str) {
        self.order.retain(|other| other != id);
        self.devices.remove(id);
    }

    pub fn clear(&mut self) {
        *self = Self::default();
    }
}

/// When the interface was last told of the devices heard, and whether it is about to be again.
#[derive(Debug, Default)]
pub struct Told {
    at: i64,
    waiting: bool,
}

impl Told {
    /// Something moved: tell it in so many ms (0: now). None: it is about to be told anyway.
    pub fn moved(&mut self, now: i64) -> Option<i64> {
        if self.waiting {
            return None;
        }
        // In the future: the clock was set back.
        let wait = if self.at > now { 0 } else { (self.at + TELL_EVERY - now).max(0) };
        self.waiting = wait > 0;
        self.at = now + wait;
        Some(wait)
    }

    pub fn told(&mut self) {
        self.waiting = false;
    }
}

/// The wrong codes typed for the code shown, by where they came from: one device's mistakes don't close it for the others.
#[derive(Debug, Default)]
pub struct WrongCodes(Vec<IpAddr>);

impl WrongCodes {
    /// This address may still try.
    pub fn takes(&self, from: IpAddr) -> bool {
        self.0.iter().filter(|other| **other == from).count() < WRONG_EACH
    }

    /// One more. True: too many in all, the code closes.
    pub fn count(&mut self, from: IpAddr) -> bool {
        self.0.push(from);
        self.0.len() >= WRONG_ALL
    }
}

/// The automatic round runs now: `ROUND_EVERY` after the last, `ROUND_SOON` after it when a trusted device woke it, or
/// `gap` after it (`change_gap`) when a change here (the last one at `changed`) has settled. Times in ms.
pub fn round_now(now: i64, last: i64, changed: Option<i64>, woke: bool, gap: i64) -> bool {
    let since = now.saturating_sub(last);
    // Negative: the clock was set back.
    !(0..ROUND_EVERY).contains(&since) || (since >= ROUND_SOON && woke) || (since >= gap && changed.is_some_and(|at| now - at >= SETTLE))
}

/// The wait before a round a change here wakes, once a new change is seen `quiet` ms after the one before: back to
/// `ROUND_SOON` after a quiet minute, else the gap so far (it doubles after each such round, up to `ROUND_EVERY`: an
/// import or a scan writing for minutes is no sync every 5 s).
pub fn change_gap(gap: i64, quiet: i64) -> i64 {
    if quiet >= ROUND_EVERY { ROUND_SOON } else { gap }
}

/// Live pushes a minute at most: each builds a snapshot, so past them (an import, a scan) the round alone.
pub const LIVE_PER_MINUTE: usize = 10;

/// A live push now? `recent`: the times of the last ones, kept to the minute (this one added when it goes).
pub fn live_now(recent: &mut Vec<i64>, now: i64) -> bool {
    recent.retain(|t| now - t < 60_000);
    let go = recent.len() < LIVE_PER_MINUTE;
    if go {
        recent.push(now);
    }
    go
}

/// A trusted device asked directly, at its last addresses, whether it is there (`wire::answers`): mDNS is slow to notice
/// one that left without a word, and hears nothing where multicast is blocked.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq)]
pub struct Asked {
    /// Last asked (unix ms); 0 = something changed, ask now.
    at: i64,
    /// Asked without an answer, in a row.
    missed: u32,
    /// It answered, and is still taken to be there.
    answered: bool,
}

/// What an answer, or none, changes in the list.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Turn {
    Came,
    Left,
    Same,
}

impl Asked {
    /// Ask now? One heard on mDNS: once as it shows up (so that it knows of this one too). One that isn't: 5 s after a
    /// miss, then twice as long each time up to 10 minutes; every 2 minutes while it answers. `looked` = when the user last
    /// read the list: every 10 s then.
    pub fn due(&self, heard: bool, looked: i64, now: i64) -> bool {
        let wait = match self.missed {
            _ if heard => i64::MAX,
            0 => STILL_EVERY,
            n => (ROUND_SOON << (n - 1).min(7)).min(PULL_EVERY),
        };
        let wait = if now - looked < LOOKED_FOR { wait.min(LOOKED_EVERY) } else { wait };
        // In the future: the clock was set back.
        self.at == 0 || self.at > now || now - self.at >= wait
    }

    pub fn asking(&mut self, now: i64) {
        self.at = now;
    }

    /// Two misses in a row and it left: one lost packet is no departure.
    pub fn heard_back(&mut self, answer: bool) -> Turn {
        let was = self.answered;
        self.missed = if answer { 0 } else { self.missed.saturating_add(1) };
        self.answered = answer || (was && self.missed < 2);
        match (was, self.answered) {
            (false, true) => Turn::Came,
            (true, false) => Turn::Left,
            _ => Turn::Same,
        }
    }

    /// This device moved, woke or came back on screen: asked now, the short waits first.
    pub fn again(&mut self) {
        (self.at, self.missed) = (0, 0);
    }

    /// Answered when last asked: worth a sync though mDNS doesn't hear it.
    pub fn there(&self) -> bool {
        self.answered && self.missed == 0
    }

    /// mDNS says it left. True when it didn't answer directly either: it did. Else one direct question decides.
    pub fn lost(&mut self) -> bool {
        let left = self.missed > 0;
        if left {
            self.answered = false;
        } else {
            *self = Asked { at: 0, missed: 1, answered: true };
        }
        left
    }

    /// It just asked after this one: asked back, unless that was done a moment ago (never a ping-pong).
    pub fn asked_us(&mut self, now: i64) -> bool {
        let back = now - self.at >= ROUND_SOON;
        if back {
            self.at = 0;
        }
        back
    }
}

/// A wait of `ROUND_SOON` at most, from `before` to `now` on the clock, took far longer: the device slept, or the system
/// froze the app (a phone).
pub fn slept(before: i64, now: i64) -> bool {
    now - before >= 3 * ROUND_SOON
}

/// This device's mDNS TXT words.
pub fn txt(card: &Card, offering: bool, auto: bool, stamp: Option<&str>) -> Vec<(&'static str, String)> {
    let mut words = vec![("v", VERSION.to_string()), ("id", card.id.clone()), ("n", card.name.clone()), ("o", card.os.word().into()), ("f", card.form.word().into())];
    if offering {
        words.push(("c", "1".into()));
    }
    if auto {
        words.push(("a", "1".into()));
        words.push(("l", "1".into()));
    }
    if let Some(s) = stamp {
        words.push(("s", s.to_string()));
    }
    words
}

/// Another device's TXT words (`get` reads one); None when not version 2 or not well formed.
pub fn heard(get: impl Fn(&str) -> Option<String>) -> Option<Heard> {
    if get("v")? != VERSION {
        return None;
    }
    let card = Card { id: get("id")?, name: get("n")?, os: Os::from_word(&get("o")?)?, form: Form::from_word(&get("f")?)? }.checked()?;
    let stamp = get("s").filter(|s| s.len() == 12 && s.bytes().all(|b| b.is_ascii_hexdigit()));
    Some(Heard { card, offering: get("c").as_deref() == Some("1"), auto: get("a").as_deref() == Some("1"), stamp, live: get("l").as_deref() == Some("1") })
}

/// A snapshot's stamp: 12 hex of SHA-256 of its bytes (its time left out by the caller).
pub fn stamp(bytes: &[u8]) -> String {
    Sha256::digest(bytes).iter().take(6).map(|b| format!("{b:02x}")).collect()
}

/// What a QR code holds: the code, where the device showing it listens, its id. IPv4 private addresses only.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct PairLink {
    pub code: String,
    pub hosts: Vec<SocketAddrV4>,
    pub id: String,
}

impl PairLink {
    pub fn text(&self) -> String {
        let hosts: Vec<String> = self.hosts.iter().map(ToString::to_string).collect();
        format!("{PAIR_LINK}c={}&h={}&i={}", self.code, hosts.join(","), self.id)
    }

    pub fn parse(text: &str) -> Option<PairLink> {
        let query = text.trim().strip_prefix(PAIR_LINK)?;
        let get = |k: &str| query.split('&').find_map(|kv| kv.strip_prefix(k)?.strip_prefix('='));
        let code = get("c").filter(|c| is_code(c))?.to_string();
        let id = get("i").filter(|i| device_file(i).is_some())?.to_string();
        let hosts: Option<Vec<SocketAddrV4>> = get("h")?.split(',').map(|h| h.parse().ok().filter(|a: &SocketAddrV4| private(IpAddr::V4(*a.ip())))).collect();
        let hosts = hosts.filter(|h| !h.is_empty() && h.len() <= ADDRS_MAX)?;
        Some(PairLink { code, hosts, id })
    }
}

pub fn is_code(code: &str) -> bool {
    code.len() == 6 && code.bytes().all(|b| b.is_ascii_digit())
}

/// Both automatic: the bigger id starts too once a sync has been due here this long without the other starting it (a
/// phone asleep in the background, ms). Twice what an awake one takes at most (`ROUND_SOON`).
pub const GRACE: i64 = 2 * ROUND_SOON;

/// Starts an automatic sync with a trusted device: only when this one syncs automatically, and when both do, the smaller
/// id (one sync, not two crossing), or this one after `waited` (ms due here) reached `GRACE`.
pub fn starts(me: &str, auto: bool, peer: &str, peer_auto: bool, waited: i64) -> bool {
    auto && (!peer_auto || me < peer || waited >= GRACE)
}

/// A trusted device, as kept here (the `sync` config row; its pair key is in the keychain).
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Peer {
    pub card: Card,
    /// Paired (unix ms).
    pub added: i64,
    /// Last good sync (unix ms).
    #[serde(default)]
    pub synced: Option<i64>,
    /// Where it was last reached ("ip:port"), newest first.
    #[serde(default)]
    pub addrs: Vec<String>,
    /// Its stamp at the last merge.
    #[serde(default)]
    pub merged: Option<String>,
    /// This device's stamp at the last send.
    #[serde(default)]
    pub sent: Option<String>,
    /// It said it no longer knows this device (forgot it): pair again. Asked again now and then (`tries`): a sync that
    /// works clears it.
    #[serde(default)]
    pub refused: bool,
    /// The file wire its last intro said it speaks (`Intro::files`): 0 = it can't receive files (an older Legato, a phone).
    #[serde(default)]
    pub files: u32,
}

impl Peer {
    /// An automatic sync is due: its stamp moved since the last merge, this one's since the last send, it says no stamp
    /// and the last sync is 10 minutes old, or it said no last time.
    pub fn due(&self, theirs: Option<&str>, mine: &str, now: i64) -> bool {
        if self.refused {
            return true;
        }
        let pull = theirs.is_none() && self.synced.is_none_or(|t| now - t >= PULL_EVERY);
        pull || theirs.is_some_and(|t| self.merged.as_deref() != Some(t)) || self.sent.as_deref() != Some(mine)
    }

    /// One due may be tried now: each round when it is `there` (heard, or it answers: `Asked`), not when it is away. One
    /// that said no isn't asked whether it is there: every 10 minutes at most, `last` tried then.
    pub fn tries(&self, there: bool, last: Option<i64>, now: i64) -> bool {
        if !self.refused {
            return there;
        }
        (there || !self.addrs.is_empty()) && last.is_none_or(|t| t > now || now - t >= PULL_EVERY)
    }

    /// Where to try it, in order: where it last `answered`, where mDNS hears it, where it was last reached. Private ones.
    /// Answered at an address mDNS no longer names, it has moved: the new ones first, a try at the old one waits for long.
    pub fn addresses(&self, heard: &[SocketAddr], answered: Option<SocketAddr>) -> Vec<SocketAddr> {
        let heard = &heard[..heard.len().min(HEARD_MAX)];
        let first = answered.filter(|a| heard.is_empty() || heard.contains(a));
        let reached = self.addrs.iter().filter_map(|a| a.parse().ok());
        let mut out = Vec::new();
        for addr in first.into_iter().chain(heard.iter().copied()).chain(answered).chain(reached) {
            if private(addr.ip()) && !out.contains(&addr) {
                out.push(addr);
            }
        }
        out
    }

    /// `addr` first, the oldest dropped past 4.
    pub fn reached_at(&mut self, addr: &str) {
        self.addrs.retain(|a| a != addr);
        self.addrs.insert(0, addr.to_string());
        self.addrs.truncate(ADDRS_MAX);
    }
}

/// One row of Settings › Sync Mode › Your devices.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, ts_rs::TS)]
#[serde(rename_all = "camelCase")]
#[ts(export, rename = "SyncDeviceRow")]
pub struct Row {
    pub id: String,
    pub name: String,
    pub os: Os,
    pub form: Form,
    /// Paired and trusted: no code.
    pub trusted: bool,
    /// On this network now.
    pub here: bool,
    /// Showing a code now.
    pub offering: bool,
    /// Last good sync (unix ms).
    pub synced: Option<i64>,
    /// It forgot this device: pair again.
    pub refused: bool,
}

/// Trusted devices first (here before away, then by name), then the others heard here (showing a code first). `reached`
/// = when one was last reached over TCP.
pub fn rows(me: &str, peers: &[Peer], heard: &[Heard], reached: impl Fn(&str) -> Option<i64>, now: i64) -> Vec<Row> {
    let near = |id: &str| heard.iter().any(|h| h.card.id == id) || reached(id).is_some_and(|t| now - t < HERE_FOR);
    let mut out: Vec<Row> = peers
        .iter()
        .map(|p| {
            let card = heard.iter().find(|h| h.card.id == p.card.id).map_or(&p.card, |h| &h.card);
            Row { id: p.card.id.clone(), name: card.name.clone(), os: card.os, form: card.form, trusted: true, here: near(&p.card.id), offering: false, synced: p.synced, refused: p.refused }
        })
        .collect();
    out.extend(heard.iter().filter(|h| h.card.id != me && !peers.iter().any(|p| p.card.id == h.card.id)).map(|h| Row {
        id: h.card.id.clone(),
        name: h.card.name.clone(),
        os: h.card.os,
        form: h.card.form,
        trusted: false,
        here: true,
        offering: h.offering,
        synced: None,
        refused: false,
    }));
    out.sort_by_key(|r| (!r.trusted, !r.here, !r.offering, r.name.to_lowercase()));
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    const A: &str = "0123456789abcdef0123456789abcdef";
    const B: &str = "fedcba9876543210fedcba9876543210";

    fn card(id: &str, name: &str) -> Card {
        Card { id: id.into(), name: name.into(), os: Os::Android, form: Form::Phone }
    }

    /// Device `n` as heard, and its address.
    fn nth(n: usize) -> (Heard, Vec<SocketAddr>) {
        (Heard { card: card(&format!("{n:032x}"), "Phone"), offering: true, auto: true, stamp: None, live: true }, vec![SocketAddr::from(([192, 168, 1, 2], n as u16))])
    }

    #[test]
    fn the_devices_heard_last_are_kept_and_the_paired_ones_always() {
        let mut near = Near::default();
        let paired = |id: &str| id == format!("{:032x}", 0);
        let hear = |near: &mut Near, n: usize| {
            let (device, addrs) = nth(n);
            near.hear(device, addrs, paired)
        };
        for n in 0..=NEAR_MAX {
            assert_eq!(hear(&mut near, n), None);
        }
        assert_eq!(near.len(), NEAR_MAX + 1, "the paired one beside the most kept");
        // Heard again: known, and no longer the one heard longest ago.
        assert_eq!(hear(&mut near, 1), Some(nth(1).0));
        for n in 1_000..3_000 {
            hear(&mut near, n);
            hear(&mut near, 1);
        }
        assert_eq!(near.len(), NEAR_MAX + 1);
        let kept = |near: &Near, n: usize| near.contains_key(&format!("{n:032x}"));
        assert!(kept(&near, 0) && kept(&near, 1) && kept(&near, 2_999) && !kept(&near, 2) && !kept(&near, 1_000));
        near.lose(&format!("{:032x}", 1));
        assert!(!kept(&near, 1) && near.order.len() == near.len());
    }

    #[test]
    fn the_interface_is_told_at_once_then_twice_a_second_at_most() {
        let mut told = Told::default();
        assert_eq!(told.moved(10_000), Some(0));
        assert_eq!(told.moved(10_100), Some(400));
        assert!((10_101..10_500).all(|now| told.moved(now).is_none()), "the one on its way says it all");
        told.told();
        assert_eq!(told.moved(10_501), Some(499));
        told.told();
        assert_eq!((told.moved(20_000), told.moved(3_000)), (Some(0), Some(0)), "quiet since, then the clock set back");
    }

    #[test]
    fn one_address_uses_up_its_own_tries_only() {
        let from = |n: u8| IpAddr::from([192, 168, 1, n]);
        let mut wrong = WrongCodes::default();
        for _ in 0..WRONG_EACH {
            assert!(wrong.takes(from(1)) && !wrong.count(from(1)));
        }
        assert!(!wrong.takes(from(1)) && wrong.takes(from(2)));
        let closed: Vec<bool> = (2..5).flat_map(|n| [n; WRONG_EACH]).map(|n| wrong.count(from(n))).collect();
        assert_eq!(closed.iter().position(|closed| *closed), Some(WRONG_ALL - WRONG_EACH - 1));
    }

    fn peer(id: &str, name: &str) -> Peer {
        Peer { card: card(id, name), added: 0, synced: None, addrs: vec![], merged: None, sent: None, refused: false, files: 0 }
    }

    #[test]
    fn forms_follow_the_system_and_battery() {
        assert_eq!(Form::of(Os::Windows, false), Form::Tower);
        assert_eq!(Form::of(Os::Windows, true), Form::Laptop);
        assert_eq!(Form::of(Os::Linux, false), Form::Tower);
        assert_eq!(Form::of(Os::Macos, false), Form::Desktop);
        assert_eq!(Form::of(Os::Macos, true), Form::Laptop);
        assert_eq!(Form::of(Os::Android, true), Form::Phone);
        assert_eq!(Form::of(Os::Ios, false), Form::Phone);
        for (o, w) in OSES {
            assert_eq!(Os::from_word(w), Some(o));
            assert_eq!(o.word(), w);
        }
        for (f, w) in FORMS {
            assert_eq!(Form::from_word(w), Some(f));
        }
    }

    #[test]
    fn mdns_words_read_back_and_bad_ones_are_dropped() {
        let me = Card { id: A.into(), name: "TOUR-SALON".into(), os: Os::Windows, form: Form::Tower };
        let words: HashMap<&str, String> = txt(&me, true, true, Some("0123456789ab")).into_iter().collect();
        let h = heard(|k| words.get(k).cloned()).unwrap();
        assert_eq!(h, Heard { card: me.clone(), offering: true, auto: true, stamp: Some("0123456789ab".into()), live: true });
        let quiet: HashMap<&str, String> = txt(&me, false, false, None).into_iter().collect();
        let h = heard(|k| quiet.get(k).cloned()).unwrap();
        assert!(!h.offering && !h.auto && h.stamp.is_none() && !h.live, "manual: no live pushes either");
        for (k, v) in [("v", "3"), ("id", "not-an-id"), ("o", "beos"), ("f", "watch"), ("n", "\u{7}  ")] {
            let mut bad = words.clone();
            bad.insert(k, v.into());
            assert!(heard(|k| bad.get(k).cloned()).is_none(), "{k}={v}");
        }
        let mut odd = words.clone();
        odd.insert("s", "not hex at all".into());
        assert_eq!(heard(|k| odd.get(k).cloned()).unwrap().stamp, None, "a bad stamp is no stamp");
        odd.insert("n", format!("{}\u{1b}[31m", "x".repeat(80)));
        assert_eq!(heard(|k| odd.get(k).cloned()).unwrap().card.name, "x".repeat(60), "cut, no control characters");
    }

    #[test]
    fn stamps_are_twelve_hex_of_sha256() {
        assert_eq!(stamp(b""), "e3b0c44298fc");
        assert_ne!(stamp(b"a"), stamp(b"b"));
    }

    #[test]
    fn pair_links_read_back_private_addresses_only() {
        let link = PairLink { code: "042917".into(), hosts: vec!["192.168.1.20:47822".parse().unwrap(), "10.0.0.7:47822".parse().unwrap()], id: A.into() };
        let text = link.text();
        assert_eq!(text, format!("legato://pair?c=042917&h=192.168.1.20:47822,10.0.0.7:47822&i={A}"));
        assert_eq!(PairLink::parse(&format!("  {text}\n")), Some(link));
        for bad in [
            format!("legato://pair?c=42917&h=192.168.1.20:47822&i={A}"),
            format!("legato://pair?c=042917&h=8.8.8.8:47822&i={A}"),
            format!("legato://pair?c=042917&h=&i={A}"),
            format!("legato://pair?c=042917&h=192.168.1.2:1,192.168.1.3:1,192.168.1.4:1,192.168.1.5:1,192.168.1.6:1&i={A}"),
            "legato://pair?c=042917&h=192.168.1.20:47822&i=nope".to_string(),
            format!("legato://playlist/c=042917&h=192.168.1.20:47822&i={A}"),
            format!("https://example.com/?c=042917&h=192.168.1.20:47822&i={A}"),
        ] {
            assert_eq!(PairLink::parse(&bad), None, "{bad}");
        }
    }

    #[test]
    fn a_change_wakes_the_round_once_settled_never_in_a_loop() {
        let last = 1_000_000;
        let g = ROUND_SOON;
        assert!(!round_now(last + 59_999, last, None, false, g) && round_now(last + ROUND_EVERY, last, None, false, g), "nothing new: every minute");
        assert!(round_now(last + ROUND_SOON, last, None, true, ROUND_EVERY), "a trusted device moved: soon, whatever the gap");
        assert!(!round_now(last + ROUND_SOON - 1, last, None, true, g), "never two rounds closer than ROUND_SOON");
        assert!(!round_now(last + 10_000, last, Some(last + 9_000), false, g), "still changing here: wait");
        assert!(round_now(last + 10_000, last, Some(last + 10_000 - SETTLE), false, g), "settled: now");
        assert!(!round_now(last + 10_000, last, Some(last + 10_000 - SETTLE), false, 20_000), "settled, but within the gap");
        assert!(round_now(0, i64::MIN, None, false, g), "the first round");
    }

    #[test]
    fn changes_that_keep_coming_space_the_rounds_out() {
        // An import writing every 3 s for 10 minutes: rounds at 5, 10, 20, 40, then every 60 s, not 120 of them.
        let (mut gap, mut seen, mut last, mut rounds) = (ROUND_SOON, i64::MIN, 0, 0);
        for t in (3_000..600_000).step_by(1_000) {
            let change = t - t % 3_000;
            if change > seen {
                gap = change_gap(gap, change.saturating_sub(seen));
                seen = change;
            }
            if round_now(t, last, Some(seen), false, gap) {
                (gap, last, rounds) = ((gap * 2).min(ROUND_EVERY), t, rounds + 1);
            }
        }
        assert!(rounds <= 14, "{rounds} rounds");
        assert_eq!(change_gap(ROUND_EVERY, ROUND_EVERY), ROUND_SOON, "a change after a quiet minute: soon again");
        assert_eq!(change_gap(40_000, 3_000), 40_000, "changes still coming: the gap stays");
    }

    #[test]
    fn a_device_heard_again_wakes_only_when_it_moved() {
        let card = Card { id: A.into(), name: "PC".into(), os: Os::Windows, form: Form::Tower };
        let h = Heard { card, offering: false, auto: true, stamp: Some("aaaaaaaaaaaa".into()), live: true };
        assert!(h.wakes(None), "new on the network");
        assert!(!h.wakes(Some(&h)), "the same words announced again");
        assert!(h.wakes(Some(&Heard { stamp: Some("bbbbbbbbbbbb".into()), ..h.clone() })), "its stamp moved");
        assert!(h.wakes(Some(&Heard { auto: false, ..h.clone() })), "it turned automatic");
        assert!(!h.wakes(Some(&Heard { offering: true, ..h.clone() })), "a code shown is no sync");
    }

    #[test]
    fn live_pushes_stop_while_changes_keep_coming() {
        let mut recent = Vec::new();
        assert!((0..LIVE_PER_MINUTE as i64).all(|i| live_now(&mut recent, i * 1000)), "a few likes: each pushed");
        assert!(!live_now(&mut recent, 20_000), "an import: the round's");
        assert!(live_now(&mut recent, 60_000), "a minute after the first: pushed again");
    }

    /// Asks a device every second as the loop does, `answer` saying whether it is there: when it was asked.
    fn asks(asked: &mut Asked, heard: bool, looked: i64, secs: std::ops::Range<i64>, answer: impl Fn(i64) -> bool) -> Vec<i64> {
        let mut out = Vec::new();
        for s in secs {
            if asked.due(heard, looked, s * 1000) {
                asked.asking(s * 1000);
                asked.heard_back(answer(s));
                out.push(s);
            }
        }
        out
    }

    #[test]
    fn a_device_not_heard_is_asked_after_seconds_then_minutes() {
        let mut a = Asked::default();
        assert_eq!(asks(&mut a, false, 0, 100..2_500, |_| false), [100, 105, 115, 135, 175, 255, 415, 735, 1_335, 1_935]);
        assert!(!a.there());
        a.again();
        assert_eq!(asks(&mut a, false, 0, 2_500..2_516, |_| false), [2_500, 2_505, 2_515], "this device moved or woke: at once, the short waits again");
        // It is back, nothing heard (multicast blocked): seen at the next try, then a light check.
        assert_eq!(asks(&mut a, false, 0, 2_516..2_780, |_| true), [2_535, 2_655, 2_775]);
        assert!(a.there());
    }

    #[test]
    fn a_device_heard_is_asked_once_unless_the_list_is_looked_at() {
        let mut a = Asked::default();
        assert_eq!(asks(&mut a, true, 0, 100..10_000, |_| true), [100], "no traffic while mDNS hears it");
        assert_eq!(asks(&mut a, true, 10_000_000, 10_000..10_040, |_| true), [10_000, 10_010], "looked at: every 10 s, until 15 s after");
    }

    #[test]
    fn a_device_leaves_after_two_misses_or_one_once_mdns_lost_it() {
        let mut a = Asked::default();
        assert_eq!(a.heard_back(true), Turn::Came);
        assert_eq!((a.heard_back(false), a.heard_back(true)), (Turn::Same, Turn::Same), "one lost packet");
        assert_eq!((a.heard_back(false), a.heard_back(false), a.heard_back(false)), (Turn::Same, Turn::Left, Turn::Same));
        assert!(a.lost(), "mDNS and the direct question agree");
        a.heard_back(true);
        a.asking(1_000);
        assert!(!a.lost() && a.due(false, 0, 1_001) && !a.there(), "asked at once, no sync meanwhile");
        assert_eq!((a.heard_back(true), a.there()), (Turn::Same, true), "multicast lost, the device still there");
        assert!(!a.lost());
        assert_eq!(a.heard_back(false), Turn::Left);
    }

    #[test]
    fn a_question_is_asked_back_never_in_a_loop() {
        let mut a = Asked::default();
        assert_eq!(asks(&mut a, false, 0, 100..800, |_| false).last(), Some(&735));
        assert!(a.asked_us(800_000) && a.due(false, 0, 800_000), "it is there: no waiting for the next try");
        a.asking(800_000);
        a.heard_back(false);
        assert!(!a.asked_us(800_000 + ROUND_SOON - 1), "asked a moment ago");
        assert!(!a.due(false, 0, 860_000), "it can't be reached from here: the long waits stay");
    }

    #[test]
    fn a_long_gap_between_two_ticks_is_a_sleep() {
        assert!(!slept(1_000, 3_000) && !slept(1_000, 6_000), "a tick, a slow one");
        assert!(slept(1_000, 61_000));
        assert!(!slept(61_000, 1_000), "the clock set back");
    }

    #[test]
    fn one_side_starts() {
        assert!(starts(A, true, B, true, 0) && !starts(B, true, A, true, 0), "both automatic: the smaller id");
        assert!(starts(B, true, A, false, 0), "only this one automatic");
        assert!(!starts(A, false, B, true, 0) && !starts(A, false, B, false, 0), "never when this one isn't");
        assert!(!starts(B, true, A, true, GRACE - 1) && starts(B, true, A, true, GRACE), "the other asleep: the bigger id after GRACE");
        assert!(!starts(B, false, A, true, GRACE), "still never when this one isn't automatic");
    }

    #[test]
    fn a_sync_is_due_when_a_stamp_moved() {
        let mut p = peer(B, "Pixel");
        p.merged = Some("aaaaaaaaaaaa".into());
        p.sent = Some("bbbbbbbbbbbb".into());
        p.synced = Some(1_000);
        assert!(!p.due(Some("aaaaaaaaaaaa"), "bbbbbbbbbbbb", 2_000), "nothing moved");
        assert!(p.due(Some("cccccccccccc"), "bbbbbbbbbbbb", 2_000), "theirs moved");
        assert!(p.due(Some("aaaaaaaaaaaa"), "dddddddddddd", 2_000), "mine moved");
        assert!(!p.due(None, "bbbbbbbbbbbb", 1_000 + PULL_EVERY - 1), "no stamp heard, synced lately");
        assert!(p.due(None, "bbbbbbbbbbbb", 1_000 + PULL_EVERY), "no stamp heard for 10 minutes");
        p.refused = true;
        assert!(p.due(Some("aaaaaaaaaaaa"), "bbbbbbbbbbbb", 2_000), "it said no: asked again, even with nothing moved");
    }

    #[test]
    fn a_device_there_is_tried_each_round_one_that_said_no_every_ten_minutes() {
        let mut p = peer(B, "Phone");
        assert!(p.tries(true, Some(1_000), 1_001), "there: each round");
        p.refused = true;
        assert!(!p.tries(false, None, 1_000), "no address known");
        p.reached_at("192.168.1.2:47822");
        for there in [true, false] {
            assert!(!p.tries(there, Some(1_000), 999 + PULL_EVERY));
            assert!(p.tries(there, Some(1_000), 1_000 + PULL_EVERY));
        }
        p.refused = false;
        assert!(!p.tries(false, None, 1_000), "away");
    }

    #[test]
    fn a_clock_set_back_stops_neither_the_rounds_nor_the_questions() {
        let (before, now) = (10_000_000, 10_000_000 - 3_600_000);
        assert!(round_now(now, before, None, false, ROUND_SOON));
        let mut asked = Asked::default();
        asked.asking(before);
        assert!(asked.due(false, 0, now));
        let mut p = peer(B, "Phone");
        p.reached_at("192.168.1.2:47822");
        p.refused = true;
        assert!(p.tries(false, Some(before), now));
    }

    #[test]
    fn a_device_is_tried_where_it_is_now_before_where_it_was() {
        let at = |host: u8| SocketAddr::from(([192, 168, 1, host], 47822));
        let mut p = peer(B, "Pixel");
        p.reached_at("192.168.1.9:47822");
        p.reached_at("8.8.8.8:47822");
        assert_eq!(p.addresses(&[], None), [at(9)], "only this network's");
        assert_eq!(p.addresses(&[], Some(at(7))), [at(7), at(9)], "mDNS hears nothing: where it answered");
        assert_eq!(p.addresses(&[at(5), at(7)], Some(at(7))), [at(7), at(5), at(9)], "on two adapters: the one that answers");
        assert_eq!(p.addresses(&[at(5)], Some(at(7))), [at(5), at(7), at(9)], "it moved");
        let long: Vec<SocketAddr> = (20..220).map(at).collect();
        assert_eq!(p.addresses(&long, None).len(), HEARD_MAX + 1);
    }

    #[test]
    fn addresses_newest_first_four_kept() {
        let mut p = peer(B, "Pixel");
        for a in ["1", "2", "3", "4", "5", "3"] {
            p.reached_at(a);
        }
        assert_eq!(p.addrs, ["3", "5", "4", "2"]);
    }

    #[test]
    fn rows_put_trusted_first_then_who_is_here() {
        let peers = [peer(B, "zed phone"), peer("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa", "Laptop"), peer("bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb", "Away")];
        let near = |id: &str, name: &str, offering: bool| Heard { card: card(id, name), offering, auto: true, stamp: None, live: true };
        let heard = [
            near(A, "Me", false),
            near(B, "Zed Phone (renamed)", false),
            near("cccccccccccccccccccccccccccccccc", "Kitchen", false),
            near("dddddddddddddddddddddddddddddddd", "New PC", true),
        ];
        let reached = |id: &str| (id == "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa").then_some(10_000 - HERE_FOR + 1);
        let r = rows(A, &peers, &heard, reached, 10_000);
        let names: Vec<(&str, bool, bool)> = r.iter().map(|r| (r.name.as_str(), r.trusted, r.here)).collect();
        assert_eq!(names, [("Laptop", true, true), ("Zed Phone (renamed)", true, true), ("Away", true, false), ("New PC", false, true), ("Kitchen", false, true)]);
        assert!(r[3].offering && !r[4].offering);
        assert!(!r.iter().any(|r| r.id == A), "never this device");
        let later = rows(A, &peers, &heard, reached, 10_000 + HERE_FOR);
        assert!(!later.iter().find(|r| r.name == "Laptop").unwrap().here, "reached 3 minutes ago, not heard: away");
    }
}
