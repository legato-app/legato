# Handoff

**Start here:** CLAUDE.md, then this file, then [workflow.md](workflow.md) (how the work runs), then the plan-v2 sections
you need. Private notes are `docs/notes/report*.md`, on the PC that wrote them only; they are not in git.

Where the work stands, for a session with no history here. Rewrite it, short, when a branch, a release or the next step
changes; older versions are in git. Updated 2026-11-30.

## Where things stand
- **Stable v1.2.629** (2026-11-29, tag on `436dd094`); its Beta is the same code. The owner waived gate items 4 and 7.
- **Linux playback is broken in it, and not fixed.** A relay page (`955dc008`, `b4375b04`) lets a song play, but in the
  Debian VM about 6 songs in a row failed before one did. The cause is unknown. An earlier reading of that trial
  ("videos whose owner turned embedding off") was wrong: no error code was ever seen.
- **platforms** on origin = `9868928d`, `check` green, the Linux trial build green (run 46455542916, not tried, kept 7
  days). It carries the relay, `044a5b49` to `9868928d` (reviewed, 2 LOW) and the artist fixes `58ce6952`, `0fce6e82`.
  Commits after it are docs, local only. **No Beta from it until Linux is understood.**
- **The owner's new list** (2026-11-30) is the first section of plan-v2, in order. Nothing of it is started.
- **Profiles** on master, slices 1 to 5. Only Main is used until a second profile exists.
- **Theme code**: slices 1 and 2 are in Stable.

## Next, in order
1. **plan-v2 "The owner's asks of 2026-11-30", first batch**: Linux playback, the phone's song list, "Played X times",
   the "Show" menu, and measuring the rebuild on return. Waits for the owner's go.
2. **A Beta** from it, on the owner's word, once Linux is tried on several songs and the rest is reviewed and green.
3. The rest of that list, then **macOS** (branch `macos`, brief M1 to M16 in the private notes; untested Beta, no Mac).
4. **Theme code**, slices 3 and up, and **Profiles**, slices 6 and up (once the join decision is made): plan-v2.

## Waiting on the owner
- The go for the first batch, and every Beta push.
- A screenshot of a phone where the song list is barely visible; the first "less text" screen to judge.
- Flathub: the owner's own submission, in person, never an agent (manifest to turn into url + sha256 first). AUR:
  skipped, its registration is closed. winget: the pull request for 1.2.629 waits for Microsoft; its three manifests sit
  untracked in `packaging/winget/`.
- Apple signing for macOS (their Apple Developer account).
- How a device joins a profile other than Main.
- The two bench runs (`node scripts/bench.mjs --skip-build`, then `--lite --skip-build`), and the Spotify legal questions.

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

## Traps
- Light local checks: vitest per file with `--maxWorkers=1`; one cargo command at a time with `CARGO_BUILD_JOBS=2`.
  No bench, no `pnpm build`, no e2e while the machine is in use.
- `git rev-parse <a> <b>` fails: one call per revision.
- Google refuses lists, radios and artist pages for 15 minutes after a refusal (`searchpace::Quiet`): never retry in a loop.
- **A log is not a count**: the diagnostics say a same line once a minute. Count failed songs on screen.
- **A cause is a fact only once seen** (an error code, a reproduction): a brief says which of the two it has.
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
