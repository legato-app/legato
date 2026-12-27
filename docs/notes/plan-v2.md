# Legato: plan

Open work only. Tick a line when it lands, with its date; a clean-up drops ticked lines once a Stable ships them. Every
idea stays until it ships or the owner drops it (their word, 2026-10-31). Sizes: `S` one session, `M` a few, `L` many
(designed before it is built). Inside a theme, what a listener gains most comes first.

Stable is v1.3.113 (2026-12-21), Beta v1.3.909 (2026-12-25). Where the work stands: [handoff.md](handoff.md). The plan as it was before this
clean-up (2026-12-24), with every shipped line and each choice made on the way:
`git show v1.3.113:docs/notes/plan-v2.md`. Code comments that name a section not found here ("Theme code", "Back in the
app", "Against Liner › U2"…) mean that version. The longer specs are in [ideas/](ideas/README.md).

## Next

1. The owner's trials of Beta v1.3.909 ("To try in the real app").
2. The next Beta: `work/next` ([handoff.md](handoff.md)), what the owner's trials find.
3. What waits for the next library migration: songs played without being in the library remembered on the device.
4. The bugs marked "bug" below, then each theme from its top.

### Roadmap

The order of the big pieces, which the website's "What's next" follows (`site/components/content.tsx`): your own music
(the server in the search); smarter listening (sonic analysis); around the house (Chromecast, rooms over the internet);
a Mac version. Later, with no line of their own yet: word-by-word lyrics (the app keeps timed lines only;
[ideas/indie.md](ideas/indie.md)), Spotify's and Apple's own playback (the services' terms, below).

## YouTube Music and YouTube

- [x] `S` **bug, A refused video and the cued player.** Next and an overlap were fine (the parked slot gives a place); the first
  video of a session, after a file or restored paused, had none and another upload played. Fixed in `playOnWatchPage`.
- [ ] `S` **Signed-out YouTube search**: check it on the owner's PC; if it still fails, read the error under the search.
- [ ] `S` **Three questions from an installed log (2026-12-09)**: some starts say the last run ended without closing (a
  crash, a shutdown?); WebView2's browser process exited once; YouTube Music answered 401 to a playlist change (signed
  out: signing in again in Settings › Accounts settles it).
- [ ] `M` **Long mixes and DJ sets split by their chapters**, a setting that is off by default. Built: chapter markers
  or the description's timestamps, each part a row of Up next (`videoParts.ts`). Left: the pinned comment's timestamps
  (a separate request), Music Detector naming the parts without a name.
- [ ] `M` **Watch-page player**: hide YouTube's own playlist panel (its "My Mix") and stop its autoplay into a Mix
  (`crates/shield/src/watch.js`). The column it sits in is hidden already and the end pauses; the rest needs a real
  watch page, behind YouTube's cookie choice in a new profile.
- [ ] `S` **Hide explicit songs**: never tried on real answers. The code reads YouTube Music's "E" badge on songs and
  rows (`explicit_badge` in `ytmusic.rs`), so the old note that page rows give no flag is stale; to check on a real
  page.
- [ ] `S` **Second YouTube embed**: measure what the hidden one costs, only if a real CPU or memory problem points at
  it. It exists for an overlap or to hold Next's video cued. Unloading it was weighed and not built (2026-11-18): it
  would undo the cued Next, and a video made again never starts in the tray's hidden page.

## Playback and sound

- [ ] `M` **Two files overlap in a crossfade**: today they fade out, then in; only YouTube to YouTube overlaps, though the
  setting's picture shows it for all. Drafted on `work/overlap`; the owner's choice: finish it, or correct the picture.
- [ ] `M` **Opus files** listed and played: built on `work/opus`, its decoder crate is weeks old: the owner's choice.
- [x] `S` **bug, A radio station that changes its format midway** (MP3, AAC): it plays on. Left: one that turns to Ogg or FLAC
  midway is silent until played again.
- [ ] `S` **The phone, a call over ten minutes** off screen leaves the song paused once it ends.
- [ ] `L` **Sonic analysis, ours and local**: energy, brightness and mood, from local files and from what plays live
  (measured, never extracted), stored per song, to feed similar songs, song radio and sweet fades. Built, off by default
  (Estimate tempo): tempo and key of local files, into empty fields only (`crates/player` `tempo`, `key`). Real songs
  are the unknown: octave errors and the key's thresholds need an ear on a test set.
- [ ] `L` **Cast to Chromecast** (its own protocol). DLNA / UPnP is built, for local files and personal servers' songs
  (`docs/playback.md` › Cast to speakers), never tried on a real speaker.
- [ ] `L` **Practice mode for musicians**: chords shown (no source gives them; the key is the tag's or the estimate).
  The A–B loop, practice speed, metronome and count-in are built.
- [ ] `L` **Living-room mode**: the player bar enlarged beyond the zoom, judged on a real TV. Built, off by default:
  arrows and gamepad, on-screen keyboard, TV home with its Up next row.
- [ ] `L` **Podcasts by RSS** (open feeds, streaming only, no download). Built, off by default: feeds, played marks,
  OPML, a six-hour check; long episodes resume and speed is the Live Editor's. Left: a try on real feeds, then decide
  what is missing.
- [ ] `S` **Focus and workout sessions**: only the no-lyrics filter is left. No library field says a song has lyrics
  (they are fetched per song), so it needs a data source first: the owner's call.
- [ ] `M` **Blind test on several devices** (LAN): rounds, turns and scores in step between them. A sync design first.
- [ ] `S` **AutoEQ profiles for known headphones**: to drop, on the owner's own rule (2026-11-27: only if the data
  licence allows a free public app). Checked 2026-11-28: the code is MIT, but the measurements carry no licence and
  their sources state no reuse terms. Otherwise: written permission first, then mapping parametric filters onto the
  10-band equalizer.
- [ ] `L` **Exclusive WASAPI output**, bit-perfect, for local files.
- [ ] `S` **Visualizer style previews** use the visualizer's own painter (`VizThumb.tsx`), not the real sound.
- [ ] `S` **Internet radio: the station's own metadata** (what plays now). The engine asks for no ICY data today; needs
  a real station. The phone's tab is done.

## Library and imports

- [x] `S` **bug, New songs of an imported playlist hidden far down** (the owner, 2026-12-26; mended 2026-12-27): they came in
  under the songs once added from Legato (`playlist_added`), put back on top by every import. Now each takes the service's
  place, or its own date's when it isn't on the service, or when the service shows it among newer ones (`place_held`,
  `place_by_date`). Tried by a real import (v1.4.37), whose last five went to their dates on a copy of that library. Left:
  - [ ] A song only here, in a list where none was ever sent (Spotify's always): nothing tells its date's place, so it
    stays at the newest end, songs new on the service below it.
  - [ ] Two PCs on two versions: the older one puts its songs back on top at each import, until it updates (order only).
  - [ ] Sync Mode doesn't carry `sent` (`syncmode.rs`, the insert into `playlist_added`): a song from another PC is marked
    "not sent" here though YouTube has it, so the interface offers Remove for it. To check.
- [x] `S` **bug, The copy of an imported playlist sorted by date the wrong way round** (the owner, 2026-12-26; mended
  2026-12-27): it now keeps the end its newest songs are on, and a song added to it joins that end. Left:
  - [ ] A copy made before stays the wrong way round (duplicate it again), and no menu changes it: "Date added order" shows
    on imported playlists only (`menus.tsx`).
- [x] `M` **A pasted YouTube video that is a list of songs** (the owner, 2026-12-26; landed 2026-12-27): a window lists its
  songs, from its chapters or its description, all ticked, 30 seconds of each to hear, the ticked ones imported
  (`docs/playback.md` › Deezer and Apple Music links). It also mends the chapters of long videos: YouTube sends each
  twice, and they were refused. Decided alone (2026-12-27): each song is looked up as its own (`ideas/last-batch.md`),
  never a slice of the video, and one not found is said as for a typed list; "long" is a last song starting at 10
  minutes or later; the window also adds the whole video as one song; the player goes on once the window is closed.
- [ ] `M` **Local files, two ways in on every device** (the owner, 2026-12-01): Legato finds the music by itself, or the
  user picks the folders. Built on both, none tried for real: a PC offers Music and Downloads with their number of
  songs, unticked (`FoundFolders.tsx`); a phone picks its own folders. Left:
  - [ ] PC, find: tried on a real PC, then judged.
  - [ ] Both ways stay changeable in Settings › Accounts › Local files, the folders already picked stay as they are, and
    the welcome gives the same choice (`WaysIn`). To check against what is built. The folder for files received from
    another device is there (`receivedFolder`).
- [ ] `S` **Link to a file by hand**, with Unlink, and a "copy on this device" sign on a song: what the linking of
  "Channel - Artist - Title" files left (2026-12-02).
- [ ] `S` **Counting Music and Downloads**: a folder on a network share that hangs holds `read_dir` past the 5 s limit,
  so the rows come late (the window stays free; `count_songs`).
- [ ] `S` **Connect Spotify, the cases not tried**: playlists inside a library folder, a collapsed library column, an
  expired session, the window covering Legato while it reads (Cancel in the toast may be behind it), a list with local
  files.
- [ ] `S` **Public playlist links from more services** (TIDAL, Qobuz, Amazon Music), the way Deezer's work. A single
  song's link from these is read already (`song_page.rs`); playlists not looked at.
- [ ] `S` **Streamed songs have no genre, year or tempo**: no source gives them without a new host.
- [ ] `S` **Songs never searched on YouTube**, for the owner to choose (each costs requests): search them in the
  background at the import's pace; a `FIND_MAX` above 150; an import cancelled midway going on at the next start. Today
  the playlist page counts them and a button searches them.
- [ ] `S` **Smart playlists from words**: the language-model half, with the user's own key. The owner decides the
  service and its privacy row.
- [ ] `S` **Last.fm "Discoveries"**: left for the owner (its public API has changed).
- [ ] `M` **Concerts near the user** from the artists they follow: a public API with no account, a privacy row; the
  API's terms first.
- [ ] `M` **SoundCloud sets and likes**: set aside (the owner, 2026-11-07). Its API terms (§01, §03, §10.4) forbid
  rebuilding its sets on YouTube without a registered app. Today's way, untried: a CSV export from Tune My Music through
  Add music › song list.
- [ ] `L` **MusicKit** (Apple Music's own playback): waits for the owner's paid Apple Developer account (2026-12-01).

## Personal servers

- [ ] `S` **A server that always announces one song too many** keeps its deleted songs here, with no word of it.
- [ ] `L` **Keep offline from the user's own Subsonic or Jellyfin server** (the owner, 2026-12-05). Built on every
  platform and in Lite; the copy is the server's original file, and a phone waits for Wi-Fi unless "Copy over mobile
  data" is on. Left: a try on a real server and a phone.
  - [ ] Offline copies from Plex: set aside by the owner (2026-12-05) until its terms are read.
- [ ] `S` **Your server in the app's search**: `Conn::search` exists for the three kinds, `catalog_search.rs` doesn't
  call it. It would only add songs newer than the last sync (30 minutes), for a request per search and a result kind
  that plays without being in the library: skipped twice (2026-11-06, 2026-11-11). Worth it if a sync gets slower.
- [ ] `S` **Reordering a server's playlist from here**: imported playlists can't be reordered in the app, so there is no
  order to send yet. Jellyfin's and Plex's playlists stay read-only.
- [ ] `S` **Plex album gain**: read `albumGain` once a real server shows what it is relative to. Today Plex's `loudness`
  gives a song's gain (`plex.rs` `replay_gain`).
- [ ] `S` **Plex's Sign out ends nothing at Plex**: Legato stays in plex.tv › Authorized Devices until the user removes
  it there (the privacy row says so). Plex documents no removal call, and the one others use needs the account token,
  dropped on purpose: skipped 2026-11-11.
- [ ] `S` **Plex's JWT sign-in** (a device key pair, a token renewed each week), if Plex retires the long-lived tokens.

## Phone (Android)

- [ ] `M` **The sound sometimes crackles** (the owner, 2026-11-18: a YouTube song, Bluetooth earphones, screen off or
  app in the background; 2026-11-19: "the Live Editor"). Never switch the live processing off to dodge it (their word).
  Fixes in `live.js` since then: a listening-only context with no output of its own, and effects at rest unwired. The
  cause is likely, not certain; only the phone can tell ("To try"). If 8D or reverb alone still crackles: a lighter
  reverb on Android.
- [ ] `L` **The devices sync while Legato is in the background** (the owner, 2026-11-18). Built: a round as the app
  leaves the screen, and the silent playback service kept 30 s for it. Longer would need a WorkManager job or a
  permanent notification nobody asked for: to weigh once that is tried.
- [ ] `L` **Less text everywhere, the phone first** (the owner, 2026-11-30): remove explanations, an icon where a screen
  loses its meaning, labels already translated. Rewriting means 19 translations: last resort. Done: Add music, Accounts,
  sharing, Home, History, Stats, Up next, Settings. The owner on the first screen: better, text still in places
  (2026-12-16). Stay: legal warnings (Spotify, Apple), privacy, confirmations of a deletion, accessible names.
- [ ] `L` **Mobile version**: Android ships as an APK (each Beta's, offered in the app); its spec and what stays
  desktop-only are in [ideas/mobile.md](ideas/mobile.md). What is left is the lines of this section, the phone tries,
  and:
  - [ ] iPhone: not for now (the owner, 2026-11-07); later, their signing choice (Apple Developer Program, or an
    unsigned .ipa).
- [ ] `S` **Android's 16 KB pages**: `liblegato_lib.so` needs the documented NDK 30 (27.1 is refused). The dialog also
  named `libsurface_util_jni.so` and `libimage_processing_util_jni.so`: those look like CameraX's, which left with the
  native QR scanner (2026-12-16), to confirm on a new build.

## Linux

- [ ] `M` **bug, Some videos stay at state -1** (2 songs of 8 in a VM, 2026-12-16, though Windows plays them). They are
  no longer skipped for good: tried again at the next play, on another upload. Left: why WebKitGTK leaves them there.
- [ ] `M` **bug, YouTube songs fail** (seen 2026-11-29, 2026-11-30 and 2026-12-05 on Debian and Mint VMs: error 150 on
  first uploads, "stuck after a reload, state -1"). Accepted as a known problem for Betas (the owner, 2026-12-01).
  Leads, none proven: the relay page (`embed_relay.rs`), WebKitGTK's autoplay rule, a frame inside a frame, third-party
  cookies refused by default.
  - [ ] Whether the fix of 2026-12-16 holds: `refused.js` could not see Google's refusals on WebKit, so they looked like
    -1. The log should now say "Google refused the video".
- [ ] `L` **Linux for both versions**: every format is released (AppImage, .deb, .rpm; .flatpak and AUR files for the
  full app), x86_64 and ARM64. What the interface hides there is `MISSING_ON_LINUX` (`ui/src/shared/platform.ts`); an
  entry leaves when its Linux twin lands. Left:
  - [ ] `S` Measure the Lite on a small ARM64 machine (RAM, CPU while playing) against the Windows target below.
  - [ ] `S` LOW: `Gtk-CRITICAL gtk_widget_get_scale_factor` and `Gdk-CRITICAL gdk_seat_get_keyboard` at every start on a
    Wayland seat. Harmless so far: check on a real desktop.
  - [ ] `S` Global shortcuts: the plugin works under X11 only. The design wanted Settings to say so under Wayland;
    nothing in the code does (checked 2026-12-24).
- [x] `S` **Raw words in the interface**: an error from Rust, a library or the system is said in the app's words, in every
  language, with what to do (`shared/errors.ts`); its own words go to the diagnostics.
- [ ] `S` **Two questions from the Linux trial**: "youtube: time to sound, asked" counts from a song restored paused; pairing
  two PCs carried the language too (a synced setting): the owner says whether two PCs may keep different languages.

## macOS

- [ ] `L` **A macOS build, unsigned first**, built by GitHub's Actions (the owner, 2026-11-07); signing waits for their
  Apple Developer account. A trial `.dmg` builds (`macos-trial.yml`, Apple silicon), never opened on a Mac. Next: open
  it, note what breaks (the embed in WKWebView, `live.js`, the Google sign-in, the keychain, the title bar), then the
  menu bar.
- [ ] `L` **The media panel off Windows**: Linux has it (MPRIS, `media/linux.rs`); macOS' Now Playing is left.

## Sync, devices and sharing

- [ ] `L` **Sync Mode carries every local file between the user's devices** (the owner, 2026-12-01), as fast as
  possible. The design, the owner's answers and what is built: [file-send.md](../file-send.md) › The automatic half. The
  wire and the disk half are built and used by file sending; the automatic sync itself has no shell, interface or phone
  half. Left, in this order:
  - [ ] The design's own transport and lists: built for picked files; the automatic session is left (folder token,
    `.lrc` pairing, MediaStore's names on Android). First useful slice: PC to phone, one folder, the size question, no
    deletion.
  - [ ] Before the first copy, the size said and a yes asked, on the device that receives.
  - [ ] Speed, measured and not guessed, beside LocalSend and `iperf3` on the same link.
  - [ ] Resume, progress, pause and cancel; a half-received file never enters the library.
  - [ ] Off until the user turns it on, per device; songs and playlists sync as before, an older Legato ignores it.
  - [ ] A file deleted on one device is deleted on the others: the part that can lose the user's music, a test per case.
  - [ ] Its setting: "When a file is deleted on another device" (move to the bin, delete for good, keep).
- [ ] `L` **Send picked files to a paired device**: built ([file-send.md](../file-send.md)), a phone receiving into
  Download/Legato. Left: a try between two real devices, a transfer that survives the app being closed.
- [ ] `M` **Listening rooms over the internet don't work** (the owner, 2026-11-30, hearsay: not reproduced). Fixed
  2026-12-16 by reading: clocks apart, both relays used. Left: two PCs on two networks (a phone's hotspot for one); the
  log now says which step stops. Known limits: no TURN, so two strict NATs can't meet; a relay may refuse a PC whose
  clock is over a minute off.
- [ ] `L` **Listening rooms over the internet, no server of ours** ([rooms.md](../rooms.md) › Over the internet): built
  for desktops. Left: that try, then the phone (`aws-lc` on Android's NDK, untried).
- [ ] `M` **Sharing**: a one-off code that works between two networks (wormhole words, through a public relay: the
  owner's word needed).
- [ ] `S` **Share page**: no covers and no player yet (covers would load from YouTube's host for the visitor).
- [ ] `M` **Sign in with Discord, for a profile**: built, optional and off by default, shown as not verified. Left: the
  bot's signature that would prove it, a server of ours, so the owner's call against the serverless rule.
- [ ] `M` **Discord bot** (the owner, 2026-11-13: later, for social features; optional, an exception to serverless the
  owner validates). Its application exists on Discord's portal.
- [ ] `M` **Stream Deck plugin and an Xbox Game Bar widget**: the first is built ([streamdeck.md](../streamdeck.md)),
  never loaded by a real one. Left: the widget (a UWP package).

## Profiles and Legato Lite

- [ ] `L` **Profiles on one PC**: built, desktop only ([architecture.md](../architecture.md),
  [sync-mode.md](../sync-mode.md) › Profiles). Left: how another computer or a phone joins a profile that isn't the
  first (the owner's call: today only first profiles match, and only the first syncs over the network); the lock covers
  commands, not background rounds; its Figma pages. No picker at launch (the owner, 2026-11-27: the app opens on the
  last profile).
- [ ] `L` **Legato Lite** (the owner, 2026-11-25): Windows and Linux are released. The cuts are one table
  (`ui/src/shared/liteCuts.ts`), each to be measured, and Lite never deletes what it doesn't show. Left:
  - [ ] `S` Measure it (`pnpm bench --lite`, the owner runs it), a row in `docs/performance.md`. Target against the full
    app, same PC and day: RAM at most 120 MB paused, 150 playing, 50 in the tray after 10 min; CPU at most 0.1 % of the
    PC paused, 1.5 % playing; with YouTube, at most 400 MB and 20 % of a core.
  - [ ] `M` Android: its own overlay (`app.legato.lite.mobile`) and an APK feed per edition. `apk.rs` `BETA` is the full
    app's `latest.json`, so a Lite phone would be offered the full APK.

## Themes, plugins and layout

- [ ] `M` **Theme and plugin gallery without a server**: one `index.json` in a GitHub repository (name, kind, url,
  sha256, size), browsed from Add-ons, a download refused when its hash differs, then the usual import or permission
  review; authors submit by pull request. Needs the owner's repository and their rules (who may publish, pinned
  commits). Not before: an empty gallery is a fake button.
- [ ] `L` **Rearrange the app by dragging its parts**: built ([design.md](../design.md) › Theme layout), nothing tried
  in the app. Leaves with its try.
- [ ] `S` **Figma for the Rearrange mode**, light and dark, per `docs/design.md`: the handles, the floating bar, the
  header menu, the width edge. Needs the owner's Figma open.
- [ ] `S` **A verified plugin author's picture**, shipped beside `crates/plugins/trusted-authors.json`. The owner chose
  the Legato logo (2026-11-27); no file is there yet.

## Interface

- [ ] `S` **The picked row** in the sidebar, Settings and song lists is told by a fill of 1.07 to 1.35:1: a 3 px mark at its
  start would show it on any theme. The owner's choice.
- [ ] `S` **The website's pictures** of the player and the Live Editor (`site/public/shots`) show the old layout.
- [ ] `S` **Now Playing's tab is called Sound, its panel Live Editor**: one name for both, the owner's choice.
- [ ] `S` **Snap layouts on our maximize button** (Windows 11: `WM_NCHITTEST` → `HTMAXBUTTON`) and Windows' own minimize
  and maximize animations. Built together with the owner at the PC (their choice, 2026-11-11): WebView2's child windows
  cover the title bar, and a mistake breaks the window's buttons for everyone.
- [ ] `M` **Right-to-left languages and community translations**: Arabic and Hebrew are in, mirrored,
  machine-translated. Left: native readers (does arrange mode's undo mirror?), Weblate (not set up), picture-in-picture
  and the installed app seen in both.
- [x] `S` **Settings labels**: read them in the app in every language, and the descriptions' length.
- [ ] `S` LOW, **Arrow keys in radio groups**: only the recap's take them (`Segmented` with `arrows`). In living-room
  mode the arrows move between controls, so each place needs its own look first.
- [x] `M` **Counts in each language's own plural forms**: `trn` knows one and other only, so Arabic, Russian, Polish and
  Ukrainian read wrong for some numbers (`Intl.PluralRules`, the other languages' texts unchanged).

## Website and reach

- [ ] `M` **Reach**: Legato is in winget (`Clovis500c.Legato`), its first package (microsoft/winget-pkgs#474341, 1.1.681)
  merged on 2026-12-24; 1.2.629 (#492425) still waits for a moderator. Left: a new pull request once the
  Stable that ends the current push is tried and settled, not 1.3.113 (the owner, 2026-12-24); then a manifest per Stable
  (`packaging/README.md`), and winget named on the website. No Scoop.
- [ ] `S` **Community**: a showcase of themes on the website, once there are themes to show. Discussions are linked from
  Settings › About.
- [ ] `L` **The website made beautiful, with developer docs** (the owner, 2026-11-13): three slices shipped
  (`docs/design.md` › Website). Left for the owner's eyes: the chapters below the hero, the Features block, the longest
  lines in the 17 translations.

## Code quality and workflow

- [ ] `L` **Code quality** (the owner, 2026-11-26: AI-written code repeats itself). A standing ask: audit again after
  each big feature, one cluster per commit, behaviour unchanged, no new dependency. Two audits done; 0.56 % of lines
  repeated on 2026-12-16 (jscpd). Tried and left, because the shared helper cost more than it saved:
  - [ ] the queue entries of the right-click menus (`menuItems.test.ts` reads each id in the source, which a builder
    hides);
  - [ ] the sidebar's and phone tabs' entries;
  - [ ] the one-line list comparison (`libraryPatch.ts`, the player store);
  - [ ] the three FNV hashes (`banner.ts`, `filter.ts`, `smart/rules.ts`).
- [ ] `M` **The "To try" list as a scripted checklist**: a dev-only page that drives each step and logs the result.
- [ ] `S` **Faster CI**: `cargo nextest` (leaves doctests out: a second step) and `sccache` (may cache twice with
  rust-cache), each tried on a branch. The macOS job already skips pushes that touch no Rust.
- [ ] `S` **`graphify hook install`** (the owner's go), then drop the `.gitattributes` line it adds.
- [ ] `S` **Remove the rename catch-up**, when every PC of the owner runs the new name: `src-tauri/src/rename.rs` and
  its call in `lib.rs`; the old Run entry in `autostart.rs` (`OLD_NAME`, `music-app.exe`); the old-install cleanup in
  `src-tauri/windows/hooks.nsh`; the old identifier in `identity.rs`, `e2e/e2e.test.ts` and `scripts/bench.test.ts`; the
  `Music App Sync` note in `CLAUDE.md` › Names. The `music-app-sync` seal label stays (`syncmode.rs`: old files need
  it).
- Dependabot alert #1 (`glib` 0.18, Linux only, through Tauri's GTK3) was dismissed: check again at each Tauri upgrade.

## Waiting on the owner (outside the code)

- [ ] **Settings lost to a Lite sync (2026-11-28)**: restore them from the daily library copy (steps in the private
  notes). The fix has shipped.
- [ ] **Plex's Terms of Service**: the page refused an automated read (2026-11-06), so nothing in them was checked.
  Whether they say more about third-party apps is the owner's read, and trying it with their account.
- [ ] **Discord shows "Listening to Music App"**: rename the app on Discord's developer portal.
- [ ] **Trademark search for Legato** (INPI, EUIPO, USPTO classes 9, 41, 42).
- [ ] **Figma**: muted text (ink3) in light is #606060 in the app, #6B6B6B in the file; rename the file "Legato ·
  Design".
- [ ] **Spotify, copying songs**: Ctrl+A, Ctrl+C on a private playlist in its desktop app, pasted into Notepad: links,
  one per line?
- [ ] **Spotify's data export**: ask for it (Privacy settings), then open the ZIP in Add music › Connect Spotify › Open
  Spotify's data export. Are private playlists in it?
- [ ] **Playlist files from other players** (foobar2000, VLC, MusicBee, an `iTunes Music Library.xml`) through Add
  music.
- [ ] **Quit the installed Legato from the tray and open it again**: a session closed its hidden single-instance window
  by mistake on 2026-10-31. Likely moot after the updates since.

## To try in the real app (was "Check live in the real app")

Built and tested in code, never driven for real; all of it is in Stable v1.3.113 unless a line says otherwise. Tick a
line when it was seen working; a failure becomes a line above. What only a person can judge (by ear, by eye) is said so.

### New since v1.3.113 (the push of 2026-12-24)

- [ ] **Volume normalisation** (it replaces Adaptive Sound and Volume levelling): the line under "playing" below, and a song
  never heard that starts quietly.
- [ ] **Paired devices**: Legato closed then opened on one, the other sees it within seconds, also from the tray; a PC
  asleep three minutes then woken; a phone left fifteen minutes; Wi-Fi off and on.
- [ ] **Your own queue**: a list played over it, then Undo; songs added by hand kept.
- [ ] **YouTube Music**, on an account: an album's and a playlist's page, Save; an artist's page, Follow; one search that
  finds artists, albums and playlists; History › YouTube Music; a playlist changed on the phone reaches Legato within
  15 minutes, a song swapped for another within a day.
- [ ] **Home, Settings, Add music and Now Playing** as redesigned, on the PC and the phone.
- [ ] **A large text** (Android's text size at its maximum): no line runs into another.
- [ ] **Likes and lists**: a like made signed out goes out once after signing in; a shared playlist named Liked Music stays
  a playlist of its own.
- [ ] **Files from elsewhere**: an old `.m3u` with accents; a Russian or Japanese one in an old encoding is refused with
  what to do; a playlist of more than 2,000 songs comes in whole.
- [ ] **The user's own server**, a test one: emptied or its drive away, the songs stay and Settings › Accounts says so.
- [ ] **Song info**, on copies: the title, the cover and the lyrics of an MP3, a FLAC and an M4A changed, then the file
  opened in Explorer and another player; the same while Legato plays it.
- [ ] **Quick presses**: Pause, Play and Next in a hurry on files and on YouTube songs; a YouTube song paused right after
  its click on a slow connection stays paused.
- [ ] **Links and questions**: a playlist link canceled, tried again, then Back; a double click on a delete button.
- [ ] **Now Playing with a real video**: the Show switch over the picture's middle, a very low window, the heart beside a
  long title; song and volume bars on the owner's own theme.
- [ ] **A long list imported**: the count, Cancel midway, two files dropped at once.
- [ ] **Shortcuts on an AZERTY keyboard**, Windows: one on Z and one on `!` set in v1.3.113, then the update: Settings shows
  both, both work (only an invented keyboard map was tried).
- [ ] **On a phone, a call and the widgets**: Play pressed during a call says "Plays after the call", and does; Legato closed
  by Android, then a widget's Play; a phone with no widget.
- [ ] **On a phone**: a link shared into Legato, a song shared out of it, the icon's shortcuts, the heart on the lock screen.

### On a PC: first, what changed most

- [ ] **Theme code**: import `examples/themes/now-glow`, allow its code, change page and song, Take back; hold Shift at
  start for a safe start; a theme synced from another PC asks again.
- [ ] **Theme layout and Arrange mode**: a theme with a layout imported (its layout, colors only, cancel); every kind of
  handle, by mouse and by keyboard; hide and show again; Done, Undo, "Default layout"; a moved sidebar with the library
  open wide; right-to-left; a plugin's panel in a column.
- [ ] **Theme files**: a theme dropped on the window (added, picked, Undo); `.ltheme` with a photo, a see-through
  picture and a short JPEG, exported and opened again (WebP quality 85 by eye).
- [ ] **Right-click menus**: the first one opens at once everywhere (sidebar, player bar, Up next, title bar); Settings
  › Right-click menus: tick, reorder, Reset per kind. Hidden parts of Now Playing, and Show hidden parts.
- [ ] **Settings as reorganised**, and the screens with less text.
- [ ] **Profiles**: add one, switch (the restart, the other Google session and library), a code and its lock screen,
  remove one (its copy in `profiles/removed`), the avatar menu.
- [ ] **The recap story**, light and dark: its cards, its sound, Mute, Home's card in January, Save and Copy, "Also on
  Last.fm", the check under the last card.
- [ ] **The search bar**: criteria and their bubbles (`in:`, `artist:`, `year:`…), a lyrics line finding its song, a
  typo, a big library's typing speed, the app's pages and settings by name ("shuffle", "dark", "stats", in French too),
  a search made from the player leaving it.
- [ ] **The black rectangle** over the app after a refused video played from its watch page: gone? If not, the log's
  "watch" lines say why.
- [ ] **The loading mark** and its pace; Tilted on a real taskbar; Now Playing's words on a short window.
- [ ] **Unplugged drive**: a watched folder on it keeps its songs, and they come back.

### On a PC: playing

- [ ] **Volume normalisation**, by ear: a loud video, a quiet file and a server's song in a row come out as loud, from the first
  second; a quiet start and a loud chorus stay so, with no swell; Quiet and Loud move the whole song; an album played in order
  keeps its quiet songs quiet, shuffled it doesn't.
- [ ] **Shuffle and what follows**, by ear: a playlist of a few artists (none twice in a row, today's songs last);
  Shuffle on in a radio or a mix draws other songs, off brings back the old ones; mixes from a song, "New for you", the
  reason shown in Up next; Never play this artist again.
- [ ] **Radios** from an album, a playlist and an artist, signed in and out: its own songs one in three, Up next naming
  it, more songs at its end with autoplay off.
- [ ] **Mixes page** at an hour you listened at on the same weekday two weeks running: "Your Friday evenings", in French
  too; the varied covers; no mix from a video that isn't music.
- [ ] **Fades**: an album from its first song has no dip (YouTube Music and local files), a playlist of singles still
  fades, the sleep timer's last song fades out; the curves, fade on skip and on pause, by ear; a refused embed never
  keeps sounding.
- [ ] **Output devices**: headphones unplugged, a Bluetooth headset turned off (YouTube, a local file): paused at once;
  the default output switched by hand while a file plays, then paused; volume and equalizer per output.
- [ ] **Pause during calls**: a Teams test call pauses the song and it goes on after; also with Windows' Communications
  on Do nothing, and a call on another device.
- [ ] **Network cut** while a YouTube song starts: paused, one message, starts again on its own.
- [ ] **A song that stayed black and silent**: when Google limits the address, the log says "Google refused the video,
  loading it again" and the song starts about 8 s in; refused again, "Too many requests", nothing blocked. On a real
  import: no "YouTube refused searches" line.
- [ ] **"No sound could be taken"** gone from the second YouTube video on; Next 10 s into a song is quick.
- [ ] **Repeat, tray menu, media keys** on a real keyboard; a blocked video falling back; Auto on a real music video;
  resume after a real restart and after an update; the updater between two songs.
- [ ] **Long videos and books**: a DJ set split by its chapters (a part ending, Next, Previous, a part removed, Shuffle,
  the app closed mid-set); a real `.m4b` and an mp3 with chapters; a podcast feed.
- [ ] **Practice tools**, by ear: A–B loop (L key), practice speed, metronome, count-in; tempo and key estimated on
  known songs; the station list and a radio stream.
- [ ] **Lyrics**: the panel's glide and a seek across the song with real timed lyrics, light theme, animations off;
  Karaoke on plain lyrics and over a video; a translation from MyMemory, also under Karaoke's lines and in another
  language; other lyrics picked and kept; readable on a light cover.
- [ ] **Visualizer**, by eye on real music: weighting and colours, the radial ring moving, a `.milk` preset, 60 fps on a
  long song.
- [ ] **Picture-in-picture**: P and on minimize (title bar, Win+Down, Win+M), two screens, back to a maximized window.
  Cover display (C) on a second screen; the screen kept on while a song plays.
- [ ] **Blind test**: players taking turns, the artist-only game, a game from one playlist, the time to answer.
- [ ] **Alarm** from the tray, the PC awake and asleep; voice commands with real speech; focus and workout sessions.
- [ ] **Living-room mode** on a TV with a pad: the TV home, the on-screen keyboard, Up next's tiles.

### On a PC: library, imports and accounts

- [ ] **A backup merged in** (Settings › Library and storage › Add from a backup), with its settings and without; Back
  up, then Restore (the app restarts on it, `library-before-restore.db` beside the library).
- [ ] **Files dropped from Explorer**: a folder (in Local files), a few songs (in the library after a restart, the
  notice's Play), a `.lmix`, a theme, a QR picture. Music and Downloads offered with their counts.
- [ ] **Pasted links**: Deezer and Apple playlists, a `link.deezer.com` one, a Spotify song, songs from other services
  (TIDAL, Qobuz, Amazon Music, Bandcamp…), a SoundCloud song and its `on.soundcloud.com` short link (a set says why it
  can't).
- [ ] **Songs added from Legato to a YouTube playlist**: after the next import, the songs new on YouTube are on top and those
  sent from Legato haven't dropped to the bottom; a copy of that playlist sorts by date the right way round.
- [ ] **A long YouTube video of songs**: driven in the dev app on 2026-12-27, signed out, by Ctrl+V (chapters, then times in
  the description only; previews, the music paused and back, two songs of 13 imported, an ordinary song). Left: the
  previews by ear, the link given in Add music and the search bar, the light theme and a phone; a podcast or a tutorial
  with chapters stays one song.
- [ ] **Connect Apple Music**: every playlist with its cover, a long one and Favorite Songs read to their end, a second
  import updating them. If it breaks, look at `apple.js`'s selectors first.
- [ ] **Connect Spotify and Exportify**: real names on a real export, the guide's pictures; Disconnect asking to keep or
  remove what only Spotify brought; songs with doubtful matches listed at an import's end; "Find full versions" on songs
  never searched.
- [ ] **YouTube Music**: the sync every 15 minutes, silent on a refusal; one Liked Music only, imported likes on top
  until the account takes them; add to and remove from a playlist (Undo, Add anyway), from the player too; Home's
  shelves; another Google account; the hidden session refresh on a PC with Windows Hello.
- [ ] **Titles written "Title - Artist"** ("like that - doja cat *slowed*") the right way round, in a search, a pasted
  link and mixes; made-up mixes cleaned out once at the update.
- [ ] **Remixes**: a `.lmix` exported, dropped and double-clicked (app open and closed), its link, one carrying a local
  file's audio and the box before it.
- [ ] **Discord**: a picture and a `.lmix` link pasted; Sign in with Discord; a shared song naming its sender; the
  presence's artist picture.
- [ ] **History and Stats**: "Played N times", where a song was played from, Listens and streaks counting listens only;
  Library health.
- [ ] **MusicBrainz and Wikipedia**: a song's credits, an artist's links and short bio, on the real services.
- [ ] **Share**: a playlist with a password; a picture pasted into a chat app and saved as PNG or JPEG; the QR code
  scanned by the webcam (WebView2's camera prompt).
- [ ] **OBS overlay** in a Browser Source; Settings › Privacy's list of a real day; Storage's sizes and Clear buttons;
  Copy diagnostics and Save.
- [ ] **A real update from 0.1**: Legato installed, the old folder and shortcuts gone, library, sign-ins and Open at
  startup kept.
- [ ] **Legato Lite** installed beside the full app, and alone (`legato://` links, its own updates).
- [ ] **Calm look** (Glow Off, Soft, Strong, light and dark; the player's More; Back and Forward appearing once you
  moved): anything missed is one class to put back. Playlist covers Split, Stack, Strips and Colour aura; the big scroll
  asks only for small covers.
- [ ] **The rest of the 2026-10-31 to 2026-11-07 runs**: SponsorBlock on (a real intro skipped, Undo), Skip silence
  across crossfades, Shift + wheel for the volume, the Jump List, a playlist's import plays songs not looked up yet, the
  website's French page.

### On a phone

- [ ] **Crackles**: a YouTube song, Bluetooth, screen off, in order: as before; the Live Editor used then reset;
  crossfade on; 8D and reverb on; speed or pitch changed; early song ends off; the YouTube Music app on the same
  earphones (crackles there too = Bluetooth alone).
- [ ] **Back in the app as left**: [comeback.md](../comeback.md)'s last paragraph.
- [ ] **Connect Spotify**: "Open Exportify" opens the browser, the saved file is taken; the guide's pictures.
- [ ] **QR scan in the page** (Add a device, rooms): the camera prompt, the back camera, a real code.
- [ ] **Its own music folders**: Android's picker, an SD card, a refusal said; the downloads folder scanned, and a word
  when nothing was found; "Local files" on Android 17 with the Nearby devices permission.
- [ ] **Its update**: the toast, the download on mobile data and Wi-Fi, the permission page, the installer.
- [ ] **The interface**, light and dark: long press and ⋯ open a sheet, Back closes it first; safe areas and the
  keyboard over a sheet; Settings' folds; five tabs at 375 px, an entry hidden in the sidebar; a song list's rows on a
  short screen, on its side and at 200 % text; the mini player, the sleep timer's moon.
- [ ] **Video**: a real video plays, a still upload shows its cover, the top bar's tap flips it; no video over the
  lists; a Wi-Fi without internet says so and the song starts once it is back.
- [ ] **Resting**: screen off, extras rest; an update waits for the song's end; nothing plays by itself at launch;
  Volume normalisation as on a PC.

### Two devices

- [ ] **Sync**: a new Lite joining takes the others' settings without overwriting them; a stopped sync resumed keeps
  this PC's; a change reaches the other device within seconds, both ways, without opening Sync Mode; a phone leaving the
  app sends its last change; two PCs through a real OneDrive folder.
- [ ] **Titles turned right after a merge** (`f0ef47ba`), one from an older PC included.
- [ ] **Songs removed with Spotify** on one PC leave the other; hidden entries and settings travel as said.
- [ ] **A Legato link** opened on another PC: its videos come in named, no search; a password asked.
- [ ] **Send files** between a PC and a phone, both ways; the landing folder.
- [ ] **Listening rooms** on one Wi-Fi: seen within 3 s, code and QR, a wrong code said, 1.5 s of drift at most, a
  host's own file found on YouTube on the other side, Catch up, reactions, the end heard; Windows' firewall refused; a
  phone's screen off. Then over the internet.
- [ ] **Phone remote**, its firewall question, and **Pick up on another PC**: the toast once, then Resume.

### Personal servers, speakers and keys

- [ ] **Navidrome** ([development.md](../development.md) › Your music server): sign-in and its errors, the first sync's
  length, seek, gapless, a like as a star, a play counted past half, playlist edits and renames, Wi-Fi cut mid-song, an
  opus file, Sign out.
- [ ] **Jellyfin**: the same; the device named in its Dashboard; a play counted once, not twice; Volume normalisation.
- [ ] **Plex**: sign-in through the browser, several servers, the relay away from home and back; a like as 5 stars.
- [ ] **Keep offline**: a playlist kept, the network cut, the copy plays; what a server removes leaves.
- [ ] **Cast** on a real speaker or TV, a server's song too, and Windows' firewall prompt. **Stream Deck** with the real
  software.

### Linux and Mac

- [ ] **Linux desktop**: the AppImage, .deb, .rpm and .flatpak installed and updated; `makepkg` on the AUR files; tray,
  MPRIS media keys, keyring and the app without one, `legato://` links, a `.lmix` double-click, a profile switch from an
  AppImage; the content filter's compile time on a small machine.
- [ ] **Mac**: the trial `.dmg` (macOS, above).

## Decisions that still hold

Choices with no other home; the rest are in the doc that owns the subject. "Alone" means a session chose, and the owner
can undo it.

- **The owner's answers of 2026-11-07 and 2026-11-11.** On a phone a YouTube song plays out of sight outside Now
  Playing. SponsorBlock, the flowing background, new releases and the classic mini player are off by default. Star
  ratings stay in the library, not in the files' tags. Imports search one song per 3 s. No checking of every YouTube
  video ahead, no Spotify previews. Android is an APK with its own updates, no Play Store. The web link is the default
  way to share.
- **Library.** YouTube Music's made-up mixes (`RD…`) are never synced, except its own fixed ones (`RDCLAK…`). No visible
  "Clean up songs": a song can't be told apart from one added by hand (alone, 2026-12-16). A folder that can't be read
  keeps its songs, an empty watched root too. A book leaves the music only by `.m4b`, two chapters, a marked folder or
  its genre, never by length.
- **Search.** Criteria words are English in every language; several `in:` must all hold; catalogs never see a criterion.
  The library pages' own filter takes none. Left out: `title:`, `tempo:`, `rating:`, `played:`, `added:`, year ranges.
  No lyrics fetched in the background to search them (the owner, 2026-12-05).
- **Recap and stats.** A streak and every count need a listen (the owner, 2026-12-05). The recap's check is never called
  "proven", "certified" or "verified", and there is no code to compare. Its hours follow the app's language (alone,
  2026-12-16).
- **Shuffle.** The songs it draws go first, as one block (alone, 2026-12-16). An album counts as a playlist, and Songs
  keeps its songs.
- **Menus and player.** The menus of a full screen (Karaoke, cover, picture-in-picture) can't be customised: hiding
  "Leave" would be a trap. Output presets are keyed by the output's name, on this PC only; a default changed in Windows
  is not followed.
- **Sharing.** A profile in a link is always said not verified. Someone's Discord sign-in never travels in a QR code.
- **Files.** Plugin manifests stay JSON (TOML asked, weighed, refused). `.ltheme` keeps zlib: zstd saved 0 to 3 %.
- **Lyrics.** No word fill in the panel, no blur (alone, 2026-11-18). A translation is asked for by hand, each time.
- **Website.** The FAQ's "Docs › Plugins" stays English in every language, like the docs.
- **Known limits, accepted.** Songs removed by a sync or a rescan keep their resume point, so a reused id can show it.
  History's name for a playlist deleted before schema 28 may be a newer one's. The merged songs' journal costs under 1
  ms a song. A live sync sends a change twice, the push then the round. A phone 568 × 320 shows two rows of a list.

## What the services allow (was "Platforms")

Read on 2026-10-31 (specs in [ideas/catch-up.md](ideas/catch-up.md)); check again before building on it.

- **Spotify's API** reads a user's own playlists, but a Development Mode app needs a Premium owner: never free
  ([migration guide](https://developer.spotify.com/documentation/web-api/tutorials/february-2026-migration-guide)).
- **Spotify's web session**: its token needs the TOTP hidden in the web player's code, and rebuilding it defeats a
  technical protection: never. Reading what the signed-in page shows needs neither, but the [User
  Guidelines](https://www.spotify.com/us/legal/user-guidelines/) ban scraping and a breach can close the account. The
  owner took that risk (2026-10-31); the app says it first.
- **SoundCloud**'s [API terms](https://developers.soundcloud.com/docs/api/terms-of-use) bar scraping, ask for a
  registered app, and bar mixing its content with other services'. So song links as metadata only; playback and search
  are the owner's call.

## Fixed limits

- Never download or extract YouTube's or Spotify's audio. A YouTube video may play out of sight: Now Playing's Cover
  mode (2026-10-16), and everywhere but Now Playing or the mini player, off by default (phone 2026-11-06, PC
  2026-11-18). The owner's choice, against YouTube's terms (`miniRule.ts`).
- No circumventing Premium or DRM. Quotas respected, no server of ours.
