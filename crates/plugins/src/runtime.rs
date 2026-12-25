//! One plugin = one thread with its own QuickJS runtime: 64 MB of memory, 1 s per entry (an event, a reply, a timer)
//! before it's interrupted, nothing but the `app` bridge (`theme` for a theme's code). Calls leave as `Call`s (permission
//! checked here first); answers and events come back through `Running`.

use crate::manifest::Manifest;
use crate::perms::{Kind, Permission, Route};
use crate::theme::ThemeScript;
use rquickjs::{CatchResultExt, Context, Ctx, Function, Runtime};
use serde_json::{Value, json};
use std::cell::{Cell, RefCell};
use std::collections::BTreeMap;
use std::rc::Rc;
use std::sync::{Arc, Mutex};
use std::sync::atomic::{AtomicU64, Ordering};
use std::sync::mpsc::{self, Receiver, RecvTimeoutError, Sender};
use std::thread::JoinHandle;
use std::time::{Duration, Instant};

const PRELUDE: &str = include_str!("prelude.js");
const MEMORY: usize = 64 << 20;
const STACK: usize = 1 << 20;
/// One entry into the plugin's code may run this long.
const BUDGET: Duration = Duration::from_secs(1);
/// Interrupted this many times: stopped.
const MAX_OVERRUNS: u32 = 3;
const MAX_PENDING: usize = 256;
const MAX_TIMERS: usize = 64;
const MIN_INTERVAL_MS: u64 = 50;
/// A single timer waits this long at least, as a browser's nested ones: one that sets itself again at 0 would keep a core
/// busy.
const MIN_DELAY_MS: u64 = 4;
/// Notes (calls nothing answers: the visualizer's drawings): this many a second, each this big at most.
const MAX_NOTES: u32 = 60;
/// A theme's notes are its CSS variables: fewer, each one restyles the app.
const MAX_THEME_NOTES: u32 = 30;
const MAX_NOTE_BYTES: usize = 256 << 10;

/// A plugin asks the app for something (permission already granted).
#[derive(Debug, Clone, PartialEq)]
pub struct Call {
    pub plugin: String,
    pub id: u64,
    pub method: String,
    pub args: Value,
    pub route: Route,
}

/// The app side: carries calls out, keeps logs, hears about crashes.
pub trait Outbox: Send + Sync + 'static {
    fn call(&self, call: Call);
    fn log(&self, plugin: &str, level: &str, text: &str);
    fn stopped(&self, plugin: &str, error: Option<String>);
}

enum Msg {
    Event(String, Value),
    Reply(u64, Result<Value, String>),
    /// The visualizer's latest frame waits in `Running`'s slot.
    Frame,
    Stop,
}

/// A started plugin.
pub struct Running {
    pub manifest: Manifest,
    kind: Kind,
    granted: Vec<Permission>,
    tx: Sender<Msg>,
    thread: Option<JoinHandle<()>>,
    /// The visualizer's frame not yet handed to the plugin: one at most, the latest.
    frame: Arc<Mutex<Option<Value>>>,
}

impl Running {
    /// Starts `code` with the permissions the user approved (a subset of the manifest's).
    pub fn start(manifest: Manifest, granted: Vec<Permission>, code: String, app_version: &str, out: Arc<dyn Outbox>) -> Self {
        Self::spawn(Kind::Plugin, manifest, granted, code, app_version, out)
    }

    /// Starts a theme's code with the permissions the user approved: only those the script asks for count.
    pub fn start_theme(theme_id: &str, name: &str, script: ThemeScript, approved: &[Permission], app_version: &str, out: Arc<dyn Outbox>) -> Self {
        let manifest = script.manifest(theme_id, name);
        let granted = script.permissions.iter().filter(|asked| approved.contains(asked)).cloned().collect();
        Self::spawn(Kind::Theme, manifest, granted, script.code, app_version, out)
    }

