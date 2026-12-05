# Handoff

**Start here:** CLAUDE.md, then this file, then [workflow.md](workflow.md) (how the work runs), then the plan-v2
sections you need. Private notes are `docs/notes/report*.md`, on the PC that wrote them only; they are not in git.

Where the work stands, for a session with no history here. Rewrite it, short, when a branch, a release or the next step
changes; older versions are in git. Updated 2026-12-05.

## Where things stand
- **Beta v1.2.760** (2026-12-03, from `a821f7bb`, tag `v1.2.760`) is on `origin/master`. `check`, `release`, `pages`
  and CodeQL are green on `a821f7bb`.
- **Not pushed**: the local commits above `a821f7bb` on `platforms` (`git log a821f7bb..platforms`). None is in a
  release. Opus reviewed up to `d79f1b1e`: all GO (read and targeted tests; nothing run in the app).
- **Not tried**: nothing of these commits in the running app or on a phone. No real speaker, TV or music server; no
  real audio device plugged in; no native reader for Arabic or Hebrew, Hebrew not seen on every surface;
  picture-in-picture not looked at. No older Legato has opened a WebP theme (read in the code only). The Spotify
  retirement never against a real keychain: the next `pnpm dev` clears the dev profile's Spotify key, for the owner
  to watch. Android, Linux and Lite builds are not made.
- **Recap as a story** (plan-v2, `L`, ticked): eleven slices, `882986a0` to `4ee671f8`, all in `ui/`. Seen in the web
  demo only. Its departures from `docs/design.md` and three open choices wait for the owner's word.
