# Handoff

**Start here:** CLAUDE.md, then this file, then [workflow.md](workflow.md) (how the work runs), then the plan-v2
sections you need. Private notes are `docs/notes/report*.md`, on the PC that wrote them only; they are not in git.

Where the work stands, for a session with no history here. Rewrite it, short, when a branch, a release or the next step
changes; older versions are in git. Updated 2026-12-06.

## Where things stand
- **Beta v1.2.963** from `60ceda80`: pushed to `master` on 2026-12-05 on the owner's word, 203 commits after
  v1.2.760, about 42 plan points. `platforms` and `master` were the same commit at that push. `check` green on it
  (on `platforms`, then on `master`), `pages` green (the website is redeployed). The `release` run was still building
  when this was written: read it with `gh run list --workflow release` before saying the Beta is out.
- **Stable v1.2.629** (2026-11-29, tag on `436dd094`). The owner waived gate items 4 and 7.
- **What this Beta brings** (`git log v1.2.760..60ceda80`; each is a ticked plan-v2 line):
  - The recap as a story, with its checks ("nothing impossible found", never "verified") and an optional Last.fm line.
  - Cast to a speaker or TV, a music server's song relayed by this PC.
  - Right-to-left for Arabic and Hebrew; dates and numbers in the app's language.
  - A music server's songs, playlists and albums kept on the device (Subsonic, Jellyfin; Plex later), on a phone over
    Wi-Fi only unless mobile data is allowed. In Lite too.
  - Search by lyrics: a song's own lyrics once shown, and local files' own lyrics.
  - The Tilted logo: the mark in the app, the Windows icon drawn per size, Android's launcher and notification icons,
    the site's share picture. The site's rendered landing videos and its floating record still show the old L.
  - The loading mark: the logo filling like a liquid while a page or its data loads, paced on measured waits.
  - The A-B loop in the Live Editor panel (Lite keeps it in the player's menu).
  - A pasted Spotify song link, found on YouTube; a search made from the player leaves it for the results.
  - `.ltheme`: lossy WebP for an opaque picture when smaller than JPEG, a long JPEG scaled down; a see-through
    picture as lossy WebP with exact alpha, scaled down too; a short JPEG re-encoded when that saves a quarter.
  - The Spotify app key retired (an old key leaves the keychain once); a link import keeps a playlist's first 100 songs.
  - The shared-playlist password, the Local files PC half, the Exportify guide in pictures, the Settings split, the
    output list following devices, Now Playing on a short window (the words column on a wide, short one is left).
  - Dependencies: the rust group's patch updates, minimatch and cookie 0.18.3. Library schema 28.
- **Reviewed**: Opus read every builder commit before `006f5a5c`: GO (code and targeted tests, nothing run in the
  app). The five last fixes (`006f5a5c`, `59cd42ae`, `875f99dd`, `87b3ed92`, `60ceda80`) were read by the orchestrator
  only; their translations by no native reader.
- **Not tried for real**: nearly all of this Beta. Offline copies never against a real server or on a phone; Cast
  never with a real speaker or TV; the Spotify song link never with a real link; the loading mark not seen in the
  installed app (its one-second delay not seen at all); Tilted not seen on a real taskbar or phone; the recap and its
  checks seen in the web demo only; no native reader for Arabic or Hebrew; a WebP `.ltheme` never opened by an older
  Legato. Android notices not generated locally for that target. No Linux VM trial of this commit.
- **Local, not pushed** (above `60ceda80`): notes and tooling only. Dependabot's pull requests target `platforms`
  (takes effect once that file is on `master`), the release check reads code-scanning alerts and the notes' wording,
  the commit rule for `feat` subjects (workflow.md), the plan without twelve ticked lines the Stable already carried.
- **Code scanning**: no open alert on `master` (2026-12-05). Fourteen came with the push, thirteen in test modules and
  one zeroed Argon2 output buffer: closed on the owner's word. They return when lines move.
- **Open pull requests** (Dependabot, against `master`, 2026-12-05): `legato-app/legato#40` to `#43`. None merged.
- **File sync** (plan-v2 PRIORITY work): slices 1, 2a, 2b and 3a are released; `crates/core/src/filesync/` and
  `crates/connectors/src/{files,filemsg,filesxfer,filesdisk,freespace}.rs`. Nothing calls them yet: no shell, no UI,
  no phone. Not tried for real (loopback and temp folders only).
- **Linux playback** is still open: songs stuck with state -1 and no YouTube error code. Likely cause found 2026-12-16
  (Google's refusals went unheard on WebKit, plan-v2), fixed on `platforms`, not tried on a Linux VM yet. Accepted as a
  known problem for Betas (the owner, 2026-12-01).
- **Android**: "back in the app" restores page, scroll and queue on a comeback (`docs/comeback.md`, untried on a phone); the Legato Trial test app builds
  beside the real one; the Android 17 local-network permission is asked as sync starts. None tried on a phone.
- **Profiles**: slices 1 to 6 and removal (branch `platforms`), only Main used until a second profile exists; the Figma pages are left. **Theme code**: done, slices 1 to 9 (`docs/themes.md`; the code runs: CSS, variables, classes, layout, its own parts; it hears the app's events, opens pages and plays or skips; covering the logo takes its changes off), never tried in the app.
- **Dependencies**: the Tauri npm packages stay on 2.12, the minor of the Rust crate (`package.json`). notify, zbus
  and windows stay for a move by hand. mdns-sd 0.22 fails at start when no network socket binds: the devices page
  shows it.

## Next, in order
0. **The Beta's result**: the `release` run, then the owner's try of v1.2.963 (the list under "Waiting on the owner").
1. **Opus reads the five last fixes** (`006f5a5c` to `60ceda80`), then the next batch starts from a clean review.
2. **The old L left on the website**: the rendered landing videos, the Blender scene, the record in
   `site/public/landing/float-*.svg`.
3. **File sync, the phone**: slice 3b (MediaStore, service, switch, texts, privacy row) and the interface adapter
   from if-addrs; both wait for the owner's phone. **Local files, the phone half** (`M`): Android's folder picker.
4. **"Less text"** (`L`): one screen first, for the owner to judge. The Linux cause of state -1 (no lead tested yet).
5. **Listening rooms over the internet**, reported broken (hearsay): reproduce first with two instances, log each step.
6. **Plan hygiene**: the ticked
   lines that say "not tried" stay until the owner tries them or says to drop them.
7. **The next Beta**: count the lines ticked since v1.2.963 (workflow.md, Push: 30 points). The push needs the
   owner's word, each time.
8. **macOS** (branch `macos`, brief in the private notes; no Mac).

The code-quality line of plan-v2 stays open as the owner's standing ask: audit again after the next big feature.

## Waiting on the owner
- Their try of Beta v1.2.963: offline on a real server and on a phone with Wi-Fi; a real Spotify song link; the
  loading mark; Tilted on a taskbar and a phone; the recap and its checks, light and dark; Cast on a speaker or TV; a
  WebP `.ltheme` exported and opened again; the shared playlist's password between two devices; the message shown
  when the settings can't be read.
- The logo or the grey skeletons on Home while it loads.
- Theme pictures: WebP quality 85 or 90, lossy with transparency, re-encoding short JPEGs.
- The recap's defaults: seconds per card, one song for the story, sound on, a tap moving on, the year card in January
  only, what Mute does.
- What gives way when Now Playing's words are taller than a short, wide window (1920×600 and below).
- Which text sorts follow which language: the library's filter, the sidebar and smart playlists differ today.
- A native reader's look at Arabic and Hebrew, and Hebrew on every surface.
- Dependabot's leftovers: notify 9's licence or notify 8; zbus 6 and windows 0.101 by hand.
- Whether schema 28 also clears the ids of plays whose playlist was deleted before the upgrade.
- A reverse-image and trademark look for the Tilted mark on the sites that need a person (not a legal opinion).
- A Windows try of drops from Explorer; reading the Android "back on screen" measure; a phone screenshot where the
  song list is barely visible; a look at the Radial ring and the sleep timer's sign on a phone.
- Flathub: the owner's own submission, in person. winget: the pull request for 1.2.629 waits for Microsoft.
  Apple signing for macOS.
- The two bench runs, and the Spotify legal questions.
- Whether ticked plan lines the Stable carries, but that say "not tried", may leave the plan.

## Open LOWs
- The 3 LOW findings of the Stable's security review: in the private notes only.
- The relay: one thread per connection, no cap. `sharing.rs` and `versions.rs` call `youtube::OEMBED` directly.
- plan-v2 "Eight calls" wording in the profiles text.
- Profiles: `defaultsVersion` is shared; each save rereads `profiles.json` and rewrites `shared.json`.
- The width edge's keyboard (`ac319561`): arrow keys only, Alt ignored, Delete resets the width.
- Theme code: the `"log"` entry of `THEME_METHODS` is never used.
- Theme code: a small window between the sync write and `reload()` closes only with a per-theme merge in Rust.
- rpm: check that the CLI 2.12.4 that `gst_plugin::download` calls at build downloads nothing surprising.
- Docs: two lines of `CONTRIBUTING.md` run past 120 columns.
- History: a deleted playlist's id can be reused (the new name shows); at each merge, up to 50,000 UPDATEs (the
  playlist keys are now read once; LOW, to measure on a big library). The 50,000-play merge takes 0.44 s (`98fdddb4`).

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
- **Playback**: external music plays through YouTube only; Spotify only reads playlists and one song's pasted link,
  found on YouTube. Local files and personal servers play directly.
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
green); Beta v1.2.963 from `60ceda80` (pushed 2026-12-05 22:51Z). The rest is in the release notes and `git log`.
