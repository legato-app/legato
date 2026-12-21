# Handoff

**Start here:** CLAUDE.md, then this file, then [workflow.md](workflow.md) (how the work runs), then the plan-v2
sections you need. Private notes are `docs/notes/report*.md`, on the PC that wrote them only; they are not in git.

Where the work stands, for a session with no history here. Rewrite it, short, when a branch, a release or the next step
changes; older versions are in git. Updated 2026-12-21.

## Where things stand
- **Stable v1.3.113** (2026-12-21, on the owner's word: "si c'est vert sur plateforme … push en stable"): `platforms`
  (`86a82ea4`, check green on every system) pushed to `master`, Beta v1.3.113 built green on every job, then promoted;
  `releases/latest/download/latest.json` reads 1.3.113. The Stable's notes were cut from 206 to 165 lines
  (`scripts/notes.mjs`). Shipped untried on purpose, the owner's call: the plan lines marked "not tried for real" since
  v1.2.629 (the recap story, a password on a shared playlist, small `.ltheme` files…), no stay on the owner's PCs, no
  white-hat pass. The Discord server is gone: its invite left the website and the README. The next Beta's points
  count from v1.3.113.
- **`platforms`, 2026-12-16**: a night of threads working on their own (the owner's word: merge into `platforms` once
  CI is green, never `master`, no Beta yet). `platforms` is 110 commits ahead of `master`. Merged
  (`legato-app/legato#N`):
  - Fixes: #47 the shared-playlist password sealed one derivation at a time; #48 a YouTube title whose right side is
    only bracketed tags; #50 a playlist's header counts what its list shows; #51 a skipped song's toast is a failure;
    #53 Remove from playlist however the list is sorted, and from the player; #55 internet rooms meet despite clocks
    apart, through both relays; #57 Google's refusals heard on WebKit (the likely cause of Linux's state -1); #73
    Android scans QR codes in the page (the native scanner that crashed is gone); #81 right to left cuts a long title
    at its end; #90 the Exportify guide's phone pictures fill their column; #91 Now Playing's words scroll in
    their row on a short window (with the night's choices on lines left for the owner, noted in plan-v2).
  - Features: #49 the phone picks its own music folders; #52 video or cover by itself on the phone; #54 smaller
    `.ltheme` pictures; #58, #61 to #66 theme code, slices 3 to 9 (`docs/themes.md`, `examples/themes/now-glow`; 3 and 4
    must ship in the same Beta, they do); #59 remove another profile (its library kept 30 days in `profiles/removed/`);
    #68, #75, #83, #85 send picked local files to a paired device, pick where they land, a phone receiving into
    Download/Legato (`docs/file-send.md`); #69, #77 back in the app as left (`docs/comeback.md`); #71, #76 Adaptive
    Sound starts a known song on its own gain (`docs/playback.md`); #72, #89 Settings reorganised, fewer descriptions
    (`docs/settings.md`); #74 a song card's link names its Discord sender; #80 a `.lmix` that carries a local file's own
    audio (`docs/lmix.md`); #84, #88, #92 the website, slices 1 to 3 (links and file formats, the theme-code guide, Get
    started with one download card per system, What's next without what shipped); #94 the Tilted mark on the
    landing's record and rendered videos (the old L is gone from the website; `docs/landing.md` says how the renders
    were made without a GPU).
  - Less text: #56 Add music, #67 Accounts, #70 sharing and rooms, #78 Home, History and Stats, #86 Up next and
    Songs that fit.
  - CI and code: #60 an unsigned debug `.dmg` for a Mac (`macos-trial.yml`, run by a push to `platforms` whose
    message carries `[macos trial]`); #87 duplicates folded (`setPlaying`, `decode_file`, the dsp test signal, the
    updaters' record) and the right-click menus loaded on the first right-click (`features/menusLater.ts`): launch JS
    347 to 307 kB gzip, budget 320.
  - Still open at this writing: Dependabot's #40, #45, #79, #82 (not merged).
  - None of it was run in the app or on a phone: code and targeted tests, CI green on Windows, macOS, Linux and
    Android. A cloud session can't delete branches (403): the merged ones are cleaned from the PC.
