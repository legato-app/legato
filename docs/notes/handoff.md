# Handoff

**Start here:** CLAUDE.md, then this file, then [workflow.md](workflow.md) (how the work runs), then the plan-v2 sections
you need. Private notes are `docs/notes/report*.md`, on the PC that wrote them only; they are not in git.

Where the work stands, for a session with no history here. Rewrite it, short, when a branch, a release or the next step
changes; older versions are in git. Updated 2026-11-29, window 9.

## Where things stand
- **Beta v1.2.629 is pushed to master** (`436dd094`), under the owner's standing word (a Beta every 30 points). Its
  `release` run was still in progress when this was written: check `gh run list --branch master --workflow release`
  before anything else. Before it: v1.2.552 (`a7361874`, the last Beta before that is v1.2.456, `23ce8341`).
- **Stable** is still v1.2.10. The Stable is **NO-GO** on the owner's items (see Waiting on the owner).
- **platforms** on origin = `73c5f1d2`, 11 commits past master. They are the next Beta's content: the Aura cover layout
  (`191ed283`), the shared cover colours (`7c95ff21`), local songs in a playlist's cover (`02d5241d`), the tagged-name pass
  (`0fce6e82`), the bracketed tag in artist names (`58ce6952`), the pasted-link search fix (`88ad6408`), the GitHub-style
  release notes and the update card's authors and changelog (`df5741a8`, `0a58a9a4`), and the release-notes fixes
  (`0de1ebe0`, `73c5f1d2`). All reviewed by Opus.
- **Playlist covers** on master: split, stack, strips, with the first song as the default and no service logo.
- **Profiles** on master: one computer's profiles, switched from the top bar, slices 1 to 5. Only Main is used until a
  second profile is made.
- **Linux**: the trial build is green with the full AppImage built (about 299 MB). The CLI part of the trial ran in the
  owner's Linux environment; the UI part is still to try. The `.rpm`, `.flatpak` and AUR packages are written but not
  built by a release, and not run.
- **Spotify on the phone**: Settings › Accounts › Spotify offers Exportify first, then the own key. Not tried on a real
  phone.
- **Theme code, slices 1 and 2**: on master, in the Beta run now. Review notes are in `report-inbox.md`.
- **macOS**: the brief is done (`report-inbox.md`, "macOS brief (Opus)"): 16 commits on a branch `macos`, after the
  Stable.
- **Not tried for real**: Linux UI, the `.rpm`, the `.flatpak`, the AUR packages, Spotify on the phone, Add from a backup,
  the swapped-title fix on a second PC, Lite 9-10, the rearrange mode on a real window, the theme `script` block, the
  profiles screens, the covers on a real playlist.

## Next, in order
1. **Check the Beta's release run** (`436dd094`). If it is red, fix that first.
2. **Next Beta at 30 points**: count the points since v1.2.629 (plan-v2, S = 1, M = 2, L = 3), then the owner's standing
   word. platforms holds the commits above; any still unreviewed get Opus's review before the push.
3. **Stable gate**, NO-GO until the owner's items are done: the Beta installed for three days, a real update on one PC,
   Linux tried in the interface, the white-hat pass, and the 40 lines switched on but never tried. Also: the
   `notes.mjs` release-notes fix for the landing scope, `PRIVACY` re-checked over v1.2.10..HEAD, and the data migrations
   v23 to v25 each get a test from an old base.
4. **macOS release** (plan-v2 item 19), after the Stable, on the `macos` branch from the brief. No Mac here, so it ships
   as an untested Beta.
5. **Linux trial, UI part**: the owner downloads the trial AppImage artifact and tries YouTube signed out (search, play,
   pause, seek, next), local files in ~/Music, Settings › Privacy hosts, Settings › About, launch at startup, close quits.
6. **Profiles, slices 6 and up** (plan-v2, `M-L`): the decision on how a device joins a profile other than Main is open
   (Waiting on the owner).
