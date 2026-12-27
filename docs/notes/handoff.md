# Handoff

**Start here:** CLAUDE.md, then this file, then [workflow.md](workflow.md) (how the work runs), then the plan-v2
sections you need. Private notes are `docs/notes/report*.md`, on the PC that wrote them only; they are not in git.

Where the work stands, for a session with no history here. Rewrite it, short, when a branch, a release or the next step
changes; older versions are in git. Updated 2026-12-27.

## Where things stand

- **Stable v1.3.113** (2026-12-21) is what most people have; points for the next Stable count from it. **Beta v1.4.37**
  (2026-12-27, d7d9372f) is the last one; points for the next Beta count from it (after 1.3.999 comes 1.4.0).
- **The push of 2026-12-24 is in Beta v1.3.646**, each branch reviewed by another session: YouTube Music (a page for
  every album, playlist and artist, Explore, Related, the account's playlists made and edited from here, the first
  import), a new search page, Home, Settings, Add music, Now Playing and one header for every list, Volume normalisation in
  place of the two old settings, paired devices found in seconds, music in the background, a large text, a lighter launch.
- **Beta v1.3.780 adds**: the YouTube Music account's history and its lighter sync, small faults, each
  language's plural forms, Russian and Ukrainian that say "вы", code said twice, lists, accounts and files that come from
  elsewhere, the user's own servers, and the dependencies (Vite, Next.js, the release action, whose
  first real run went well: every file signed, every update address checked).
- **Beta v1.3.909 is the first one tried on a real machine before it went out** (Linux, network cut, made-up music). It
  mends what that trial found in the released versions: songs at the wrong pitch after one of another sample rate, the
  wrong title after a click, a black window, a sound output gone without a word. Also: song info written by our own
  editors (`crates/core/src/filetags/`: an edited file keeps every field Legato doesn't know; lofty only reads), pauses and
  Plays that got lost, Apple Lossless, albums in track order, shortcuts by what a key types, errors in plain words.
- **Beta v1.4.30 adds** (each lot reviewed): a server's song that survives a short network cut, imports that
  tell "no network" from "not on YouTube", Windows outputs that come back, WAV's INFO, lyrics offline, the phone's calls
  and other players (tried on the emulator). Since then, never run for real: a version whose window keeps failing can
  still update, stations that change format, Android's widgets after the app was closed, "Plays after the call", shortcuts
  set before the update.
- **Beta v1.4.37 adds** (not reviewed by another session): the songs of a long YouTube
  video picked from its pasted link; the new songs of an imported playlist no longer hidden under those added from Legato; a
  playlist's copy that keeps its date order. What is left of each: plan-v2 › Library and imports, and To try in the real app.
- **Also in v1.4.30, on the owner's yes** (2026-12-25, from pictures of the demo): Now Playing redone, the heart and Add to a
  playlist beside the title; the empty part of every bar seen on any theme (`trackOf` in `theme.ts`); lists imported with
  a count and Cancel.
- **An upgrade v1.3.113 → v1.3.909 was tried on Linux**: nothing lost. Not tried: through the app's own updater, and a big
  library's first start.
- **No virtual machine nor emulator on the owner's PC without their word** (2026-12-25): GitHub's checks decide.
- **Built, the owner's choice first**: `work/opus` (Opus files; its decoder crate dates from 2026-12-01), `work/overlap` (a real
  overlap between two files: a draft, about 700 lines once done).
