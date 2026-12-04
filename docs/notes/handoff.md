# Handoff

**Start here:** CLAUDE.md, then this file, then [workflow.md](workflow.md) (how the work runs), then the plan-v2
sections you need. Private notes are `docs/notes/report*.md`, on the PC that wrote them only; they are not in git.

Where the work stands, for a session with no history here. Rewrite it, short, when a branch, a release or the next step
changes; older versions are in git. Updated 2026-12-04.

## Where things stand
- **Beta v1.2.760** (2026-12-03, from `a821f7bb`, tag `v1.2.760`) is the head of `platforms`, `origin/platforms` and
  `origin/master`. Nothing local is unpushed. `check`, `release`, `pages` and CodeQL are green on `a821f7bb`.
- **Stable v1.2.629** (2026-11-29, tag on `436dd094`); its Beta is the same code. The owner waived gate items 4 and 7.
- **In Beta v1.2.760**: the three batches of the owner's 2026-11-30 list (`4af578c4` to `aa24c1a6`, reviewed GO and
  committed before the push). Local files: a file named "Channel - Artist - Title" joins the song it names
  (`1e14c923` to `b29542f9`); a local folder that can't be read keeps its songs (`d3f64f6e`, `ef1d05bb`).
- **Android**: the local-network permission of Android 17 is asked as the user starts sync (`4582083b`, `a6a7edfb`).
  The Legato Trial test app builds beside the real app (`98e81e9e`). Not tried for real on a phone.
- **File sync** (plan-v2 PRIORITY work): slices 1, 2a, 2b and 3a are in Beta v1.2.760 (`be290dd6` to `c5400a37`).
  `crates/core/src/filesync/` holds the names, the census, the state `filesync.db`, `same_link` and place.
  `crates/connectors/src/{files,filemsg,filesxfer,filesdisk,freespace}.rs` hold the sealed frames over the pairing
  key, one hop, the message set, the send and receive drivers, the disk source and sink, and free space. Nothing
  calls them yet: no shell, no UI, no phone. Not tried for real (loopback and temp folders only). Free space on Unix
  and Android changed in `4cc99367`; its compile status is not re-checked here.
- **Linux playback** is still open. Two Debian VM trials of the logging build: trial 2 went through a queue without a
  durable stop, but three songs stuck with state -1 and no YouTube error code. The cause of state -1 is unknown. Error
  150 is supposed to mean embedding turned off by the video's owner.
- **Phone song list, on its side**: checked on the site's demo. Under 420 px tall the header is compact: one row at
  opening, three when scrolling; 568 × 320 still shows 2. Not tried on a real phone. Rows now grow with a larger text
  and keep a title in a narrow cell (`fa56bdf5`, `897078d0`), checked on the demo.
- **Built, tested, not tried for real**: History's "Played N times" and "played from" (schema 27; not seen on a real
  library), the Show menu, the `.ltheme` file, drops from Explorer. Also in Beta: the `.ltheme` export asks for the
  small file first (`0115ba60`); Shuffle redraws the songs still to come (`58c5f8f4`); a folded song keeps its resume
  points (`23474269`); a reupload titled "Title - Artist" keys by its artist (`8dcccba9`).
- **Seen for real** (dev build, Windows, 2026-11-30): an image dragged from a Discord share card loads its song.
- **Android "back in the app"**: only the measurement is built (Kotlin not compiled). The restore is next.
- **Profiles** on master, slices 1 to 5. Only Main is used until a second profile exists.
- **Theme code**: slices 1 and 2 are in Stable.
- **Dependencies**: the Tauri npm packages stay on 2.12, the minor of the Rust crate (`6c0b1790`, `package.json:36`
  and `:48`). Dependabot's merges are in Beta: `abe2a71b` (actions/cache 4 to 6), `6fd11cc2` (the site group),
  `9fc48b5e` (the app group), and the merges `54e1d7e6`, `443d4cf0`, `09608b7a`.
- **Open pull requests, not merged**: `legato-app/legato#38` (Dependabot, the rust group, 14 updates; 4 of its 8
  checks fail, cause not looked at) and `legato-app/legato#39` (cookie 0.18.2 to 0.18.3).

## Next, in order
0. **File sync**: Opus reviews `23474269`, `8dcccba9`, `0115ba60`, `58c5f8f4`, `4cc99367`, released in Beta
   v1.2.760 unreviewed; then slice 3b (the phone: MediaStore, service, switch, texts, privacy row) and the
   interface adapter from if-addrs, which wait for the owner's phone; until then lines from the list below.
1. **The rest of the owner's 2026-11-30 list**, in this order: the shared-playlist password (`M`, plan-v2:264); the
   Spotify Exportify guide in pictures (`S`, plan-v2:260); "less text" (`L`, plan-v2:261; one screen first, for the
   owner to judge); Study (`S`, plan-v2:280; offline playlists, legal sources only); the Linux cause of state -1
   without a code (no lead tested yet).
