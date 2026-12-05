# Legato

Desktop music player (Tauri 2 + Rust + React/TS, an Android build too) that unifies Spotify, YouTube, Apple Music,
personal servers and local files.

Read first: `docs/notes/handoff.md` (where the work stands), `docs/notes/workflow.md` (how the work is run), then only the sections of `docs/notes/plan-v2.md` you need
(open work; history in git). Overview `docs/architecture.md`, design `docs/design.md` (Figma file "Legato",
every page light and dark), playback `docs/playback.md`, dev traps `docs/development.md`.
What users read is the website, `site/` (Next.js static export on GitHub Pages, copy in `site/components/content.tsx`);
its home page runs the real `ui/` over a fake Tauri (`site/demo`: invented data, no sound, no network).

## The code map: graphify first
`graphify-out/` is the code graph (local AST, no LLM). For any question about the code, before grep or opening files:
`graphify query "<question>"`, `graphify explain "<concept>"`, `graphify path "<A>" "<B>"`. They return a scoped
subgraph, far smaller than grep output or whole files; then read only the lines they point to. `GRAPH_REPORT.md` only
for a broad architecture review. After changing code: `graphify update .`. Command not found: `py -m graphify …`.
No graph (new clone): `graphify extract . --code-only --cargo`, an empty `graphify-out/.graphify_labels.json` (`{}`),
then `graphify cluster-only .`. `docs/` isn't in it: read those directly.