- **Beta v1.2.963** from `60ceda80` (2026-12-05, release green), then `master` got notes only (`16a8aa01`, `[skip
  release]`). What it brought: its release notes. **Stable v1.2.629** (2026-11-29, tag on `436dd094`).
- **Code scanning**: no open alert on `master` (2026-12-05). They return when lines move.
- **File sync** (plan-v2 PRIORITY work): slices 1, 2a, 2b and 3a are released; `crates/core/src/filesync/` and
  `crates/connectors/src/{files,filemsg,filesxfer,filesdisk,freespace}.rs`. Nothing calls them yet: no shell, no UI,
  no phone. File sending (#68, #75, #83, #85) reuses the transfer half.
- **Linux playback**: songs stuck with state -1; likely cause fixed (#57), not tried on a Linux VM. If it comes back:
  third-party cookies refused by WebKitGTK. Accepted as a known problem for Betas (the owner, 2026-12-01).
- **Dependencies**: the Tauri npm packages stay on 2.12, the minor of the Rust crate (`package.json`). notify, zbus
  and windows stay for a move by hand. mdns-sd 0.22 fails at start when no network socket binds: the devices page
  shows it.

## Next, in order
0. **The owner tries the night's work** (the list under "Waiting on the owner").
1. **The next Beta**: `platforms` to `master` on the owner's word only (`release-check` skill first; workflow.md,
   Push). Theme code slices 3 and 4 ship together.
2. **The phone**: file sync slice 3b (MediaStore, service, switch, texts, privacy row) and every phone line below
   wait for the owner's phone.
3. ~~The old L left on the website~~: done on `platforms` (#94, 2026-12-16).
4. **Discord**: a card's sender signed by the bot needs a server, against the serverless rule: the owner's call.
5. **macOS**: the trial `.dmg` opened on a Mac; signing waits for an Apple Developer account.
6. **Plan hygiene**: the ticked lines that say "not tried" stay until the owner tries them or says to drop them.

The code-quality line of plan-v2 stays open as the owner's standing ask: audit again after the next big feature.

## Waiting on the owner
- The night of 2026-12-16, nothing of it run in the app:
  - Theme code: import `examples/themes/now-glow`, allow its code (Settings), Shift at start for a safe start.
  - The right-click menus open at once (sidebar, player bar, Up next, title bar), the first one included.
  - Adaptive Sound: a local song with a quiet intro played twice (the second start on its own gain), a YouTube song.
  - Rooms over the internet between two networks (a box and a phone's 4G).
  - File sending between two real devices (a phone receiving too), and the landing folder; a `.lmix` carrying a
    local file, exported and opened again.
  - Removing a profile; the Settings pages as reorganised; the less-text screens.
  - A song card's link from Discord naming its sender; the app renamed on Discord's developer portal.
  - On the phone: its own music folders, video or cover by itself, QR scan in the page, back in the app as left, the
    Exportify guide's pictures, the crackle fixes.
  - The Linux state -1 on a Linux VM; the macOS trial `.dmg` on a Mac.
- Their try of Beta v1.2.963: offline on a real server and on a phone with Wi-Fi; a real Spotify song link; the
  loading mark; Tilted on a taskbar and a phone; the recap and its checks, light and dark; Cast on a speaker or TV; a
  WebP `.ltheme` exported and opened again; the shared playlist's password between two devices; the message shown
  when the settings can't be read.
- The logo or the grey skeletons on Home while it loads.
- Theme pictures: WebP quality 85 or 90, lossy with transparency, re-encoding short JPEGs.
- The recap's defaults: seconds per card, one song for the story, sound on, a tap moving on, the year card in January
  only, what Mute does.
- The choices the night's sessions made alone on lines left for the owner (plan-v2, "Decided alone 2026-12-16"),
  Now Playing's words scrolling on a short window among them: each can be undone.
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
- Theme code: a small window between the sync write and `reload()` closes only with a per-theme merge in Rust.
- rpm: check that the CLI 2.12.4 that `gst_plugin::download` calls at build downloads nothing surprising.
- Docs: lines past 120 columns in `CONTRIBUTING.md` and `docs/design.md` (188 at 149); the loading mark's CSS comment
  says 37 % where the closed outline is at 35 %.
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