- **Local, in those commits**: the Local files PC half (`8af89394`); the shared-playlist password (`ed506a05`,
  `5525c1c0`); the Exportify guide in pictures (`76bb10cd`); the Radial ring on phones (`e5bece8e`); the sleep timer's
  sign (`978aa710`); the offline playlists study, written (`e471b0bc`; the choice of lead is the owner's); the review
  fixes (`22addd72` merge journal, `5da4b53d` Shuffle redraw, `8b1369e5` radio arrows in the recap); the security
  fixes (`c19f4b81` minimatch, `01b15f8a` cookie 0.18.3, which close Dependabot's alerts once on master); the
  night fixes (`f4bef19d` audiobooks give no recap, `04e8e46a` a small theme's picture scaled down, `675b9401` a
  deleted playlist's plays keep its name, library schema 28); the Settings split, done (`e10a855c` to `e1e6f63d`);
  the LOW sweeps (`c5a1f85c` to `7a9d4f94`).
- **Batches 2 to 4 of the night** (local): a long JPEG in a `.ltheme` scaled down (`76bc9149`); the merge journal
  measured (`3aa76280`); a radio group keeps one Tab stop (`aec8aa4d`); a plugin job interrupted for running too long
  counts as an overrun (`c6fa174e`); unused connector parts removed (`95331528`, `212dfed5`). Not tried for real.
- **Spotify app key, retired** (local, `9f34a729`, `a5f6fce1`, `82e75800`, `f60f80a2`): playlists, songs, Connect
  Spotify, Exportify and link imports stay. An old key leaves the keychain once, and is told once. A Spotify link
  import keeps only the first 100 songs of a playlist (`spotify_embed.rs:13`).
- **Cast** (local, `d75a62e8`, `c8fabd40`, `0d1fd19f`): reads a renderer's position and volume, keeps one cast
  session, and follows the speaker, the queue going on for local files. `90537ecc`: an end said late is seen, and
  another speaker picked stops the first. `cde3cbac`, `a8d265de`: a music server's song can be cast, relayed by this
  PC (the server's address and sign-in never reach the speaker). Not tried with a real speaker or TV.
- **Batches 5 to 8** (local): a removed song's resume point and book speed are forgotten (`6b4bc144`); dates and
  numbers in the app's language (`07763627`); a see-through PNG in a small theme file travels as lossless WebP
  (`ed940f0f`), zstd dropped after measuring (`75035fbc`); the output list follows devices plugged in or out
  (`fde0b469`), and a failed listen is tried again (`58afda27`); the Radial ring on a computer ticked on the website
  demo (`04e9723a`). Not tried in the app.
- **Now Playing** (local, `7dc01618`, `acbf6698`): the cover and the visualizer no longer run over the seek bar on a
  short window; the words stay centred where safe centring is unknown. Left: the words column on a wide, short window.
- **Right-to-left** (local, `5f1b3e2f`, `dea013dd`, `08be2ad0`, `aeacb08d`, `98f43c00`, `ba6e6e3e`, `a7404153`,
  `a85d94cb`, `4ec2daae`, `92279bd6`, `1612dd5c`, `a3956f9a`, `3af180cf`, `49bc7c2d`): styles mirrored; the player's
  pages follow the direction; lyrics and picture-in-picture's sung line lay out in the song's own direction; karaoke's
  timing offset stays left to right; arrow keys and the recap's counter stay in order; About's last-update line reads
  old to new; file extensions keep their dot; the language list opens upwards when there is no room under it. Seen in
  the website demo at 1280×800 and 400 px, in Arabic and Hebrew. Tailwind's `rtl:` follows the page, not a `dir`
  island (`3888b67b`). Not seen: picture-in-picture, the installed app, a native reader.
- **Brand**: a new logo is explored in Figma only; nothing in the repo changes until the owner gives an opinion.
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
  `9fc48b5e` (the app group), and the merges `54e1d7e6`, `443d4cf0`, `09608b7a`. The rust group's local half is
  `84a5ed94` to `13f632b2` (patch updates, rquickjs 0.15, qrcode 0.15, mdns-sd 0.22, windows-sys 0.101); notify,
  zbus and windows stay for the owner. Their licences were read from the registry, all on `deny.toml`'s list
  (cargo-deny itself not run). mdns-sd 0.22 fails at start when no network socket binds: the devices page shows it.
- **Open pull requests, not merged**: `legato-app/legato#38` (Dependabot, the rust group; 4 of its 8 checks failed
  when last read, cause not looked at) and `legato-app/legato#39` (cookie 0.18.2 to 0.18.3; the fix is local,
  `01b15f8a`).

## Next, in order
The rest of **Now Playing on a short window** (plan-v2, `S`): the words column still runs over the seek bar on a wide,
short window (1920×600 and below). What gives way there is the owner's layout choice; the figures are in the plan line.
0. **The owner's word on the push of the local commits** (nothing is pushed; a push to master is a Beta), then their
   try of the night's work in the app.
1. **File sync, the phone**: slice 3b (MediaStore, service, switch, texts, privacy row) and the interface adapter
   from if-addrs; both wait for the owner's phone.
2. **Local files, the phone half** (`M`, plan-v2:123): Android's own folder picker, several folders, an SD card too.
   The PC half is local (`8af89394`).
3. **"Less text"** (`L`, plan-v2:261): one screen first, for the owner to judge. The Linux cause of state -1 without
   a code (no lead tested yet).
4. **Listening rooms over the internet**, reported broken (hearsay): reproduce first with two instances, log each
   step (plan-v2, `M` line). Then `.ltheme` smaller still (`S`).
5. **Still open from the first batch**: the restore after "back in the app" (once the measurement is read); the
   History playlist-id reuse and its performance on a big library.
6. **The rust group, after a push**: CI's `licenses` check confirms the new dependencies' licences (read by hand
   here, cargo-deny not installed).
7. **The next Beta**: count the lines ticked since v1.2.760 (`workflow.md`, Push: 30 points). Linux state -1 is
   accepted as a known problem (the owner, 2026-12-01), but the build is tried in the Linux Mint VM first. The push
   itself still needs the owner's word.
8. **macOS** (branch `macos`, brief M1 to M16 in the private notes; untested Beta, no Mac).
9. **Theme code**, slices 3 and up, and **Profiles**, slices 6 and up: plan-v2. The launch picker waits for the owner.
   Joining (the owner, 2026-12-01): the pairing's code or QR carries the profile open on the PC.

The code-quality line (plan-v2 near line 1816) is code only. Its slices 14 and 15 are done (`56061de8` one
watched-folders state for the three places that change them, `29323a00` two constants written once); an audit of
the code written since 2026-11-27 found no other slice that removes more than it adds. The line stays open as the
owner's standing ask: audit again after the next big feature.

## Waiting on the owner
- The go for the push of the local commits (`git log a821f7bb..platforms`); nothing is pushed yet.
- Their try of the night's work in the app: the recap story, Cast, right-to-left, Now Playing. None is tried yet.
- What gives way when Now Playing's words are taller than a short, wide window (1920×600 and below): a layout choice.
- Which text sorts follow which language: the library's filter sorts with `'en'` (`filter.ts:23`), the sidebar with the
  system's collator (`Sidebar.tsx:125`), smart playlists with no locale (`smart/rules.ts:83`). To confirm.
- The go for the next Beta, and every Beta push.
- A try of the recap in the app and on a phone; their answers on its departures from `docs/design.md` ("Recap story")
  and three open choices: auto-advance, sound, a Home card.
- A first real Cast try, with a speaker or a TV: a song played to its end, the volume slider, and a song of a music
  server.
- A real audio device plugged in and out, with the output list open: the list should follow it.
- A native reader's look at Arabic and Hebrew (Weblate), and Hebrew on every surface.
- Lossy WebP or AVIF for theme pictures needs a C encoder: the figures are in plan-v2 around line 312 and 325.
- The Spotify retirement: the next `pnpm dev` clears the dev profile's Spotify key; to watch it once.
- What the Spotify batches leave: a link import keeps only 100 songs for everyone; Linux has no Connect Spotify
  (links and the Exportify file only); a phone's "remove what Spotify brought" is done from a PC.
- Which offline lead to build (Study, written in `e471b0bc`).
- Dependabot's rust group: allow notify 9's licence, or keep notify 8; zbus 6 and windows 0.101 are for a hand move.
- Whether schema 28 (`675b9401`) also clears the ids of plays whose playlist was deleted before the upgrade. Today
  only the plays after it are covered; older ones are left as they are.
- The logo: their opinion on the Figma boards (two rounds, 2026-12-05).
- A look at the Radial ring and the sleep timer's sign on a phone.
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