2. **Local files, two ways in on every device** (`M`, plan-v2:123): the PC finds the Music and Downloads folders or
   the user picks them; the phone picks folders with Android's picker.
3. **Dependabot's rust group** (`legato-app/legato#38`): its failing checks are read before any merge.
4. **Listening rooms over the internet**, reported broken (hearsay): reproduce first with two instances, log each
   step (plan-v2, `M` line). Then `.ltheme` smaller still (`S`).
5. **Still open from the first batch**: the restore after "back in the app" (once the measurement is read); the
   History playlist-id reuse and its performance on a big library.
6. **The next Beta**: count the lines ticked since v1.2.760 (`workflow.md`, Push: 30 points). Linux state -1 is
   accepted as a known problem (the owner, 2026-12-01), but the build is tried in the Linux Mint VM first. The push
   itself still needs the owner's word.
7. **macOS** (branch `macos`, brief M1 to M16 in the private notes; untested Beta, no Mac).
8. **Theme code**, slices 3 and up, and **Profiles**, slices 6 and up: plan-v2. Joining (the owner, 2026-12-01): the
   pairing's code or QR carries the profile open on the PC.

## Waiting on the owner
- The go for the next Beta, and every Beta push.
- A try of the Legato Trial build on a phone.
- A Windows try of drops from Explorer: a folder, files, a `.lmix`, a theme, a QR image alone (`990e2e9b`,
  `4eed0f7d`; the screen access given to an agent allows a click in Explorer, not a drag).
- Reading the Android measure: Settings › About › copy diagnostics, then the "back on screen" lines (`e3db8187`,
  `58b9d0ff`).
- A try of the `.ltheme` file: export a theme, import it back (`360df489`). Answered 2026-12-01: `.ltheme` first.
- A screenshot of a phone where the song list is barely visible; the first "less text" screen to judge.
- Flathub: the owner's own submission, in person, never an agent (manifest to turn into url + sha256 first). AUR:
  skipped, its registration is closed. winget: the pull request for 1.2.629 waits for Microsoft; its three manifests
  sit untracked in `packaging/winget/`.
- Apple signing for macOS (their Apple Developer account).
- The two bench runs (`node scripts/bench.mjs --skip-build`, then `--lite --skip-build`), and the Spotify legal
  questions.

## Open LOWs
- The 3 LOW findings of the Stable's security review: in the private notes only.
- The relay: one thread per connection, no cap. `sharing.rs` and `versions.rs` call `youtube::OEMBED` directly.
- plan-v2 "Eight calls" wording in the profiles text.
- Profiles: `defaultsVersion` is shared; each save rereads `profiles.json` and rewrites `shared.json`.
- The width edge's keyboard (`ac319561`): arrow keys only, Alt ignored, Delete resets the width.
- Theme code: `player.state` must give a theme a cleaned model; the `"log"` entry of `THEME_METHODS` is never used.
- Theme code: a small window between the sync write and `reload()` closes only with a per-theme merge in Rust.
- rpm: check that the CLI 2.12.4 that `gst_plugin::download` calls at build downloads nothing surprising.
- Docs: two lines of `CONTRIBUTING.md` run past 120 columns.
- History: a deleted playlist's id can be reused (the new name shows); at each merge, up to 50,000 UPDATEs (the
  playlist keys are now read once; LOW, to measure on a big library).

## Traps
- Light local checks: vitest per file with `--maxWorkers=1`; one cargo command at a time with `CARGO_BUILD_JOBS=2`.
  No bench, no `pnpm build`, no e2e while the machine is in use.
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
- **Playback**: external music plays through YouTube only; Spotify only reads playlists. Local files and personal
  servers play directly.
- **Releasing**: a push to master is a Beta. Stable: `git fetch --tags`, `node scripts/promote.mjs --dry-run <version>`,
  then the `promote.yml` workflow. `node scripts/release.mjs --dry-run` gives the next Beta number.

## Sessions
For a new orchestrating session: read `CLAUDE.md`, this file, then the useful parts of `plan-v2.md`. One session per
model, reused: Opus designs and reviews, Sonnet builds, Haiku writes docs. One writer per file set; stage by name. Each
builder's work is reviewed by the other model before a push.

## History
Rename to Legato (2026-10-29); Stable 1.2.10 (2026-11-14); organization moved to `legato-app` (2026-11-25);
Beta v1.2.416 (2026-11-27); Beta v1.2.456 (2026-11-27); Beta v1.2.552 from `a7361874` (2026-11-28 14:56Z);
Beta v1.2.629 from `436dd094` (2026-11-29, release green); Stable v1.2.629 (2026-11-29, promoted);
platforms first batch of the 2026-11-30 list (`4af578c4` to `370ff69c`, no release); second and third batches
(`1e3c51ca` to `aa24c1a6`, `360df489`, no release); Beta v1.2.760 from `a821f7bb` (2026-12-03 20:56Z, release
green). The rest is in the release notes and `git log`.