7. **Figma pages for the rearrange mode**, light and dark (plan-v2 line; needs the owner's Figma open).
8. **Theme code, slices 3 and up**, only after the Stable that carries slice 1 (plan-v2:1164).

Open LOWs, to clear with the next lot that touches them:
- "Eight calls" remains in plan-v2 (the profiles text).
- Profiles: `defaultsVersion` is shared, so a profile can skip a default move on one of its own keys. Each save rereads
  `profiles.json` and rewrites `shared.json`; with several profiles, write only when a shared key changed.
- The width edge's keyboard (`ac319561`): arrow keys only, Alt ignored, Delete resets the width.
- Theme code: `player.state` must give a theme a cleaned model, and the `"log"` entry of `THEME_METHODS` is never used.
- Theme code: a small window between the sync write and `reload()` closes only with a per-theme merge in Rust.
- rpm: check that the CLI 2.12.4 that `gst_plugin::download` calls at build downloads nothing surprising.
- Docs: two lines of `CONTRIBUTING.md` run past 120 columns.

## Waiting on the owner
- The next Beta: a push to master, on their word (standing word: every 30 points).
- The Stable: NO-GO until the owner's items are done (Next 3). The white-hat pass: the owner's word on when it runs.
- The trial AppImage artifact (about 299 MB): download and try the UI part (Next 5).
- Flathub: the owner's own submission, in person, never an agent. The AUR packages: their AUR account.
- Apple signing (their Apple Developer account, $99 a year) for the macOS release.
- A decision to take: how a device joins a profile other than Main.
- A decision to know, not to make: refusing a `theme.` id in a plugin manifest narrows a rule inside API 2. No known
  plugin is touched, and `plugins.md` says so. Opus accepts it.
- The two bench runs: `node scripts/bench.mjs --skip-build`, then `node scripts/bench.mjs --lite --skip-build`, about
  20 minutes each, with nothing else heavy running.
- Fixing every song saved swapped for sure would take one YouTube request per song: the owner's call.
- The Spotify legal questions.

## Traps
- Light local checks: vitest per file with `--maxWorkers=1`; one cargo command at a time with `CARGO_BUILD_JOBS=2`. Heavy
  commands use 4 jobs (workflow.md). No bench, no `pnpm build`, no e2e while the machine is in use.
- `git rev-parse <a> <b>` fails ("Needed a single revision"): one call per revision.
- Google refuses lists, radios and artist pages for 15 minutes after a refusal (`searchpace::Quiet`): never retry in a loop.
- **CRLF / LF**: a CRLF working copy fails `no_sync_command_locks_the_library`. An empty-diff `M` in `git status` is that
  artefact: never commit it.
- `pnpm dev:lite` can't run beside `pnpm dev` (same port and exe).
- Uncommitted files in the working tree belong to other sessions: stage by name only.

## Facts to keep
- **Playback**: external music plays through YouTube only; Spotify only reads playlists. Local files and personal servers
  (Subsonic, Jellyfin, Plex) play directly.
- **Releasing**: a push to master is a Beta. Stable: `git fetch --tags`, `node scripts/promote.mjs --dry-run <version>`,
  then the `promote.yml` workflow. `node scripts/release.mjs --dry-run` gives the next Beta number.
- **Local checks**: targeted tests only, one at a time (CLAUDE.md › Commands). The full gate runs in CI.
- **Reports** (`docs/notes/report*.md`) are git-ignored and never staged. Before a push: a clean tree, and
  `git log --name-only --format= origin/master..HEAD | grep -i notes/report` prints nothing.
- Hidden video decoding is measure-only; the release cache study advises against it.
- Machine-specific notes: a private, git-ignored file.

## Sessions
For a new orchestrating session: read `CLAUDE.md`, this file, then the useful parts of `plan-v2.md`. One session per
model, reused: Opus designs and reviews, Sonnet builds, Haiku writes docs. One writer per file set; stage by name. Each
builder's work is reviewed by the other model before a push.

## History
Rename to Legato (2026-10-29); Stable 1.2.10 (2026-11-14); organization moved to `legato-app` (2026-11-25); Beta v1.2.416
(2026-11-27); Beta v1.2.456 (2026-11-27); Beta v1.2.552 from `a7361874` (2026-11-28 14:56Z); Beta v1.2.629 from
`436dd094` (2026-11-29). The rest is in the release notes and `git log`.
