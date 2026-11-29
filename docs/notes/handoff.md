# Handoff

**Start here:** CLAUDE.md, then this file, then [workflow.md](workflow.md) (how the work runs), then the plan-v2 sections
you need. Private notes are `docs/notes/report*.md`, on the PC that wrote them only; they are not in git.

Where the work stands, for a session with no history here. Rewrite it, short, when a branch, a release or the next step
changes; older versions are in git. Updated 2026-11-29, window 8.

## Where things stand
- **Beta v1.2.552 is out**: master = `a7361874`, released 2026-11-28 14:56Z, every release job green. It has **no
  full-edition AppImage**; the next Beta brings it. The Beta before it: v1.2.456 (`23ce8341`).
- **platforms** on origin = `ca78ab15`, 50 commits past master. It is the candidate for the next Beta. Push after each
  reviewed lot, no release. master only by push, on the owner's word.
- **Profiles, slices 1 to 3** are on origin (`a92554a4` to `d355a9be`). Slice 3 has an open MED on the time stamps of
  `shared.json` (Next 2).
- **Spotify on the phone**: Settings › Accounts › Spotify offers Exportify first, then the own key (`ca78ab15`). Not tried
  on a real phone.
- **Linux**: the trial build is green on `93f393cd` with the full AppImage built (about 299 MB). The CLI part of the trial
  ran in the owner's Linux environment; the UI part is still to try. The `.rpm`, `.flatpak` and AUR files are written but
  not run.
- **Theme code, slices 1 and 2**: on origin, not in any release. Slice 2 has no MED left; review notes are in
  `report-inbox.md`.
- **macOS**: the brief is done (`report-inbox.md`, "macOS brief (Opus)"): 16 commits on a branch `macos`, after the Stable.
- **Not in v1.2.552**: Linux 4's filter fixes and Linux 6, the `.lmix`, Linux 5's packages and `.deb` fixes, the Linux
  formats, rearrange slices 4 to 7 (slice 7 is the docs; the Figma pages are open), Spotify step M, theme code slices 1
  and 2, profiles.
- **Not tried for real**: Linux UI (no full AppImage run yet), the `.rpm`, the `.flatpak`, the AUR packages, Spotify on
  the phone, Add from a backup, the swapped-title fix on a second PC, Lite 9-10, the rearrange mode on a real window, the
  theme `script` block, profiles.

## Next, in order
1. **Pre-flight blockers for the next Beta** (Opus, `report-inbox.md`, "Pré-vol Beta", 2026-11-29: not ready yet):
   - a `fix(release)` commit in `scripts/notes.mjs`: the release notes list 12 Added and 5 Fixed for v1.2.602, 7 of them
     about profiles no screen shows yet, plus three theme-code lines. Hide the `profiles` scope until its screen lands,
     and the internal subjects, with a test;
   - a green `check` on the last `platforms` commit;
   - this handoff, refreshed (done here).
2. **Profiles slice 3 MED** (Sonnet): `shared.json` keeps the time of each value; both directions merge, the newer wins;
   `take_shared` copies that time, not `now`; give on open. Test with an old file without `times`, plus the two Sync Mode
   cases in the review. It must land before slice 4 or 5. Then Opus reviews, then push.
3. **Next Beta**, on the owner's word: it brings the full AppImage (`4f772292`), Spotify on the phone (`1674fb72`,
   `ca78ab15`), the rpm, the Flatpak, the AUR files, the site hero fix, theme slices 1 and 2, profiles slices 1 to 3.
   Then check the formats: the `.rpm`'s dependencies on both arches and one install; the `.flatpak` installed and run;
   `makepkg` on the AUR packages.
4. **Linux trial, UI part**: the owner downloads the trial AppImage artifact and tries YouTube signed out (search, play,
   pause, seek, next), local files in ~/Music, Settings › Privacy hosts, Settings › About (an update notice, no auto-update
   switch on `.deb`), launch at startup, close quits. The CLI run did not prove the MPRIS media panel, autostart or the
   system tray. Whether that is enough for "Linux fully tried for real" is the owner's call.
5. **Stable**, not before about 2 Dec (three days of Beta): the owner's word, the strict gate (release-check skill), then
   the white-hat pass.
6. **macOS release** (plan-v2 item 19), after the Stable, on the `macos` branch from the brief. No Mac here, so it ships as
   an untested Beta.
7. **Profiles, slices 4 and up** (plan-v2, `M-L`), slice 5 the screen.
8. **Figma pages for the rearrange mode**, light and dark (plan-v2 line; needs the owner's Figma open).
9. **Theme code, slices 3 and up**, only after the Stable that carries slice 1 (plan-v2:1164).

Open LOWs, to clear with the next lot that touches them:
- "Eight calls" remains in plan-v2 (the profiles text).
- Profiles: `defaultsVersion` is shared, so a profile can skip a default move on one of its own keys; note it in plan-v2
  or give each shared key its own version. Each save rereads `profiles.json` and rewrites `shared.json`; with several
  profiles, write only when a shared key changed. The local shared folder is reread only on the next scan.
- The width edge's keyboard (`ac319561`): arrow keys only, Alt ignored, Delete resets the width; nothing said at the bound.
- Theme code: `player.state` must give a theme a cleaned model, and the `"log"` entry of `THEME_METHODS` is still never used.
- Theme code: a small window between the sync write and `reload()` closes only with a per-theme merge in Rust (a plan
  line, not a fix now).
- rpm: check that the CLI 2.12.4 that `gst_plugin::download` calls at build downloads nothing surprising.
- Docs: two lines of `CONTRIBUTING.md` run past 120 columns.

## Waiting on the owner
- The next Beta: a push to master, on their word, once the pre-flight blockers are done.
- The trial AppImage artifact (about 299 MB): download and try the UI part (Next 4).
- The white-hat pass before the Stable: the owner's word on when it runs.
- Flathub: the owner's own submission, in person, never an agent. The AUR packages: their AUR account.
- Apple signing (their Apple Developer account, $99 a year) for the macOS release.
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
(2026-11-27); Beta v1.2.456 (2026-11-27); Beta v1.2.552 from `a7361874` (2026-11-28 14:56Z). The rest is in the release
notes and `git log`.