    fn spawn(kind: Kind, manifest: Manifest, granted: Vec<Permission>, code: String, app_version: &str, out: Arc<dyn Outbox>) -> Self {
        let (tx, rx) = mpsc::channel();
        let frame = Arc::new(Mutex::new(None));
        let (m, g, v, slot) = (manifest.clone(), granted.clone(), app_version.to_string(), frame.clone());
        let thread = std::thread::Builder::new()
            .name(format!("plugin {}", manifest.id))
            .spawn(move || {
                let id = m.id.clone();
                let error = run(kind, m, g, code, &v, out.clone(), rx, slot).err();
                out.stopped(&id, error);
            })
            .ok();
        Self { manifest, kind, granted, tx, thread, frame }
    }

    /// An app event, if the plugin may hear it.
    pub fn event(&self, name: &str, payload: Value) {
        if self.kind.may_receive(&self.granted, name) {
            let _ = self.tx.send(Msg::Event(name.into(), payload));
        }
    }

    /// The visualizer's frame, if the plugin may hear it. Never queued: the latest waits, alone; a plugin slower than
    /// the frames skips some.
    pub fn frame(&self, payload: Value) {
        if !self.kind.may_receive(&self.granted, "visualizer") {
            return;
        }
        let was_empty = self.frame.lock().unwrap().replace(payload).is_none();
        if was_empty {
            let _ = self.tx.send(Msg::Frame);
        }
    }

    pub fn reply(&self, id: u64, result: Result<Value, String>) {
        let _ = self.tx.send(Msg::Reply(id, result));
    }

    pub fn granted(&self) -> &[Permission] {
        &self.granted
    }
}

impl Drop for Running {
    fn drop(&mut self) {
        let _ = self.tx.send(Msg::Stop);
        // Not joined: a plugin stuck in a long call is interrupted within BUDGET and exits by itself.
        drop(self.thread.take());
    }
}

#[derive(Default)]
struct Timers {
    next: u64,
    due: BTreeMap<(Instant, u64), (u64, bool)>,
}

impl Timers {
    fn set(&mut self, ms: u64, repeat: bool) -> Option<u64> {
        if self.due.len() >= MAX_TIMERS {
            return None;
        }
        self.next += 1;
        let ms = ms.max(if repeat { MIN_INTERVAL_MS } else { MIN_DELAY_MS });
        self.due.insert((Instant::now() + Duration::from_millis(ms), self.next), (ms, repeat));
        Some(self.next)
    }

    fn clear(&mut self, id: u64) {
        self.due.retain(|(_, i), _| *i != id);
    }

    fn first(&self) -> Option<Instant> {
        self.due.keys().next().map(|(at, _)| *at)
    }

    /// Timers due now (repeating ones put back).
    fn fire(&mut self) -> Vec<u64> {
        let now = Instant::now();
        let mut out = Vec::new();
        while let Some(((at, id), (ms, repeat))) = self.due.first_key_value().map(|(k, v)| (*k, *v)) {
            if at > now {
                break;
            }
            self.due.remove(&(at, id));
            if repeat {
                self.due.insert((now + Duration::from_millis(ms), id), (ms, repeat));
            }
            out.push(id);
        }
        out
    }
}

/// Message of what the plugin threw.
fn thrown(ctx: &Ctx, e: rquickjs::Error) -> String {
    match e {
        rquickjs::Error::Exception => described(ctx.catch()),
        e => e.to_string(),
    }
}

/// What was thrown, as the plugin's log says it.
fn described(v: rquickjs::Value) -> String {
    v.as_exception().map(|x| format!("{}{}", x.message().unwrap_or_default(), x.stack().map(|s| format!("\n{s}")).unwrap_or_default())).unwrap_or_else(|| format!("{v:?}"))
}

