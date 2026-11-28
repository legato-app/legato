# Handoff

**Start here:** CLAUDE.md, then this file, then [workflow.md](workflow.md) (how the work runs), then the plan-v2 sections
you need. Private notes are `docs/notes/report*.md`, on the PC that wrote them only; they are not in git.

Where the work stands, for a session with no history here. Rewrite it, short, when a branch, a release or the next step
changes; older versions are in git. Updated 2026-11-28, window 7.

## Where things stand
- **Beta v1.2.552 is out**: master = `a7361874`, released 2026-11-28 14:56Z, every release job green. It carries the Lite
  AppImages (amd64, aarch64), the Lite and full `.deb` (amd64, arm64), the Windows installers, the `.msi` and the Android
  APK. It has **no full-edition AppImage**: `4f772292`, on platforms, fixes it for the next Beta. The Beta before it:
  v1.2.456 (`23ce8341`).
- **platforms** on origin = `7f71970a`. Push `platforms` after each reviewed lot (no release). master only by push, on the
  owner's word.
- **Local, not pushed**: the Flatpak and AUR packaging (`ca1ceb7b` to `f1669dc1`) and the docs commits after them. Opus has
  not reviewed these four yet (Next 2).
- **Linux trial**: the CLI part ran in the owner's Linux environment, on the full `.deb` of 1.2.552; details in the
  private note. The UI part is still to try (Next 1).
- **Theme code, slices 1 and 2**: slice 2 is committed (`03d4e010`, `7003ddbe`); Sonnet's tests passed (46 Rust, clippy,
  37 Vitest) and Opus found no MED left. Review notes are in `report-inbox.md`.
- **On platforms, not in v1.2.552**: Linux 4's filter fixes and Linux 6 (`ef89862f`, `42ab7c2f`, `20a42e28`), the `.lmix`
  (`025ca068`), Linux 5's packages fix and `.deb` fixes (`4f772292`, `d0de3c42`), the `.rpm` bundle and its site rows,
  and the distro list (`33823ad8` to `7f71970a`); rearrange slices 4 to 7 (`295442be` to `b0736187`; 7 is the docs, the
  Figma pages are open); Spotify on the phone, step M (`1674fb72`); theme code slices 1 and 2 (`b41c4fc0`: a `script`
  block is kept as it came, never run; `03d4e010`, `7003ddbe`); the design updates and docs.
- **Not tried for real**: Linux beyond the CLI run (no UI pass yet; no full AppImage in v1.2.552), Spotify on the phone,
  Add from a backup, the swapped-title fix on a second PC, Lite 9-10, the rearrange mode on a real window, the theme
  `script` block.

## Next, in order
1. **Linux trial, UI part.** The CLI run (see the private note) started the app, handed a second launch to the running
   instance, registered MPRIS, brought up the secret service and downloaded the shield's lists. Still to try: YouTube
   signed out (search, play, pause, seek, next), local files in ~/Music, Settings › Privacy hosts, Settings › About (no
   auto-update switch on `.deb`, an update notice instead), launch at startup, close quits. The CLI run did not prove the
   MPRIS media panel, autostart or the system tray (no tray in that environment). Whether that is enough for "Linux fully
   tried for real" is the owner's call.
2. **Opus reviews the four local commits** (`ca1ceb7b` to `f1669dc1`: the Flatpak sandbox, the `.flatpak` job, the site
   rows, the AUR packages). Then push `platforms`.
3. **Check the formats in the next Beta**: the `.rpm`'s dependencies on both arches and one install; the `.flatpak` built,
   installed and run; `makepkg` on the AUR packages. Then the owner's Flathub and AUR submissions (Waiting on the owner).
4. **Next Beta**, on the owner's word: it carries the full AppImage (`4f772292`), Spotify step M (`1674fb72`), the Linux
   formats so far and theme slices 1 and 2.
5. **Stable**, after the Linux formats and the Linux trial: the owner's word, the strict gate (release-check skill), then
   the white-hat pass.
6. **macOS release** (plan-v2 item 19), after the Stable: the shield on WKWebView first (`src-tauri/src/lib.rs` has it for
   Windows and Linux only). No Mac here, so it ships as an untested Beta, on its own branch `macos`, never mixed into the
   next Beta.
7. **Profiles, slice 1** (plan-v2, `M-L`): `crates/core/src/profiles.rs`, pure Rust, no callers.
8. **Figma pages for the rearrange mode**, light and dark (plan-v2 line; needs the owner's Figma open).
9. **Theme code, slices 3 and up**, only after the Stable that carries slice 1 (plan-v2:1164).

Open LOWs, to clear with the next lot that touches them:
- "Eight calls" remains in plan-v2 (the profiles text).
- The width edge's keyboard (`ac319561`): arrow keys only, Alt ignored, Delete resets the width; nothing said at the bound.
- Theme code: `player.state` must give a theme a cleaned model, and the `"log"` entry of `THEME_METHODS` is still never used.
- Theme code: a small window between the sync write and `reload()` closes only with a per-theme merge in Rust (a plan
  line, not a fix now).
- rpm: check that the CLI 2.12.4 that `gst_plugin::download` calls at build downloads nothing surprising.
- Docs: two lines of `CONTRIBUTING.md` run past 120 columns; one French phrase of the site's Linux text needs wording
  for "the next version".

## Waiting on the owner
- The next Beta: a push to master, on their word.
- The Flathub submission (their GitHub account) and the AUR packages (their AUR account).
- Apple signing (their Apple Developer account) for the macOS release.
- The white-hat pass before the Stable: the owner's word on when it runs.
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
