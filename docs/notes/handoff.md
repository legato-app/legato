# Handoff

**Start here:** CLAUDE.md, then this file, then [workflow.md](workflow.md) (how the work runs), then the plan-v2
sections you need. Private notes are `docs/notes/report*.md`, on the PC that wrote them only; they are not in git.

Where the work stands, for a session with no history here. Rewrite it, short, when a branch, a release or the next step
changes; older versions are in git. Updated 2026-12-24.

## Where things stand

- **Stable v1.3.113** (2026-12-21) is `master` (`86a82ea4`), first a Beta, then promoted. Points for the next Beta and
  the next Stable count from it.
- **A big push is under way** (2026-12-24), YouTube Music first. Reviewed and merged into `platforms`: the plan and the
  README, Home and Search, the website, Android's share-in links, share sheet and shortcuts, the shared interface
  components, the noted bugs (devices, themes, Linux). Don't deploy the website before `work/reco` is merged: its words on radios without an account need it.
- **Being finished on `work/<name>` branches** (worktrees in `.claude/worktrees/`), in the order to merge them:
  `shell` (library, selection), `background` (the next song that didn't start with the window closed),
  `queue` (Up next, Undo), `net` (refusals, every playlist of the account), `reco` (recommendations, a song played from
  a search starts a radio), `localfiles`, `sync`, `engine`, then `ytm` (the foundation six slices build on). `proto`
  holds five interface prototypes, accepted, to be rewritten and never merged as they are.
- `queue` and `background` conflict in `step` (`player/store.ts`): keep queue's `goOn` and background's
  `if (auto) set({ awaitedId: get().playId })` before `queueEnd()`.
- **Shipped untried on purpose** (the owner's call): most of what landed since v1.2.629 was tested in code and CI only,
  never run in the app or on a phone. The list to go through: [plan-v2](plan-v2.md) › To try in the real app.
- **The plan was cleaned** (2026-12-24): open work only, by theme. The old one, with every shipped line:
  `git show v1.3.113:docs/notes/plan-v2.md`.
- **File sync**: sending picked files works end to end in code (`docs/file-send.md`). The automatic sync of every file
  has its names, census and state (`crates/core/src/filesync/`) and nothing that calls them.
- **Linux playback**: some YouTube songs stay at state -1. The likely cause was fixed on 2026-12-16; a trial that day
  still had 2 songs of 8 that never started. Next suspect: third-party cookies refused by WebKitGTK. Accepted as a known
  problem for Betas (the owner, 2026-12-01).
- **Dependencies**: Dependabot's #99 (actions), #100 (Rust), #101 (site) and #102 (app) are open. The Tauri npm packages
  stay on 2.12, the minor of the Rust crate (`package.json`). zbus (5) and windows (0.62) move by hand. mdns-sd 0.22
  fails at start when no network socket binds: the devices page shows it.
- **Code scanning**: no open alert (2026-12-24). They return when lines move.

## Next, in order

1. **Merge what is ready**, each branch reviewed first, and read GitHub's checks on `platforms`.
2. **YouTube Music**: the foundation, then a page for every album and playlist, a search that finds artists, albums and
   playlists, the full artist page, the account's library, Explore, Related.
3. **The five accepted designs**: one header for every list, Now Playing that doesn't move, Home that resumes, Settings
   with the explanation beside, Add music as one field.
4. Accepted too: remember on the device the songs played without being in the library (Clear history empties it; the next
   schema migration), and offer the even volume once.
5. **The owner tries the app**: the "To try" list, the music in the background first.
6. **The next Beta**: `platforms` to `master` on the owner's word only (`release-check` skill first; workflow.md, Push).
7. **The phone**: the automatic file sync's Android half (MediaStore, service, switch, texts, privacy row) and every
   phone line wait for the owner's phone.
8. **macOS**: the trial `.dmg` opened on a Mac; signing waits for an Apple Developer account.

The code-quality line of plan-v2 stays open as the owner's standing ask: audit again after the next big feature.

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
v1.2.629 (2026-11-29); Beta v1.2.963 (2026-12-05); Stable v1.3.113 (2026-12-21). The rest is in the release notes and
`git log`.