#[allow(clippy::too_many_arguments)]
fn run(kind: Kind, m: Manifest, granted: Vec<Permission>, code: String, app_version: &str, out: Arc<dyn Outbox>, rx: Receiver<Msg>, frame: Arc<Mutex<Option<Value>>>) -> Result<(), String> {
    let rt = Runtime::new().map_err(|e| e.to_string())?;
    rt.set_memory_limit(MEMORY);
    rt.set_max_stack_size(STACK);
    let start = Instant::now();
    let deadline = Arc::new(AtomicU64::new(u64::MAX));
    let d = deadline.clone();
    rt.set_interrupt_handler(Some(Box::new(move || start.elapsed().as_millis() as u64 > d.load(Ordering::Relaxed))));
    let arm = || deadline.store((start.elapsed() + BUDGET).as_millis() as u64, Ordering::Relaxed);
    let disarm = || deadline.store(u64::MAX, Ordering::Relaxed);
    let ctx = Context::full(&rt).map_err(|e| e.to_string())?;
    let timers = Rc::new(RefCell::new(Timers::default()));
    let pending = Rc::new(Cell::new(0usize));
    let next_call = Rc::new(Cell::new(0u64));
    let notes = Rc::new(Cell::new((Instant::now(), 0u32)));

    let note_cap = match kind {
        Kind::Plugin => MAX_NOTES,
        Kind::Theme => MAX_THEME_NOTES,
    };

    // Host function: every call from the plugin. Answers JSON: {ok}, {pending: id} or {err}.
    let host = {
        let (timers, pending, next_call, out, plugin, notes) = (timers.clone(), pending.clone(), next_call.clone(), out.clone(), m.id.clone(), notes.clone());
        move |method: String, args: String| -> String {
            let size = args.len();
            let args: Value = serde_json::from_str(&args).unwrap_or(Value::Null);
            let answer = match method.as_str() {
                "timer.set" => match timers.borrow_mut().set(args["ms"].as_u64().unwrap_or(0), args["repeat"].as_bool().unwrap_or(false)) {
                    Some(id) => json!({ "ok": id }),
                    None => json!({ "err": "Too many timers" }),
                },
                "timer.clear" => {
                    timers.borrow_mut().clear(args["id"].as_u64().unwrap_or(0));
                    json!({ "ok": null })
                }
                "log" => {
                    out.log(&plugin, args["level"].as_str().unwrap_or("info"), args["text"].as_str().unwrap_or_default());
                    json!({ "ok": null })
                }
                _ => match kind.check(&granted, &method, &args) {
                    Err(e) => json!({ "err": e }),
                    // Nothing answers a note: out at once, counted a second at a time instead.
                    Ok(Route::UiNote) => {
                        let (since, n) = notes.get();
                        let (since, n) = if since.elapsed() >= Duration::from_secs(1) { (Instant::now(), 0) } else { (since, n) };
                        notes.set((since, n));
                        if size > MAX_NOTE_BYTES {
                            json!({ "err": "Too big: 256 kB at most" })
                        } else if n >= note_cap {
                            json!({ "err": format!("Too many: {note_cap} a second at most") })
                        } else {
                            notes.set((since, n + 1));
                            out.call(Call { plugin: plugin.clone(), id: 0, method, args, route: Route::UiNote });
                            json!({ "ok": null })
                        }
                    }
                    Ok(_) if pending.get() >= MAX_PENDING => json!({ "err": "Too many calls waiting for an answer" }),
                    Ok(route) => {
                        let id = next_call.get() + 1;
                        next_call.set(id);
                        pending.set(pending.get() + 1);
                        out.call(Call { plugin: plugin.clone(), id, method, args, route });
                        json!({ "pending": id })
                    }
                },
            };
            answer.to_string()
        }
    };

    let info = json!({ "id": m.id, "api": m.api, "appVersion": app_version, "theme": kind == Kind::Theme }).to_string();
    arm();
    let started: Result<(), String> = ctx.with(|ctx| {
        let g = ctx.globals();
        g.set("__host", Function::new(ctx.clone(), host).map_err(|e| e.to_string())?).map_err(|e| e.to_string())?;
        g.set("__plugin", info).map_err(|e| e.to_string())?;
        ctx.eval::<(), _>(PRELUDE).catch(&ctx).map_err(|e| format!("prelude: {e}"))?;
        ctx.eval::<(), _>(code).map_err(|e| thrown(&ctx, e))?;
        Ok(())
    });
    started?;
    let mut overruns = 0u32;
    // The one count, for a call and for a job: interrupted MAX_OVERRUNS times, the plugin is stopped.
    let mut ran = |result: Result<(), String>| -> Result<(), String> {
        let Err(e) = result else { return Ok(()) };
        out.log(&m.id, "error", &e);
        if e.contains("interrupted") {
            overruns += 1;
            if overruns >= MAX_OVERRUNS {
                return Err("Stopped: it kept running too long".into());
            }
        }
        Ok(())
    };
    let jobs = || -> Result<(), String> {
        arm();
        // A job stopped for running too long ends the round (a throw only rejects its promise): the rest run in the next.
        let result = ctx.with(|ctx| ctx.drain_jobs().map_err(|failed| failed.into_value(&ctx).map_or_else(|e| e.to_string(), described)));
        disarm();
        result
    };
    ran(jobs())?;

    loop {
        let wait = timers.borrow().first().map_or(Duration::from_secs(3600), |at| at.saturating_duration_since(Instant::now()));
        let entries: Vec<(&str, String)> = match rx.recv_timeout(wait) {
            Ok(Msg::Stop) | Err(RecvTimeoutError::Disconnected) => return Ok(()),
            Ok(Msg::Event(name, payload)) => vec![("event", json!({ "name": name, "payload": payload }).to_string())],
            Ok(Msg::Frame) => frame.lock().unwrap().take().map(|p| vec![("event", json!({ "name": "visualizer", "payload": p }).to_string())]).unwrap_or_default(),
            Ok(Msg::Reply(id, r)) => {
                pending.set(pending.get().saturating_sub(1));
                vec![("reply", match r {
                    Ok(value) => json!({ "id": id, "ok": true, "value": value }),
                    Err(error) => json!({ "id": id, "ok": false, "error": error }),
                }
                .to_string())]
            }
            Err(RecvTimeoutError::Timeout) => timers.borrow_mut().fire().into_iter().map(|id| ("timer", json!({ "id": id }).to_string())).collect(),
        };
        for (entry, payload) in entries {
            arm();
            let r: Result<(), String> = ctx.with(|ctx| {
                let f: Function = ctx.globals().get("__dispatch").map_err(|e| e.to_string())?;
                f.call::<_, ()>((entry, payload)).map_err(|e| thrown(&ctx, e))
            });
            disarm();
            ran(r)?;
        }
        ran(jobs())?;
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::sync::Mutex;

    #[derive(Default)]
    struct Spy {
        calls: Mutex<Vec<Call>>,
        logs: Mutex<Vec<String>>,
        stopped: Mutex<Option<Option<String>>>,
    }

    impl Outbox for Spy {
        fn call(&self, call: Call) {
            self.calls.lock().unwrap().push(call);
        }
        fn log(&self, _: &str, level: &str, text: &str) {
            self.logs.lock().unwrap().push(format!("{level}: {text}"));
        }
        fn stopped(&self, _: &str, error: Option<String>) {
            *self.stopped.lock().unwrap() = Some(error);
        }
    }

    fn manifest() -> Manifest {
        Manifest::parse(r#"{"id":"test.plugin","name":"Test","version":"1","author":"me","api":1,"permissions":["player:control","ui"]}"#).unwrap()
    }

    fn wait_for(cond: impl Fn() -> bool) {
        let end = Instant::now() + Duration::from_secs(5);
        while !cond() && Instant::now() < end {
            std::thread::sleep(Duration::from_millis(10));
        }
        assert!(cond(), "timed out");
    }

    fn start(code: &str, granted: Vec<Permission>) -> (Running, Arc<Spy>) {
        let spy = Arc::new(Spy::default());
        let r = Running::start(manifest(), granted, code.into(), "1.2.3", spy.clone());
        (r, spy)
    }

    #[test]
    fn calls_go_out_and_answers_come_back() {
        let (r, spy) = start(
            "app.player.next().then((v) => console.log('next done', v)); app.library.tracks().catch((e) => console.log('refused:', e.message)); console.log(app.id, app.appVersion)",
            vec![Permission::PlayerControl],
        );
        wait_for(|| spy.calls.lock().unwrap().len() == 1);
        let call = spy.calls.lock().unwrap()[0].clone();
        assert_eq!((call.method.as_str(), call.route), ("player.next", Route::Ui));
        r.reply(call.id, Ok(json!(42)));
        wait_for(|| spy.logs.lock().unwrap().iter().any(|l| l == "info: next done 42"));
        let logs = spy.logs.lock().unwrap().join("\n");
        assert!(logs.contains("refused: Permission needed: library:read"), "{logs}");
        assert!(logs.contains("test.plugin 1.2.3"), "{logs}");
    }

    #[test]
    fn a_job_that_fails_leaves_the_others_waiting_for_the_next_round() {
        let place = |spy: &Spy, line: &str| spy.logs.lock().unwrap().iter().position(|logged| logged == line);
        // A throw inside `then` only rejects that promise: the job itself succeeds, the next one runs.
        let (_running, spy) = start("Promise.resolve().then(() => { throw new Error('x') }); Promise.resolve().then(() => console.log('after'))", vec![]);
        wait_for(|| place(&spy, "info: after").is_some());
        // A job stopped for running too long does fail: what is left runs after the next event, not before it.
        let code = "Promise.resolve().then(() => { for (;;) {} }); Promise.resolve().then(() => console.log('after')); app.on('playing', () => console.log('event'))";
        let (running, spy) = start(code, vec![Permission::PlayerRead]);
        running.event("playing", json!(true));
        wait_for(|| place(&spy, "info: after").is_some());
        assert!(place(&spy, "info: event") < place(&spy, "info: after"), "{:?}", spy.logs.lock().unwrap());
        assert!(place(&spy, "info: event").is_some(), "{:?}", spy.logs.lock().unwrap());
    }

    #[test]
    fn events_need_their_permission_and_commands_run() {
        let code = "app.on('track', (t) => console.log('track', t.title)); app.ui.addCommand({ id: 'hi', title: 'Hi', run: (c) => console.log('ran', c.trackId) })";
        let (r, spy) = start(code, vec![Permission::Ui]);
        r.event("track", json!({ "title": "Song" }));
        r.event("command", json!({ "id": "hi", "context": { "trackId": 7 } }));
        wait_for(|| spy.logs.lock().unwrap().iter().any(|l| l == "info: ran 7"));
        // No player:read: the track event never reached it.
        assert!(!spy.logs.lock().unwrap().iter().any(|l| l.contains("track Song")));
        assert_eq!(spy.calls.lock().unwrap()[0].method, "ui.addCommand");
    }

    #[test]
    fn app_api_is_the_one_the_manifest_declares() {
        let (_running, spy) = start("console.log(app.api)", vec![]);
        wait_for(|| !spy.logs.lock().unwrap().is_empty());
        assert_eq!(spy.logs.lock().unwrap()[0], "info: 1");
    }

    #[test]
    fn the_discord_example_shows_a_youtube_song_and_a_pause() {
        let manifest = Manifest::parse(include_str!("../../../examples/plugins/discord-presence/legato.manifest")).unwrap();
        let granted = manifest.permissions();
        let spy = Arc::new(Spy::default());
        let plugin = Running::start(manifest, granted, include_str!("../../../examples/plugins/discord-presence/main.js").into(), "1.0.0", spy.clone());
        // The app, faked: kept settings, a YouTube song first playing, then paused.
        let state = |playing: bool| json!({ "track": { "title": "Song", "artist": "Band", "album": null, "art": null, "youtubeId": "abc", "page": "https://www.youtube.com/watch?v=abc" }, "playing": playing, "positionMs": 1000.4, "durationMs": 200000 });
        let mut playing = true;
        let mut answered = 0;
        let mut sent: Vec<Value> = Vec::new();
        let end = Instant::now() + Duration::from_secs(5);
        while sent.len() < 2 && Instant::now() < end {
            let call = spy.calls.lock().unwrap().get(answered).cloned();
            let Some(call) = call else {
                std::thread::sleep(Duration::from_millis(10));
                continue;
            };
            answered += 1;
            let answer = match call.method.as_str() {
                "storage.get" => match call.args["key"].as_str().unwrap() {
                    "clientId" => json!("123456"),
                    "paused" => json!(true),
                    _ => Value::Null,
                },
                "player.state" => state(playing),
                "discord.set" => json!({ "connected": true, "error": null }),
                _ => Value::Null,
            };
            plugin.reply(call.id, Ok(answer));
            if call.method == "discord.set" {
                sent.push(call.args);
                if playing {
                    playing = false;
                    plugin.event("playing", json!(false));
                }
            }
        }
        assert_eq!(sent.len(), 2, "{:?}", spy.logs.lock().unwrap());
        assert_eq!(sent[0]["clientId"], "123456");
        assert_eq!(sent[0]["positionMs"], 1000);
        assert_eq!(sent[0]["art"], "https://i.ytimg.com/vi/abc/hqdefault.jpg");
        assert_eq!(sent[0]["buttons"][0], json!({ "label": "Listen on YouTube", "url": "https://www.youtube.com/watch?v=abc" }));
        assert_eq!(sent[0]["buttons"][1]["label"], "Get App On GitHub");
        assert_eq!((sent[0]["playing"].clone(), sent[1]["playing"].clone()), (json!(true), json!(false)));
    }

    #[test]
    fn timers_fire_and_clear() {
        let (_r, spy) = start("let n = 0; const id = setInterval(() => { n++; if (n === 3) { clearInterval(id); console.log('three') } }, 10); setTimeout(() => console.log('once'), 5)", vec![]);
        wait_for(|| spy.logs.lock().unwrap().iter().any(|l| l == "info: three"));
        assert!(spy.logs.lock().unwrap().contains(&"info: once".to_string()));
    }

    #[test]
    fn a_timer_set_again_at_zero_leaves_the_core_some_rest() {
        let mut timers = Timers::default();
        let asked = Instant::now();
        timers.set(0, false);
        assert!(timers.first().unwrap() >= asked + Duration::from_millis(MIN_DELAY_MS));
        assert!(timers.fire().is_empty(), "not at once");
    }

    #[test]
    fn endless_code_is_interrupted_and_stopped() {
        let (_r, spy) = start("while (true) {}", vec![]);
        wait_for(|| spy.stopped.lock().unwrap().is_some());
        let e = spy.stopped.lock().unwrap().clone().unwrap().unwrap();
        assert!(e.contains("interrupted"), "{e}");
        let (r, spy) = start("app.on('playing', () => { for (;;) {} })", vec![Permission::PlayerRead]);
        for _ in 0..MAX_OVERRUNS {
            r.event("playing", json!(true));
        }
        wait_for(|| spy.stopped.lock().unwrap().is_some());
        assert!(spy.stopped.lock().unwrap().clone().unwrap().unwrap().contains("too long"));
    }

    #[test]
    fn a_then_that_never_ends_is_stopped_like_a_call() {
        let (r, spy) = start("app.on('playing', () => { Promise.resolve().then(() => { for (;;) {} }) })", vec![Permission::PlayerRead]);
        for _ in 0..MAX_OVERRUNS {
            r.event("playing", json!(true));
        }
        wait_for(|| spy.stopped.lock().unwrap().is_some());
        assert!(spy.stopped.lock().unwrap().clone().unwrap().unwrap().contains("too long"));
        let logged = spy.logs.lock().unwrap().iter().filter(|line| line.starts_with("error: interrupted")).count();
        assert_eq!(logged, MAX_OVERRUNS as usize, "{:?}", spy.logs.lock().unwrap());
    }

    #[test]
    fn memory_is_capped_and_nothing_else_is_there() {
        let (_r, spy) = start("const a = []; try { for (;;) a.push(new Array(100000).fill(1)) } catch (e) { console.log('capped') }", vec![]);
        wait_for(|| spy.logs.lock().unwrap().iter().any(|l| l.contains("capped")) || spy.stopped.lock().unwrap().is_some());
        let (_r, spy) = start("console.log(typeof fetch, typeof require, typeof std, typeof os, typeof __host, typeof XMLHttpRequest, typeof document)", vec![]);
        wait_for(|| !spy.logs.lock().unwrap().is_empty());
        assert_eq!(spy.logs.lock().unwrap()[0], "info: undefined undefined undefined undefined undefined undefined undefined");
    }

    #[test]
    fn the_example_plugin_starts_and_draws_its_panel() {
        let m = Manifest::parse(include_str!("../../../examples/plugins/sleep-timer/plugin.json")).unwrap();
        let spy = Arc::new(Spy::default());
        let granted = m.permissions();
        let _r = Running::start(m, granted, include_str!("../../../examples/plugins/sleep-timer/main.js").into(), "1.0.0", spy.clone());
        let find = |method: &str| spy.calls.lock().unwrap().iter().find(|c| c.method == method).cloned();
        wait_for(|| find("ui.addCommand").is_some() && find("storage.get").is_some());
        _r.reply(find("storage.get").unwrap().id, Ok(json!(45)));
        wait_for(|| find("ui.setPanel").is_some());
        let tree = find("ui.setPanel").unwrap().args["tree"].clone();
        assert_eq!(tree[2]["value"], 45);
        assert!(spy.stopped.lock().unwrap().is_none(), "{:?}", spy.logs.lock().unwrap());
    }

    #[test]
    fn frames_never_queue_and_drawings_need_no_answer() {
        let code = "app.on('visualizer', (f) => { console.log('busy'); const t = Date.now(); while (Date.now() - t < 150) {} app.visualizer.draw([{ op: 'rect', n: f.n }]) })";
        let (p, spy) = start(code, vec![Permission::Visualizer]);
        p.frame(json!({ "n": 1 }));
        wait_for(|| spy.logs.lock().unwrap().iter().any(|l| l.contains("busy")));
        // While the first one draws: the second is replaced by the third.
        p.frame(json!({ "n": 2 }));
        p.frame(json!({ "n": 3 }));
        wait_for(|| spy.calls.lock().unwrap().len() >= 2);
        std::thread::sleep(Duration::from_millis(200));
        let calls = spy.calls.lock().unwrap();
        let ns: Vec<u64> = calls.iter().map(|c| c.args["list"][0]["n"].as_u64().unwrap()).collect();
        assert_eq!(ns, [1, 3]);
        assert!(calls.iter().all(|c| c.id == 0 && c.route == Route::UiNote && c.method == "visualizer.draw"));
    }

    #[test]
    fn drawings_are_capped_a_second_at_a_time() {
        let (_p, spy) = start("for (let i = 0; i < 100; i++) app.visualizer.draw([]).catch((e) => i === 99 && console.log(e.message))", vec![Permission::Visualizer]);
        wait_for(|| spy.logs.lock().unwrap().iter().any(|l| l.contains("60 a second")));
        assert_eq!(spy.calls.lock().unwrap().len(), 60);
    }

    #[test]
    fn the_rings_example_registers_its_look_and_draws_frames() {
        let m = Manifest::parse(include_str!("../../../examples/plugins/rings/plugin.json")).unwrap();
        let spy = Arc::new(Spy::default());
        let granted = m.permissions();
        let r = Running::start(m, granted, include_str!("../../../examples/plugins/rings/main.js").into(), "1.0.0", spy.clone());
        let find = |method: &str| spy.calls.lock().unwrap().iter().find(|c| c.method == method).cloned();
        wait_for(|| find("visualizer.register").is_some());
        let bands: Vec<f64> = (0..31).map(|i| f64::from(i) / 31.0).collect();
        r.frame(json!({ "bands": bands, "beat": true, "bpm": 120, "level": -14.0, "peak": -3.0 }));
        wait_for(|| find("visualizer.draw").is_some());
        let list = find("visualizer.draw").unwrap().args["list"].clone();
        assert!(list.as_array().unwrap().len() > 31, "{list}");
        assert!(spy.stopped.lock().unwrap().is_none(), "{:?}", spy.logs.lock().unwrap());
    }

    fn start_theme(code: &str, asked: &[&str], approved: &[Permission]) -> (Running, Arc<Spy>) {
        let spy = Arc::new(Spy::default());
        let script = ThemeScript::parse(&json!({ "api": 1, "code": code, "permissions": asked })).unwrap();
        let running = Running::start_theme("custom-night", "Night", script, approved, "1.2.3", spy.clone());
        (running, spy)
    }

    #[test]
    fn a_themes_code_gets_its_own_bridge_and_nothing_of_a_plugins() {
        let code = "console.log(typeof app, typeof theme.net, typeof theme.library, theme.id, theme.api); theme.layout({ v: 1 }); theme.action('next').catch((e) => console.log('refused:', e.message))";
        let (_running, spy) = start_theme(code, &[], &[Permission::PlayerControl]);
        wait_for(|| spy.logs.lock().unwrap().len() >= 2 && !spy.calls.lock().unwrap().is_empty());
        let logs = spy.logs.lock().unwrap().join("\n");
        assert!(logs.contains("undefined undefined undefined theme.custom-night 1"), "{logs}");
        // Approved but never asked for: not granted.
        assert!(logs.contains("refused: Permission needed: player:control"), "{logs}");
        let calls = spy.calls.lock().unwrap();
        assert_eq!((calls.len(), calls[0].method.as_str(), calls[0].args["layout"]["v"].as_u64()), (1, "theme.layout", Some(1)));
    }

    #[test]
    fn a_themes_events_and_variables_are_checked_and_capped() {
        let code = "theme.on('state', (s) => console.log('state', s.title)); theme.on('page', (p) => console.log('page', p.name)); for (let i = 0; i < 50; i++) theme.vars({ '--n': String(i) }).catch((e) => i === 49 && console.log(e.message))";
        let (running, spy) = start_theme(code, &["player:read"], &[]);
        wait_for(|| spy.logs.lock().unwrap().iter().any(|line| line.contains("30 a second")));
        assert_eq!(spy.calls.lock().unwrap().len(), 30);
        // Asked for but not approved: the song's event never arrives, the page's does.
        running.event("state", json!({ "title": "Song" }));
        running.event("page", json!({ "name": "home" }));
        wait_for(|| spy.logs.lock().unwrap().iter().any(|line| line == "info: page home"));
        assert!(!spy.logs.lock().unwrap().iter().any(|line| line.contains("state Song")));
    }

    #[test]
    fn a_broken_plugin_reports_why() {
        let (_r, spy) = start("throw new Error('boom')", vec![]);
        wait_for(|| spy.stopped.lock().unwrap().is_some());
        assert!(spy.stopped.lock().unwrap().clone().unwrap().unwrap().contains("boom"));
    }
}