- **Not merged, on purpose**: `work/site2` (a new website, for the owner's eyes first).
  `work/proto` and `work/search-design` hold prototypes, rewritten since: never merge them.
- **Shipped untried on purpose** (the owner's call): all of it was tested in code, in the demo and on GitHub, never on real
  accounts or a phone. The list to go through: [plan-v2](plan-v2.md) › To try in the real app, "New since v1.3.113" first.
- **File sync**: sending picked files works end to end in code (`docs/file-send.md`). The automatic sync of every file
  has its names, census and state (`crates/core/src/filesync/`) and nothing that calls them.
- **Linux playback**: some YouTube songs stay at state -1; they are tried again on another upload, no longer skipped for
  good. Next suspect: third-party cookies refused by WebKitGTK. Accepted as a known problem for Betas (the owner,
  2026-12-01).
- **Dependencies**: Dependabot's #103 and #105 to #107 are open; never merge #107 as it is: lofty 0.26.0 can't read some MP3s
  (its #822 and #823, fixed after it: take the version that follows). The Tauri npm packages stay on
  2.12, the minor of the Rust crate (`package.json`). zbus (5) and windows (0.62) move by hand; zbus 6 waits
  for `keyring` and Tauri's single-instance and opener plugins, which still ask for 5 (its blocking API is gone: our idle MPRIS
  connection will need a runtime that turns). #105 and #106 need code changes; #103 from 2027-01-11.

## Next, in order

1. **The owner's words on Beta v1.4.37**: a real import of a YouTube playlist, the long video's window; then v1.4.30's Now
   Playing (seen by them in pictures only).
2. **The owner tries the app**: "New since v1.3.113" first, the music in the background before all.
3. **The website**: the owner looks at `work/site2`, then it is merged.
4. **Waiting on purpose**: `work/heard` (songs played outside the library count for what comes next; **schema 29**,
   reviewed, ready), until the owner tried a Beta without it: a library's migration can't be taken back.
5. **A Stable**, once the owner tried the Beta (`release-check` › Stable gate), then winget.
6. **The phone**: the automatic file sync's Android half (MediaStore, service, switch, texts, privacy row) and every
   phone line wait for the owner's phone.
7. **macOS**: the trial `.dmg` opened on a Mac; signing waits for an Apple Developer account.

The code-quality line of plan-v2 stays open as the owner's standing ask: an audit is due after this push.

## Waiting on the owner

What to try is in the plan ("To try in the real app"), with the errands outside the code ("Waiting on the owner"). Here,
the choices:

- The logo or the grey skeletons on Home while it loads.
- Theme pictures: WebP quality 85 or 90, lossy with transparency, re-encoding short JPEGs.
- The recap's defaults: seconds per card, one song for the story, sound on, a tap moving on, the year card in January
  only, what Mute does.
- The choices sessions made alone (plan-v2 › Decisions that still hold, and "Decided alone" in the docs), Now Playing's
  words scrolling on a short window among them: each can be undone.
- Which text sorts follow which language: the library's filter, the sidebar and smart playlists differ today.
- A card's sender signed by a Discord bot needs a server, against the serverless rule.
- Whether schema 28 also clears the ids of plays whose playlist was deleted before the upgrade.
- A native reader's look at Arabic and Hebrew, and Hebrew on every surface.
- A reverse-image and trademark look for the Tilted mark on the sites that need a person (not a legal opinion).
- On a phone: the "back on screen" measure read in the log; a screenshot where the song list is barely visible.
- Flathub: the owner's own submission, in person. winget: 1.1.681 is in (2026-12-24); no
  new pull request there before the Stable that ends this push, tried and settled (the owner). Apple signing for macOS.
- The two bench runs (`pnpm bench`, `pnpm bench --lite`), and the Spotify legal questions.

## Open LOWs

- The 3 LOW findings of the Stable's security review: in the private notes only.
- The relay: one thread per connection, no cap. `sharing.rs` and `versions.rs` call `youtube::OEMBED` directly, not
  through `hosts.rs`.
- Profiles: `defaultsVersion` is shared; each save rereads `profiles.json` and rewrites `shared.json`.
- The width edge's keyboard (`ac319561`): arrow keys only, Alt ignored, Delete resets the width.
- Theme code: a small window between the sync write and `reload()` closes only with a per-theme merge in Rust.
- rpm: check that the CLI 2.12.4 that `gst_plugin::download` calls at build downloads nothing surprising.
- Docs: lines past 120 columns in `CONTRIBUTING.md`, `docs/recommendation.md`, `docs/playback.md` and `docs/design.md`;
  the loading mark's CSS comment says 37 % where the closed outline is at 35 %.
- History: a deleted playlist's id can be reused (the new name shows); at each merge, up to 50,000 UPDATEs (LOW, to
  measure on a big library). The 50,000-play merge takes 0.44 s (`98fdddb4`).

## Traps
- **A debug build says nothing about sound or CPU**: it decodes a 192 kHz file at 1.7 times real time, a release at 50. The
  Linux trial package is built as a release for that reason.
- **After a merge, check each expected commit** with `git merge-base --is-ancestor`: a branch has more than its last known one.
- Before a push that touches `ui/`: `pnpm vite build`, then `node scripts/budget.mjs` (20 s). No test covers the launch size, and
  going over it stops the Windows check before its tests (2026-12-27).
- Light local checks: vitest per file with `--maxWorkers=1`; one cargo command at a time with `CARGO_BUILD_JOBS=2`.
  No bench, no `pnpm build`, no e2e while the machine is in use.
- **Worktrees sharing one target folder give wrong Rust results**, green or red: cargo names their crates alike and
  trusts file times, so it can reuse a crate built from another branch. One cargo at a time, and touch
  `crates/*/src/lib.rs`, `src-tauri/src/lib.rs`, `main.rs` and `build.rs` of the worktree right before it, under one
  lock. A push to `platforms` checks everything without the PC.
- A push to `platforms` cancels the check that runs: an Android change cancelled that way is not compiled by the next
  one. Let it finish.
- Two branches that add the same schema number, or the same `DEFAULTS_VERSION`, merge cleanly and break libraries: one
  owner at a time.
- `git rev-parse <a> <b>` fails: one call per revision.
- Google refuses lists, radios and artist pages for 15 minutes after a refusal (`searchpace::Quiet`): never retry in
  a loop.
- **A log is not a count**: the diagnostics say a same line once a minute. Count failed songs on screen.
- **A cause is a fact only once seen** (an error code, a reproduction): a brief says which of the two it has.
- `scripts/release.mjs` knows one option, `--dry-run`: anything else runs it for real and writes the version into
  `package.json` and `tauri.conf.json`.
- The smoke test fails on any request its mock has no answer for: a page that asks a new address at launch or on Home
  needs a route in `e2e/mock.mjs` in the same change.
- **CRLF / LF**: an empty-diff `M` in `git status` is a line-ending artefact: never commit it.
- `pnpm dev` needs pnpm 11.9.0 (`packageManager`); pnpm 9 stops with "packages field missing or empty".
- `pnpm dev:lite` can't run beside `pnpm dev` (same port and exe).
- Uncommitted files in the working tree belong to other sessions: stage by name only.
- Reports (`docs/notes/report*.md`) are never staged. Before a push: a clean tree, and
  `git log --name-only --format= origin/master..HEAD | grep -i notes/report` prints nothing.

## Facts to keep
- **Playback**: external music plays through YouTube only; Spotify only reads playlists and one song's pasted link,
  found on YouTube. Local files and personal servers play directly.
- **Releasing**: a push to master is a Beta. Stable: `git fetch --tags`, `node scripts/promote.mjs --dry-run <version>`,
  then the `promote.yml` workflow. `node scripts/release.mjs --dry-run` gives the next Beta number.

## Sessions
For a new orchestrating session: read `CLAUDE.md`, this file, then the useful parts of `plan-v2.md`. One session per
model, reused: Opus designs and reviews, Sonnet builds, Haiku writes docs. One writer per file set; stage by name. Each
builder's work is reviewed by the other model before a push.

## History

Rename to Legato (2026-10-29); Stable 1.2.10 (2026-11-14); organization moved to `legato-app` (2026-11-25); Stable
v1.2.629 (2026-11-29); Beta v1.2.963 (2026-12-05); Stable v1.3.113 (2026-12-21); Betas v1.3.646, v1.3.780, v1.3.909 and v1.4.30 (2026-12-25), v1.4.37 (2026-12-27). The rest
is in the release notes and `git log`.