## Names
Identifier `app.legato.desktop`, exe `legato.exe`. The app was called Music App until 2026-10-29; on 2026-11-13 every
format that carried the old name was renamed too (share QR prefix `LG1:`, `_legato._tcp` on the local network,
`.legatosync` files, `legato://` links, no more `musicapp://`) and nothing reads the old ones. The only thing left is ONE
catch-up for data on disk, `src-tauri/src/rename.rs` (old identifier folders and keychain entries, the `Music App Sync`
folder), with the old Run entry in `autostart.rs` and the old-install cleanup in `src-tauri/windows/hooks.nsh`: plan-v2
"Remove the rename catch-up" lists what to delete. The repo is `legato-app/legato` (website
https://legato-app.github.io/legato/), moved from the owner's account on 2026-11-25: GitHub redirects the old URLs and
installed versions look for updates there, so never create a repo named `legato` (nor `music-app`) on the owner's
account. Old share links are not read any more (the owner's word).

## Non-negotiable rules
- Serverless: no backend of ours. Secrets in the OS keychain (`keyring`), local SQLite library. Sync between the user's
  PCs: a shared folder (OneDrive or any), one file per PC, or the local network with a 6-digit code; secrets travel only
  sealed, otherwise sign in again (`docs/sync-mode.md`).
- Legal playback only: the embedded YouTube player, local files, personal servers, Apple Music previews as a last
  resort. External music plays through YouTube only; Spotify only reads playlists (the owner, 2026-11-25) and one
  song's pasted link, found on YouTube (the owner, 2026-12-05). Never
  download, record or export a platform's audio, never touch DRM. Live processing of what plays is allowed: native chain
  `crates/dsp`, YouTube in its player (`crates/shield` `live.js`, the formulas kept alike).
- Never copy code from a project under a non-commercial licence. Everything is written from scratch.
- YouTube without keys: Google sign-in in an app window (Google's own page), the session in WebView2's cookies, YouTube
  Music's and YouTube's own web APIs (InnerTube: unofficial, may break). Signed out: YouTube Music's public catalog.
  Clear non-music hidden until asked (`music_core::musicness`).
- Spotify: no app key, ours or the user's (the owner, 2026-12-01; a key left by an older version is cleared once, the
  playlists stay). Playlists (and a single song's pasted link, title and artists only), by link or Connect Spotify: Exportify's page in
  a window (`crates/shield/src/exportify.js`; its key never taken out of its page), then, on the user's demand and with a
  warning (against Spotify's guidelines), the rows Spotify's own page shows; never its token, never the TOTP in its
  player. Apple Music the same way (against Apple's terms, said first): the playlists music.apple.com shows
  (`crates/shield/src/apple.js`), never its developer or user token.
- Every HTTP client the app builds takes `music_connectors::Noted` as its resolver, every window the shield hook or
  `shield::watch` (hosts talked to: Settings › Privacy). The website's privacy rows (`PRIVACY` in
  `content.tsx`) stay true when the app reaches or sends something new.
- English for code, comments, docs and commits. Every interface text goes through `shared/i18n` (`tr`, `trn` for
  counts, `msg` in tables): English source and fallback, 19 locales in `shared/i18n/locales` keyed by the English text;
  `i18n.test.ts` fails on a text missing from one or no longer used. Setting ids (`data-setting`, search labels) stay
  English.
- Nothing confidential in tracked files: the repo is public. No secrets, keys, passwords, personal data (emails,
  addresses, names, device names), nor the owner's accounts, library, machines or usage. Those stay out of git (the
  keychain, git-ignored files, Claude Code's private memory).

## Layout (crate by crate: `docs/architecture.md`; the code itself: graphify)
- `crates/core` (`music-core`): pure Rust, no Tauri. The library (rusqlite; bump `library::SCHEMA_VERSION` with each
  migration), the pure half of each shell feature.
- `crates/connectors`: injectable URLs (`with_urls`) for mockito tests. `crates/player`: Music Detector clips (memory
  only, the app's own playback paused first). `crates/dsp`, `crates/shield`: see architecture.
- `crates/plugins`: third-party plugins installed from a local folder once the user approves their permissions (checked
  in Rust, network to approved hosts only); never secrets, files or raw IPC; API version `manifest::API`, additions
  only within a version (`docs/plugins.md`).
- `src-tauri`: thin shell, the IPC commands. All logic goes in `crates/`.
- `ui/`: React 19 + Zustand + Tailwind v4: `app/` (shell), `features/<name>/`, `shared/` (api, theme, i18n, ui).
- Android (identifier `app.legato.mobile`): desktop-only shell parts behind `#[cfg(desktop)]`, phone twins in
  `src-tauri/src/mobile/`, reqwest on rustls there, plugins desktop only. Files picked or saved through
  `shared/files.ts`, never the dialog plugin's `open` / `save`.

## Code rules
- Written for a human contributor (the owner's word, 2026-11-25): names say what a thing is in whole words
  (`playlistSort`, not `ps`; one letter only in a tiny lambda or a loop index), one job per function, a comment for
  the why the code can't show. New code follows it; old code gets renamed when a change touches it, not in bulk.
- Reuse before writing (the owner's word, 2026-11-26: AI-written code repeats itself): before a new helper, hook,
  component or Rust function, look for one that does it (`graphify query`, then grep `ui/src/shared`,
  `crates/core`); use it or extend it. A pattern written a second time moves into one shared helper (`shared/` or
  `crates/core`) with its test, and the copies call it. Deleting duplicated lines beats adding new ones.
- Backward compatible (the owner's word, 2026-11-26): a big change keeps what users already have working. A library,
  settings, theme, `.lmix`, plugin or sync file written by an older version still opens (migrate it, never drop it);
  a newer one opened by an older version is kept as is, not rewritten; synced PCs on two versions don't undo each
  other. Each migration gets a test with an old fixture.
- `shared/api.ts` is the only place that calls `invoke`; its types come from Rust (ts-rs, `pnpm types` →
  `shared/generated/`, committed), never written by hand.
- No network from the front end, images included: `shared/art.ts` → the `art` scheme (host allowlist, disk cache).
- Tauri commands that lock the library, read files or compute: `async fn` (a sync one runs on the window's thread and
  freezes the app).
- Only an installed app (identifier exactly `app.legato.desktop`, or `app.legato.lite` for the Lite build:
  `identity::installed()`) updates, each from its own feed, or edits its Run entry; only the full app migrates folders
  and keychain entries (the rename catch-up is compiled out of Lite). Any new side effect of a release build outside
  the app's folders goes behind it. The e2e cargo feature stays off in normal builds: only there may an env var move the network (`hosts.rs`).
- Updates: Stable's `releases/latest/download/latest.json` is the URL every installed version reads: keep it. Beta =
  every green push to master (`CONTRIBUTING.md` › Releasing).
- The phone remote and the OBS overlay answer private addresses only, their secret in the keychain.
- Pages are lazy (`ui/src/app/pages.ts`); a shell file never imports a page. What waits for the first screen:
  `src-tauri/src/deferred.rs`, `ui/src/app/deferred.ts`.
- A default changed for everyone: bump `DEFAULTS_VERSION` in `theme.ts`. Modules imported by tests never import
  `app/settings` (it touches `window`): pure helpers in their own file.
- Shortcuts: one table in `ui/src/app/keys.ts`; media keys are never registered (Windows' media panel owns them).
- A diagnostics log line: our own English words + an optional detail, never a title or a name in the words.
- Themes: `BRAND_GUARD` keeps elements marked `data-brand` (Legato's name, logo, legal notices) through the user's CSS.
  Default look (`docs/design.md`): Modern / Modern Dark following Windows, the sky-blue accent for playback only.
- Long lists virtualized (`@tanstack/react-virtual`). Every surface gets a right-click menu (`features/menus.tsx`), text
  fields keep the native one. No fake buttons: an unwired feature is absent or marked "Coming soon".

## Commands
- `pnpm dev`: the app with its own data (`app.legato.desktop.devbuild`), never the installed app's library.
- Before a commit, only targeted tests, one at a time: `cargo test -p <crate> <name>`, `pnpm vitest run <file>`. The
  full gate, `pnpm check` (types Rust → TS + typecheck + lint + Vitest + clippy + cargo test), runs in CI; `pnpm check`,
  `cargo test --workspace`, `pnpm e2e`, `pnpm build` (installer) and `pnpm bench` (`docs/performance.md`) run locally
  only when the owner asks.
- Android builds: the `android-build` skill.

## Conventions
- Comments in English, caveman style: `// Feb 2026: own playlists only.`
- Rust tests in the module (`#[cfg(test)]`), front-end tests next to the code (`*.test.ts`). Never real network.
- Small commits, one tested step each, Conventional Commits. Commits and pull requests never say Claude made them: no
  `Co-Authored-By: Claude` line, no "Generated with Claude Code" (the owner's word, 2026-11-07).
- `docs/notes/plan-v2.md`: tick a line when it lands; a clean-up drops ticked lines (history in git). Rewrite
  `docs/notes/handoff.md` when a branch, a release or the next step changes. Keep both short: every start reads them.
- Check API quotas and endpoints before freezing them (they change).

## Working with the owner
- They write in French: answer in French, informally (`tu`). The French interface says `vous`.
- Nothing leaves this PC without their word in the session: no `git push`, pull request or merge into master. A push to
  master is a Beta release and can deploy the website.
- No workflows or subagents unless they ask for one themself (they drain the plan's limits). When asked: one agent at a
  time, `effort: 'high'`, the price first.
- Real accounts are theirs: never type a password, accept a consent page, or drive Spotify's or Google's sign-in; an
  import or anything that writes in bulk to a real account is run by them.
- A refusal from Google ("Sorry…" page, 429) is never routed around: no other endpoint, no CAPTCHA, no quicker retry
  (`searchpace`). No bulk real searches from a script: they count against the owner's address.
- Never touch the installed app or stop a command they started. Editing `src-tauri` or `crates/` restarts their
  `pnpm dev` and cuts what runs in it. More traps: `docs/development.md` › Running and checking the app.
