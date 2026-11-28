# Handoff

**Start here:** CLAUDE.md, then this file, then [workflow.md](workflow.md) (how the work runs), then the plan-v2 sections
you need. Private notes are `docs/notes/report*.md`, on the PC that wrote them only; they are not in git.

Where the work stands, for a session with no history here. Rewrite it, short, when a branch, a release or the next step
changes; older versions are in git. Updated 2026-11-28, window 6.

## Where things stand
- **Beta v1.2.552 is out**: master = `a7361874`, released 2026-11-28 14:56Z, every release job green. It carries the Lite
  AppImages (amd64, aarch64), the Lite and full `.deb` (amd64, arm64), the Windows installers, the `.msi` and the Android
  APK. It has **no full-edition AppImage**: `4f772292`, on platforms, fixes it for the next Beta. Its Linux packages are
  untried. The Beta before it: v1.2.456 (`23ce8341`).
- **platforms** on origin = `9ef6f596`. Push `platforms` after each reviewed lot (no release). master only by push, on the
  owner's word.
- **Local, not pushed**: `c29c425c` (this handoff).
- **Theme code, slice 2**: a patch outside the repo, not committed, Rust not compiled. Its path is in `report-inbox.md`.
  Opus found one MED to fix in slice 2 itself.
- **On platforms, not in v1.2.552**: Linux 4's filter fixes and Linux 6 (`ef89862f`, `42ab7c2f`, `20a42e28`), the `.lmix`
  (`025ca068`), Linux 5's packages fix and `.deb` fixes (`4f772292`, `d0de3c42`); rearrange slices 4 to 7 (`295442be` to
  `b0736187`; 7 is the docs, the Figma pages are open); Spotify on the phone, step M (`1674fb72`); theme code slice 1
  (`b41c4fc0`: a `script` block is kept as it came, never run); the design updates and docs.
- **Not tried for real**: Linux (nothing run on a real Linux desktop; v1.2.552 has no full AppImage), the trial AppImage,
  Spotify on the phone, Add from a backup, the swapped-title fix on a second PC, Lite 9-10, the rearrange mode on a real
  window, the theme `script` block.

## Next, in order
1. **Opus's LOWs** on the theme code slice 2 patch and the save pause (report-inbox.md). Opus has not reviewed `bd60d6b0`,
   `048865b0`, `ac319561`, `a5717d1f`, `9f55c6a4`, `5d1b27bd`, `30ce987b` (all on platforms already).
2. **Compile and test the theme code slice 2 patch** once cargo is allowed, starting with Opus's MED.
3. **Theme code, slices 3 and up** (plan-v2, `L`).
4. **Profiles, slice 1** (plan-v2, `M-L`): `crates/core/src/profiles.rs`, pure Rust, no callers.
5. **Linux trial**, in the owner's Linux environment once their apt line is run (see the private note): one AppImage run,
   then a `[linux trial]` push, since `linux-trial.yml` runs on Ubuntu 22.04 and nothing has compiled the WebKitGTK calls
   there yet. Use the full `.deb` of the next Beta, or v1.2.552's. Then Linux slice 7: measure the Lite on a small aarch64
   machine.
6. **Figma pages for the rearrange mode**, light and dark (plan-v2 line; needs the owner's Figma open).
7. **Stable release**, owner's word (2026-11-28), only once everything planned is done: Linux fully tried for real, the strict Stable gate (release-check skill), then the white-hat pass.

## Waiting on the owner
- **The apt line** for the Linux trial (see the private note).
- The two bench runs: `node scripts/bench.mjs --skip-build`, then `node scripts/bench.mjs --lite --skip-build`, about
  20 minutes each, with nothing else heavy running.
- Fixing every song saved swapped for sure would take one YouTube request per song: the owner's call.
- The Spotify legal questions.

## Traps
- Light local checks: vitest per file with `--maxWorkers=1`; one cargo command at a time with `CARGO_BUILD_JOBS=2`. Heavy
  commands use 4 jobs (workflow.md). No bench, no `pnpm build`, no e2e while the machine is in use.
- A `node_modules` linked to an old checkout path makes `pnpm vitest` fail ("packages field missing"): run `pnpm install`
  first. Global `pnpm` 9.12.2 refuses the workspace: use `npx pnpm@11.9.0`.
- `git rev-parse <a> <b>` fails ("Needed a single revision"): one call per revision.
- Google refuses lists, radios and artist pages for 15 minutes after a refusal (`searchpace::Quiet`): never retry in a loop.
- **CRLF / LF**: a CRLF working copy fails `no_sync_command_locks_the_library`. An empty-diff `M` in `git status` is that
  artefact: never commit it.
- `pnpm dev:lite` can't run beside `pnpm dev` (same port and exe).
- Hidden video decoding is measure-only; the release cache study advises against it.

## Facts to keep
- **Playback**: external music plays through YouTube only; Spotify only reads playlists. Local files and personal servers
  (Subsonic, Jellyfin, Plex) play directly.
- **Releasing**: a push to master is a Beta. Stable: `git fetch --tags`, `node scripts/promote.mjs --dry-run <version>`,
  then the `promote.yml` workflow. `node scripts/release.mjs --dry-run` gives the next Beta number.
- **Local checks**: targeted tests only, one at a time (CLAUDE.md › Commands). The full gate runs in CI.
- **Reports** (`docs/notes/report*.md`) are git-ignored and never staged. Before a push: a clean tree, and
  `git log --name-only --format= origin/master..HEAD | grep -i notes/report` prints nothing.
- Machine-specific notes: a private, git-ignored file.

## Sessions
For a new orchestrating session: read `CLAUDE.md`, this file, then the useful parts of `plan-v2.md`. One session per
model, reused: Opus designs and reviews, Sonnet builds, Haiku writes docs. One writer per file set; stage by name. Each
builder's work is reviewed by the other model before a push.

## History
Rename to Legato (2026-10-29); Stable 1.2.10 (2026-11-14); organization moved to `legato-app` (2026-11-25); Beta v1.2.416
(2026-11-27); Beta v1.2.456 (2026-11-27); Beta v1.2.552 from `a7361874` (2026-11-28 14:56Z). The rest is in the release
notes and `git log`.
