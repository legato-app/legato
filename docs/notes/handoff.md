# Handoff

**Start here:** CLAUDE.md, then this file, then [workflow.md](workflow.md) (how the work runs), then the plan-v2 sections
you need. Private notes are `docs/notes/report*.md`, on the PC that wrote them only; they are not in git.

Where the work stands, for a session with no history here. Rewrite it, short, when a branch, a release or the next step
changes; older versions are in git. Updated 2026-11-29, window 10 (paused).

## Where things stand
- **Stable v1.2.629** was promoted on 2026-11-29 (tag on `436dd094`, the `promote` run green), on the owner's word.
  The owner waived gate items 4 (three days of Beta) and 7 (a real update on one PC).
  - Item 10: an Opus defensive security review found 0 HIGH, 0 MED and 3 LOW.
  - Item 5: five new e2e steps cover history, covers, paste-in-playlist, profiles and arrange. All green locally and on CI.
  - Item 3: the full local gate, run in a worktree, was green. Update signing is CI-only, by design.
  - Linux was tried from the command line only: the AppImage starts, the UI is ready, MPRIS works. The UI was not seen.
- **Beta v1.2.629** is the same code as Stable; the `release` run for it is green.
- **platforms** on origin = `b6b03f07`, `check` green. It is the next Beta's content.
- **Next Beta at 30 points** since v1.2.629 (plan-v2, S = 1, M = 2, L = 3). Count is about 0 so far.
- **Profiles** on master, slices 1 to 5. Only Main is used until a second profile exists.
- **Theme code**: slices 1 and 2 are in Stable. Slices 3 and up are no longer blocked by the Stable (plan-v2:1164).
- **The run is paused** at 70% weekly usage, until the reset on 2026-12-01 at 21:00 UTC, or until the owner says otherwise.

## Next, in order
1. **macOS** on branch `macos`, from the brief M1 to M16 in `report-inbox.md` ("macOS brief (Opus)"). It ships as an
   untested Beta: no Mac here. Signing waits for the owner's Apple Developer account.
2. **Next Beta at 30 points** since v1.2.629, on the owner's standing word. Any commit not yet reviewed gets Opus's
   review before a push.
3. **Theme code, slices 3 and up** (plan-v2:1164).
4. **Profiles, slices 6 and up** (plan-v2 `M-L`), once the join decision is made.

## Waiting on the owner
- Linux UI on a real PC: the trial's UI part (the AppImage starts and MPRIS works; the UI itself was not seen).
- The next Beta push (standing word: every 30 points).
- Flathub: the owner's own submission, in person, never an agent. The AUR packages: their AUR account.
- Apple signing for macOS (their Apple Developer account, $99 a year).
- How a device joins a profile other than Main.
- The two bench runs (`node scripts/bench.mjs --skip-build`, then `--lite --skip-build`), and the Spotify legal questions.

## Open LOWs
- The 3 LOW findings of the Stable's security review (item 10): not yet listed here by id; see the Opus notes in
  `report-inbox.md`.
- plan-v2 "Eight calls" wording in the profiles text.
- Profiles: `defaultsVersion` is shared; each save rereads `profiles.json` and rewrites `shared.json`.
- The width edge's keyboard (`ac319561`): arrow keys only, Alt ignored, Delete resets the width.
- Theme code: `player.state` must give a theme a cleaned model; the `"log"` entry of `THEME_METHODS` is never used.
- Theme code: a small window between the sync write and `reload()` closes only with a per-theme merge in Rust.
- rpm: check that the CLI 2.12.4 that `gst_plugin::download` calls at build downloads nothing surprising.
- Docs: two lines of `CONTRIBUTING.md` run past 120 columns.

## Traps
- Light local checks: vitest per file with `--maxWorkers=1`; one cargo command at a time with `CARGO_BUILD_JOBS=2`.
  No bench, no `pnpm build`, no e2e while the machine is in use.
- `git rev-parse <a> <b>` fails: one call per revision.
- Google refuses lists, radios and artist pages for 15 minutes after a refusal (`searchpace::Quiet`): never retry in a loop.
- **CRLF / LF**: an empty-diff `M` in `git status` is a line-ending artefact: never commit it.
- `pnpm dev:lite` can't run beside `pnpm dev` (same port and exe).
- Uncommitted files in the working tree belong to other sessions: stage by name only.
- Reports (`docs/notes/report*.md`) are never staged. Before a push: a clean tree, and
  `git log --name-only --format= origin/master..HEAD | grep -i notes/report` prints nothing.

## Facts to keep
- **Playback**: external music plays through YouTube only; Spotify only reads playlists. Local files and personal servers
  play directly.
- **Releasing**: a push to master is a Beta. Stable: `git fetch --tags`, `node scripts/promote.mjs --dry-run <version>`,
  then the `promote.yml` workflow. `node scripts/release.mjs --dry-run` gives the next Beta number.

## Sessions
For a new orchestrating session: read `CLAUDE.md`, this file, then the useful parts of `plan-v2.md`. One session per
model, reused: Opus designs and reviews, Sonnet builds, Haiku writes docs. One writer per file set; stage by name. Each
builder's work is reviewed by the other model before a push.

## History
Rename to Legato (2026-10-29); Stable 1.2.10 (2026-11-14); organization moved to `legato-app` (2026-11-25); Beta v1.2.416
(2026-11-27); Beta v1.2.456 (2026-11-27); Beta v1.2.552 from `a7361874` (2026-11-28 14:56Z); Beta v1.2.629 from
`436dd094` (2026-11-29, release green); Stable v1.2.629 (2026-11-29, promoted). The rest is in the release notes and `git log`.
