# Design direction

Source of direction for UI work. Proposal 3 of 2026-10-29, adopted for
version 1.0: System (Modern / Modern Dark) carries it. Earlier proposals are in the Figma version history ("Nocturne
v0.1", "Proposal 2 (poster)"). Where the app differs from the mockups: the search stays in the top bar (the window
needs a drag area and its buttons there), with Add-ons and Settings.

Reading this as: desktop music player and library for people whose music lives in several services. Familiar to anyone
who has used a music app, dense and calm.

Dial (app): ENERGY 2 / RHYTHM 2 / MOTION 2 (more motion, user's request 2026-10-29). Dial (website, user's choice
2026-10-31): ENERGY 2 / RHYTHM 2 / MOTION 3, for the scroll story only ([Website](#website)).

## What listeners ask for (research, 2026-10-29)

From Spotify's community forum, YouTube Music reviews and press coverage of their redesigns:

- Desktop redesigns that copy mobile waste space: users went from 50-70 songs on screen to about 20. They want a
  compact view everywhere, artist in its own column, a density setting, chosen columns.
- The library sidebar should resize and be able to fill the window.
- Queued songs should play next, not land at the end of the queue.
- Spotify has been asked for a light mode for over ten years; users want light, dark, or follow the OS.
- Removing a visible like button caused a backlash: saving a song must stay one click.
- Hidden features (actions behind "...", removed buttons) and poor readability are recurring complaints.
- Praised: clarity and consistency, drag and drop to build playlists, lyrics that open in one click.

Each rule below answers one of these.

## Layout

- Layered panels on a window background (8 px gaps, 8 px corners): sidebar, main pane, Up next, player bar.
- Sidebar: Home, Explore, Mixes, Radio, Stats, History, Add music; then the library with kind chips (Playlists, Albums, Artists) and items with cover,
  kind and count. Resizable, with a button to open the library full width.
- Song lists default to Compact: 40 px rows with a small cover, Title, Artist, Album, Source, heart, Time as columns.
  Comfortable (56 px, bigger covers) is one click away. Columns are chosen from the list header. The mockups' compact
  rows have no cover; the app shows one by default (user's pick 2026-10-29), Settings › Appearance › Covers in lists.
- Up next keeps three blocks: Now playing, Next added by you (always first), Then from the playlist or album.
- Album, playlist, artist, mix and smart playlist pages open with a band in a tint of the cover (light) or a deep tone of it (dark).
- Now Playing: the same cover tone, flat, with the title in Display XL.
- Like, play next and add to playlist sit on the row (hover) and in the player, never only in a menu.
- Home (accepted 2026-12-24): one large thing, then quiet ones. *Pick up where you left off* takes the top: the playlist
  (or long song) last left half-way, its song, what is left of it, Play and a thin ink bar; four lists opened lately
  under it, beside it when wide. Chosen as Home opens, never what the player already holds; nothing left half-way: Songs
  and five lists. Sections 32 px apart, their ⋮ unseen until the pointer or the keyboard is there (always shown on
  touch). *Your week* is in Stats, whatever the period; its Home section is off by default (v13).

## Simplicity on the PC

The owner's ask (2026-11-05, plan-v2 › Against Liner › U2): fewer controls in sight on each surface, calm, generous
room; nothing removed, every feature one menu away (no fake buttons). The phone's own rules are below.

- **One More (⋯) per surface** holds the rare actions, the same menu as a right-click there. Player bar: Lyrics,
  Up next, the volume, More, Now Playing; picture in picture, the sleep timer, Karaoke, Cover display, share, the Live
  Editor are in More (`playerMenu({ controls: false })`). The sleep timer's moon shows in the bar only while a timer
  runs, or always with Settings › Appearance › Sleep timer button.
- **Now Playing:** one block where nothing moves (the owner's pick, 2026-12-24), in the window's middle (their word,
  2026-12-25). The cover on one side, as tall as the room or half the window, a video wider still where the words
  leave it room; the Show switch over the picture's middle, one block with it. On the other the song's name with the
  like and add-to-playlist beside it, one line for the artists, the album and the source, then the tabs Up next,
  Lyrics and Sound. A tab opens its panel right under it and pressed again closes it: the cover, the name, the seek
  bar and the controls stay to the pixel, so nothing in their sizes may depend on the panel (`NowPlaying.tsx`). At
  rest the line being sung and the next song stand at the foot. Across the bottom the transport, More and the volume;
  Less like this, Karaoke (K) and Cover display (C) are in More. The Show switch (Auto, Video, Cover, in words) shows
  only when there's a video to pick and room for it over the video's 200 px; it's in More too. Chips, lines and the
  empty part of the bars are a share of the text's own ink there, never the theme's greys (`ON_BACKDROP`, `ON_TINT` in
  `immersive.ts`), a line never fainter than the theme's own (`seenLines`). In a low window (or with a big text) the
  peeks, Up next's count, then Variety step aside. Over the immersive backdrop every text takes the full ink, and the
  veil grows past the user's dimming until it reads at 4.5:1 (`useReadableDim`).
- **Page headers:** every list (album, playlist, artist, mix, smart playlist, Songs) has the same band, one component
  (`shared/ui/PageHeader.tsx`): the art at 184 px (136 in a window 700 px tall or less), then the kind, the whole name
  (Display L, smaller by just enough to hold in two lines, never cut), one line of facts, and on the band's foot the
  round play, the other actions as icons, then sort and display at the far end (the sort's name only where the band has
  896 px). The band takes the cover's tint, the panel's grey without one; a playlist's covers are a watermark in it
  (12 %, fading towards the words), so its text keeps the same ink as any band. A page without a band (Albums, Artists,
  Stats…) has a 40 px title. The playability pill ends the line of facts: its LED and an i, the words in its tooltip and
  in the box it opens.
- **Top bar:** Back and Forward are drawn only when they can go somewhere (their place kept, the search doesn't move);
  the search's shortcut keys show under the pointer only (Settings › Shortcuts lists them).
- **Add music:** one large field takes a link, a list, a friend's code or words to search, typed, pasted or dropped, and
  says under it what it understood; nothing is asked of anyone before its button, the only black one on the page. The
  sources are quiet rows under it (an icon, a name, a line, an outlined button), without a box so the field stands out.
- **Sidebar:** the library's Expand and Sort buttons show under the pointer or on keyboard focus (always when open
  wide, on a touch screen and on the phone); New playlist (+) stays.

## Search

The Search page (`features/search/`): the answer first, one list a kind, and nothing shown ever moves.

- **Top result:** a band over the songs, a card at their left once the results have 896 px (container `results`: the side
  panel changes it, not the window). After a search its play button has the focus, so Enter again plays; not on the phone,
  not on Back, and neither a key still held nor one pressed as a slow answer comes plays it. Space still pauses there.
- **One list a kind**, the library's and the catalogs' together, each song once: the top result, Songs, In the lyrics
  (before Songs when the words are a line of a song), Artists, Albums, Playlists, Videos, then what is hidden (not music,
  explicit). Where a song is stands in small icons. A row of cards shows as many as fit, none cut. The order: `rank.ts`.
- **Nothing moves.** The library shows at once and grey places keep the rest. The order is decided once, when all is in
  or 400 ms after the songs; what YouTube Music sends later goes to the page's end, a second title rather than a jump.
- **Chips are kinds**, on one line, without counts. Where to look (everywhere, the library, one service) and hiding covers
  and karaoke are in one menu at the line's end, which also says a service gave no answer.
- **While typing,** the first line is what Enter does and it stays there; then the library's best matches; suggestions
  come last, as they come late.
- **Keyboard:** the arrows go to the nearest result on screen, and up from the first to the field.
- **Nothing found, no connection, a refusal:** one sentence and one button. Before a search: the recent searches and the
  artists played lately.

## Settings

A space of its own on the PC (the owner, 2026-12-24; `features/settings/SettingsNav.tsx`, `SettingsView.tsx`): the
sections stand in the sidebar's place and at its width, in three families, under a way back and the settings search; the
right panel steps aside, as in a narrow window. Whatever a theme does with the sidebar (layout,
CSS, class names), the sections show: a surface of their own, `settings`.

- A row says its name and its control. What it does, and its preview, show once beside the page, for the row under the
  pointer or the keyboard. No room beside (`@3xl/page`), or a phone: under each name. A screen reader reads it in the row.
  A row with no control keeps its words, and a warning stands where it is seen without pointing (the group's hint).
- Accounts, Sync Mode, Privacy, Shortcuts and About keep their own page: what they say is their content.
- Back and Escape leave Settings for the page one came from, however many sections were seen. A section opens at its top.
- While the app is arranged, its usual columns come back and the sections are chips over the page, as on the phone.

## Phone

The layout under 640 px (`phone:` in `styles.css`, `usePhone()` in `shared/phone.ts`): the Android app, a narrow
window never reaches it. Rewritten on 2026-11-06 (plan-v2 › Against Liner › U1: the owner found it too busy, badly
arranged for a thumb). Liner's calm is the spirit, never its look. The rules:

- **Less in sight, nothing lost.** Every feature stays reachable; what a screen doesn't need often moves into a sheet,
  a menu or a More (⋯), never away. Desktop-only rows stay hidden on the phone app (`settings/desktopOnly.ts`).
- **One main action per screen**, in the accent where it plays (the round play), the rest plain icons.
- **Thumb's reach.** The bottom tabs (Home, Search, Library, Mixes), the mini player above them, Now Playing's
  controls at the foot of the screen. Every tap target is 44 px at least: `RoundButton` adds an invisible 8 px ring on
  the phone (its drawn size stays), the top bar's buttons are 40 to 44 px, menu rows 48 px. That ring reaches past a
  row's edge, so a box that scrolls down never scrolls sideways there (`styles.css`: `overflow-y-auto` clips x on the
  phone; a box that scrolls both ways says `overflow-x-auto`), and a row wider than its scroller is a bug.
- **Menus are sheets.** Every menu (long press, ⋯, a dropdown) opens as a sheet from the bottom edge (`ContextMenu`'s
  `Sheet`): rows of 48 px, a submenu takes the sheet's place with a Back row on top, a tap outside closes it.
- **Gutters of 16 px** (24 on the desktop); a band (every list) reaches the screen's edges.
- **Headers don't eat the screen.** Page titles 28 px, two lines at most; a band's cover 112 px, the name (26 px or
  less, whole) and one line of detail beside it. The tools row under them (play, shuffle, Auto-DJ, then sort and display
  as icons) is one row; chips are one row scrolled sideways, edge to edge.
- **Top bar:** the logo or Back, never both (Home is a tab); the search field; Settings. Hidden under Now Playing.
- **Search tab** opens the Search page with the field focused; the list under the field takes the screen's width; the
  place menu is an icon at the chips' end; a row of cards is swiped.
- **Mini player:** cover, title and artist as one tap target opening Now Playing, then the heart, play and next.
- **Now Playing** is a phone player: its own bar (close, where it plays from, More), the cover as big as the width
  allows, title and artist on the left with the heart beside them, the seek bar, the transport (shuffle, previous,
  play, next, repeat), then Lyrics, Up next and Sound spread under the thumb. An open panel takes the cover's place;
  the title, the heart and the controls stay where they are.
  More holds the rest: Show (Auto, Video, Cover), Less like this, Karaoke, Cover display, share, the Live Editor,
  sleep timer, playlists, rating, bookmarks, go to album or artist.
- **Library tab:** Explore, Stats, History and Add music two by two (Home, Mixes and Radio are tabs), then the library list.
- **Settings:** the sections as one row of chips under the settings search; in each section the common groups first,
  the rare ones folded under "Advanced" at the foot (`settings/phoneFold.ts`), a search result opening its fold.
- **List rows:** 56 px at least, two lines (title; artist or one detail), the menu's ⋯ at the end, a tap plays.
- **Dialogs are sheets** too (`shared/ui/Dialog.tsx`): the full width from the bottom edge, rounded on top, their
  buttons above the system bar.
- **Add music:** the PC's page, narrow: the field first, each source's buttons under its words, Enter a new line.
- **Mixes:** Reset history at the page's foot, under the explanation, not beside the title.
- **Full screens** (Karaoke, Cover display, visualizer) show no keyboard hints: a phone has no Esc or arrows.
- **The video's place:** a YouTube song's video shows in Now Playing only (Show: Auto, Video, Cover); elsewhere the
  song plays out of sight, as Cover mode does, and the mini player says what plays. No floating card over the lists
  (the owner's try, 2026-11-06; against YouTube's terms as Cover mode is, one line in `MiniPlayer.tsx`). A video that
  can't reach YouTube shows our words and Try again over it, never the browser's error page or its address
  (`player/ytDown.ts`); out of sight, nothing.
- **Back** (Android's button or gesture) closes what's on top, one press at a time: a menu or sheet, the newest dialog,
  a full screen (visualizer, Cover display, Karaoke), Now Playing, then the page before. At the root the app goes
  behind the others and the music goes on (`app/androidBack.ts`, `MainActivity.kt`). A new overlay joins
  `shared/ui/layers.ts`, as `Dialog` does, or Back walks past it.

## Theme layout

A theme may also say where the app's parts go: an optional `layout` key in its JSON (a `.theme` file keeps it). Data
only, never code: the app checks it (`ui/src/shared/theme/layout.ts`), drops what it doesn't know, and draws its own
parts in their new places. PC only. Settings › Appearance › Theme › "Let themes arrange the app" turns it off (on by
default, on every synced PC); right-click › "Default layout" does the same. Importing a theme that changes something
asks first: its layout, colors only, or cancel.

**Arranging by hand** writes this same key (`features/arrange`, loaded when first used). Right-click › "Arrange the
app…", Settings › Appearance or a shortcut with no default key. Handles sit over what the format can move: the surfaces,
the bars' parts, the shown page's blocks, the songs lists' columns, Now Playing's parts, the page header's art and
lines, the two columns' widths; an eye on what can hide, shown again from the floating bar. A big block's handle is a
pill in its corner and its outline lets the pointer through (the page still scrolls); a small part's covers it. Every
handle is a button (Alt and the arrows, Delete), every move said in a live region. The draft is drawn live and written
only at Done, into the user's own theme (a preset or System copied first), with Undo. What nothing may arrange has no
handle: Settings, Add-ons, dialogs, and under Now Playing all but it and the top bar.

```json
"layout": { "v": 1,
  "regions": { "top": ["topbar"], "left": ["sidePanel"], "right": ["sidebar"], "bottom": ["playerBar"] },
  "sizes": { "sidebar": 300, "sidePanel": 360 },
  "hidden": ["sidePanel"],
  "parts": { "playerBar": { "order": ["actions", "center", "song"], "hidden": ["sleep"] } },
  "pages": { "header": { "art": "end", "artSize": 160 }, "lists": { "columns": ["plays", "album"] },
             "artist": { "order": ["discography"], "hidden": ["about"] } } }
```

- `regions`: `top`, `left`, `right`, `bottom` around the page. `sidebar` and `sidePanel` go left or right, `playerBar`
  top or bottom, `topbar` stays on top, `brand` (the logo) anywhere. A surface not named keeps its place.
  `plugin:<id>` (two at most, left or right) puts that plugin's panel in a column, only while the plugin is installed,
  on and allowed the interface (`ui`); an older Legato rewriting the themes drops it.
- `sizes`, px: `sidebar` 220 to 420, `sidePanel` 260 to 420; a size given fixes the width.
- `hidden`: any surface but the logo (never both the sidebar and the top bar). A hidden top bar keeps the logo, the
  search, Settings and the window's buttons.
- `parts.<bar>.order` / `.hidden`, within each group; what hides stays reachable in the bar's More:
  - `playerBar`: `song center actions` · `transport progress` · `room sleep lyrics upNext volume more fullScreen`
    (hideable: transport, room, sleep, lyrics, upNext, volume, fullScreen).
  - `topbar`: `history search offline addons` (hideable: history, addons).
  - `sidebar`: `nav library` (hideable: nav).
- `pages.header`: `art` (`start`, `end`, `top`, `none`), `artSize` 120 to 320, `kicker` and `sub` (`false` leaves the
  line out; a legal notice stays), `actions` (`beside`, `below`). Settings and Add-ons keep their own.
- `pages.lists.columns`: the order of the songs lists' columns (Title and Artist first, the heart and Time last; which
  columns show stays the user's).
- `pages.<page>.order` / `.hidden`:
  - `album`: `tracks more` (hideable: more).
  - `artist`: `mostPlayed topSongs discography about links shelves fans` (hideable: discography, about, shelves, fans).
  - `songs`: `toolbar browser list`; `albums`, `artists`: `toolbar list`; `home`: `chips sections` (order only).
  - `nowPlayingColumns`: `cover words` (order only); `nowPlaying`: `from title artists album readout lyrics next`
    (hideable: from, album, readout, lyrics, next); `nowPlayingControls`: `room upNext lyrics sound more volume`
    (order only).
- A part not named follows its usual neighbor. Hidden blocks are hidden content, not lost actions: hiding an artist's
  discography or an album's "More by" removes the page's own way to releases outside the library.
- A theme's `look.homeSections` sets Home's order when the theme is picked (the user's to change after; it never turns
  New releases on or off). An older Legato rewriting the themes drops it.
- `v` above what the app knows: the layout is kept as it is and ignored, the theme's card says it needs a newer Legato.
  Such a layout, or one imported while the setting was off, applies later (an update, the setting turned on) without
  asking again.

## Logo

**Tilted** (the owner's choice, adopted 2026-12-05): two record sleeves making an L, one standing, one lying and
tilted. Drawn in Figma, file "Legato", page "Brand v6 · Tilted, in place"; never redrawn by hand.

- **Colours:** ink #0F0F0F on light or white on dark for the standing sleeve, sky #7CB8FF for the lying one, night
  #131313 for the tile. The sky blue is the mark's own colour here; everywhere else it stays playback's (below).
- **Versions:** bare (next to the name, from 24 px; in the app it is 22), the tile (wherever a system shows an app:
  taskbar, notification area, launcher, favicon), one colour (a light taskbar, a ground the sky would fade into: the
  recap's story and cards), reversed (one colour on dark; Android's themed icon).
- **Clear space:** the lying sleeve's thickness on every side. With its tile, the tile is the clear space.
- **Smallest size:** 16 px, tile or bare.
- **Which drawing:** the tile icon has one drawn for each of 16, 20, 24, 32, 48 and 64 px (`icon.ico` holds them), its
  master above. Bare: the small drawing (24 px grid, 1 px between the sleeves) from 16 to 32 px, the master from 48
  (the app's welcome screen shows the small one at 44). Never scale the master down where a size has its own drawing.
- **Next to the name:** mark 22 with name 15, 24 with 18, 28 with 24, 32 with 28; 8 to 10 px between.
- **Loading:** where a page or the lyrics panel has nothing to show yet, its code or its data on the way, after 0.2 s
  (`shared/ui/LoadingMark.tsx`, 72 px tall): the master's outlines draw themselves and a liquid fills them; still and
  full without animations. A shape already drawn (Home's shelves) and a wait under content keep their own.
- **Loading's pace** (`shared/loadTimes.ts`, this device): each kind of wait is timed; one usually under 0.6 s shows the
  mark only after 1 s, at the usual loop, else a loop (1 to 2.2 s, the wave with it) fills as the content usually arrives; no time yet: 2.2 s, a wave
  0.9 s (`LOOP_S`, `WAVE_S`). A mark on screen when the content comes fades over it in 0.12 s, never holding it back.
- **In the code:** `ui/src/shared/ui/logoMark.ts` (both bare drawings) and `Logo.tsx`; the site's `Logo.tsx`;
  `src-tauri/icons/`; Android's `res/` (`ic_launcher_*`, `ic_stat_legato`).

## Palette

Names match `PALETTE_KEYS` (`ui/src/shared/theme/theme.ts`).

| Key | Light | Dark |
|---|---|---|
| bg | #FFFFFF | #131313 |
| panel | #F7F7F5 | #171717 |
| raised | #EFEFEC | #232323 |
| recess | #E6E6E3 | #050505 |
| line | #DEDEDA | #2C2C2C |
| lineSoft | #ECECE9 | #1E1E1E |
| ink | #0F0F0F | #F1F1F1 |
| ink2 | #565656 | #B3B3B3 |
| ink3 | #606060 | #8C8C8C |
| ink4 | #A8A8A8 | #4A4A4A |
| accent | #7CB8FF | #7CB8FF |
| onAccent | #0F0F0F | #0F0F0F |
| ledOff | #D2D2CE | #3A3A3A |

- Light or dark follows Windows; both are designed for every screen.
- Sky blue is playback: the play button and the marker on what plays, black icon on top (9:1). No other control is
  sky blue. Never text on light (2:1 on white); on dark it can be text (9:1). Lighter and more lavender than Windows
  11's own dark-mode accent (#60CDFF), so it does not read as a stock Windows control. Selection stays grey, so
  "selected" and "playing" never look alike.
- Accent color › Cover (a choice): the song in the player gives the accent, its cover's hue made vivid and 3:1 on the
  background; the theme's own while none is loaded or the cover is grey. Still playback only; selection stays grey.
- Primary buttons are ink with bg text. Service colors (Spotify green, YouTube red, Apple pink) stay in their badges.
- No gradients or glass on surfaces. Glow, yes (the owner's call 2026-11-05, replacing "no glows"): see below.

## Glow

The owner's call (2026-11-05, plan-v2 › Against Liner › U2): our interface lacked the glow Liner has; take a little of
the spirit, never its look. A soft light around **what plays and what matters**, nowhere else:

- In the accent: the play buttons (every `RoundButton kind="primary"`, the accent `Button`; the cards' hover play
  buttons keep their dark lift instead: the classes sit in the components layer, a shadow utility wins), the playing row's mark
  (lists, album and artist pages, Up next), the progress bar's played part (a strip of light under the ink line; the
  phone's thin line too).
- Ink, dark themes only: what's on (a picked chip, a switch that's on), and the theme's lit LEDs (Theme Studio's LED
  glow). An ink halo on a light theme would be a dark smudge: none there.
- The sung line of the lyrics and Karaoke (ink in dark themes, the accent in light ones).
- Now Playing's cover: a light of the cover's own most present colour behind it (`useCoverHue`, the vivid hue the
  visualizer uses), none on a grey cover or a video.
- How much: Settings › Appearance › Player › Glow, **Off / Soft / Strong**, Soft by default. Dark themes get the full
  amount, light ones about half. Off means none at all (every value is `none`, `glow.test` in `theme.test.ts` says so;
  the docked mini player's cover wash goes too, and no cover is read for a light). Windows' high contrast drops them.
- Cheap to draw: static `box-shadow`s and one `drop-shadow` filter on the sung line, values from `glowVars` in
  `theme.ts` as CSS variables (`.glow`, `.glow-mark`, `.glow-bar`, `.glow-on`, `.glow-sung` in `styles.css`). Never
  animated, never a `backdrop-filter` on a large layer (a live blur over the window costs every repaint,
  `immersive.ts`). Text stays on flat colour: a glow never lowers a text's contrast.

## Type

Roboto for every word, the font of YouTube and YouTube Music, already bundled (`@fontsource-variable/roboto`). Geist
Mono only for what reads as data: codes, links, paths, keys, hex colours, some counters. Numbers use tabular figures.

| Style | Weight | Size / line |
|---|---|---|
| Display XL | Black | 88 / 92, -2% |
| Display L | Black | 56 / 64, -1.5% |
| Display M | Bold | 32 / 38, -1% |
| Title L | Bold | 22 / 28 |
| Title M | Medium | 16 / 22 |
| Title S | Medium | 14 / 20 |
| Body M | Regular | 14 / 20 |
| Body S | Regular | 13 / 18 |
| Label | Medium | 12 / 16 |

## Mockups

Figma file "Legato", through the FigmaBridge MCP: the file must be open in Figma
desktop with Plugins › Development › Figma Bridge running. `screenshot {nodeId, returnImage: true}` shows a screen.

| Screen | Light | Dark |
|---|---|---|
| Songs | 11:5450 | 11:7375 |
| Album | 11:5922 (main) | 11:7758 |
| Search | 11:6142 (main) | 11:8062 |
| Home | 11:6362 (main) | 11:8346 |
| Now Playing | 11:6933 | 11:8602 |
| Components | 11:5248 | 11:8661 |
| Website landing | 11:8927 | 11:10438 |
| Brand (name and icon) | 11:9323 | |

Variables: collections Theme (light), Dark (`dark/` keys; free plan = one mode per collection), Brand, Scale. The file's
light ink3 is still #6B6B6B; the app uses #606060 (AA on cover tints, `ambient.test.ts`).

## Playlist covers

Right-click › Cover: the first song's cover (the default), a grid of 4 songs, an image of the user's, or one of four
layouts of several songs: a diagonal split of two, a stack of three, six upright strips, or a colour aura (a gradient
of the first covers' colours, the playlist's name on it from 120 px: the one gradient surface, a cover being a picture).
Small sizes show the first cover where a layout can't be told apart (Split under 24 px, Stack and Strips under 32 px).
A layout is saved over the grid, in its own synced row (`cover_layouts`), so an older version shows the grid.

## Recap story

Stats › the banner's Play recap (`ui/src/features/stats/RecapStory.tsx`): a year or a month as full-window slides over
the app, ending on a slide that saves or copies one of them as a picture. Counted and drawn on the device; nothing is
sent.

- **Field:** one flat colour from the hue of the slide's cover (blue-grey without one), two pools of light, grain
  (`recapPalette.ts`; both texts stay at 4.5:1 or more wherever light and grain fall, tested).
- **Objects:** sleeves, records, coins, an LED display (a meter or an emblem), a wall of months, two rendered pictures
  (a gold note, headphones), standing on a shared lean (`story/scenes.ts`: one table for the screen and the cards).
- **Title:** a poster in Roboto Black, as large as its words and the window allow (`recapPoster.ts`).
- **Motion:** a slide moves on after 6 s, its copy and lights come in, its objects float. Animations off, or Windows'
  animation effects off: nothing moves on by itself and nothing floats.
- **Controls:** arrows, Space and Esc; with a mouse a click on the slide pauses, as Space; on a touch screen a tap
  goes on (back in the first third) and a held finger pauses. The story also waits while the window has lost focus. Share and Close are always in sight, Pause while it can move; right-click has them too; Android Back closes.
- **Sound:** the period's top song from 30 % in (a stored source only, nothing searched; silent during a cast or a
  room). Pause holds it; Mute turns it off for good (Settings › Sound in the recap); closing gives the user's queue
  back where it was.
- **The Home card:** all January (last year's recap) and the first seven days of a month (the month just ended),
  above Home's sections: Stats' banner with a Dismiss. Play or Dismiss (Stats' Play too) and it doesn't come back.
- **Cards:** the same field, title and objects on a canvas (`recapDraw.ts`), story (9:16) or square, light or dark.

Where it departs from the rest of this document, **waiting for the owner's word** (neither accepted nor refused). Each
is inside the story and its cards only:

1. Two pools of light on a surface (here: no gradients on surfaces).
2. A texture, the grain.
3. A cover's colour on a whole screen, more saturated than `tintPalette`, with the second text in that hue.
4. Type above Display XL: titles up to 280 px on a PC, 132 on a phone, 256 on a card.
5. Depth: sheens, edges and ground shadows on objects.
6. A loop: the 6 s float.
7. Rendered pictures in the app (from the website's 3D scene).
8. A cover's vivid colour on data marks: lit LEDs, record labels, emblem dots.
9. Text on a leaning plane: the wall of months.
10. More motion than the app's: slides that move on by themselves (the owner's choice, 2026-12-05), lighting
    sequences.
11. Controls not drawn on a touch screen: tap to go on or back, hold to pause (a line says so once).
12. The Stats header's recap button became a banner in the page, and a card on Home in January and a month's
    first week (not a Home section: it is dismissed, not moved or hidden).
13. A surface that plays sound by itself and takes the player over for as long as it is open.

## Shape, icons, motion

- Radius: 4 covers, 6 rows, tiles and text boxes, 8 panels and cards, 12 dialogs, menus and Settings' cards, pill for
  buttons, chips and search, round for the play button and artist photos.
- One drawing each, in `ui/src/shared/ui`: `Button`, `RoundButton`, `Toggle`, `FIELD`, `SearchField`, `EmptyState`, `LoadFailed`,
  `Section`. Extend it rather than draw a second one.
- Heights: 28 in a row, 32 in a toolbar, 36 a text box, 40 a button or a search field, 52 the page's play. The phone:
  44 a text box or a search field; buttons and switches keep their size in a 44 px touch area.
- Bars (the song, the volume, sliders, progress): the filled part is ink, never sky blue (about 2:1 on a light theme), the
  empty part `track`: the theme's line when it is seen enough, else a grey worked out from its background and ink
  (`trackOf` in `theme.ts`), 3:1 on every surface and 3:1 under the ink in every preset. Users' themes get it as they are.
- Seen on any ground (3:1): a field's (the search at the top too) and an outlined button's edge is `edge`
  (ink3 at 80 %), a switch that is off an ink3 outline. A focused field: ink edge and the keyboard's ring, so never
  `outline-none` on it. Never sky blue.
- Titles: 40 the page, 56 a band (smaller when long, whole), 22 a block (`Section`), 14 semibold ink a group of settings. The
  small grey line over a title (`kicker`) names a band's kind or Settings, nothing else.
- Flat. One shadow, for menus and dialogs over content; the glow above is light, not depth.
- Icons: Phosphor (already in the app). Regular at rest, Fill when active.
- Motion: hover and pressed 120 to 150 ms, panels 200 ms, opening Now Playing 240 ms. Icons answer: arrows lean the
  way they go on hover, the Settings gear turns, a heart or a toggle pops when clicked (`shared/motion.ts`), play /
  pause, the volume icon and the open page's icon grow in when they change. Sections, tiles and cards come in one after
  another (30 ms apart, `.stagger`), the right panel slides in, a new song's title rises in the player bar, a card's
  play button rises into place. Transform and opacity only, no loops. Settings › Animations off removes it; Windows'
  animation effects off leaves fades only.

## Website

The app's look, and one scroll story around the app itself (user's choice 2026-10-31). Five lines to judge a change by:

- Product: a Windows player for people whose music is scattered.
- Character: dense, calm, frank.
- World: a hi-fi in the evening (LED bars, VU meters, record bins).
- Moments: the 3D window that stays on screen, and the visualizer's chapter, where the page goes dark.
- Signature: a player bar for the page itself, the chapter as the song, the next one as Up next, the scrubber as the
  chapters. Sky blue only on its playing mark, as in the app.

Rules:

- The window is the real interface (`site/demo`), never a redrawn one. 6 to 8 chapters; the rest is a list.
- Text sits on calm page space, never over the window.
- Native scroll and `position: sticky`, no hijacking. Transform and opacity only. The stage follows the scroll through
  a spring with no overshoot, so a wheel's notches move it in one glide; the window is its own layer only while it moves
  (sharp again at rest, where its zoom can pass 1).
- One exception to "Flat": a neutral shadow under the window, which follows its tilt. No glow, glass or gradient.
- Wide screens with animations on get the stage. Under 1000 px, a phone instead of the window (the owner's ask
  2026-11-06): its screen 375×812, so the interface takes its phone layout (a chapter that shows a PC-only place plays
  its phone twin: Now Playing on Up next for the queue), less tilt, always under the chapter's text, the site's header
  out of the way while a chapter holds. Its demo starts on the visitor's first scroll, never with Save-Data, and steps
  back to the pictures under 20 frames a second. Taken, it fades into the interface at the stage's own size (a real
  phone's taps), Back to the page under it; Android's way out is the APK, an iPhone's the Windows app and a word.
- Reduced motion gets the chapters one after another, each with a picture (the phone's under 1000 px).
- In the demo, artists, songs and covers are invented; it makes no sound and reaches no network.

Made more beautiful, 2026-12-16 (plan-v2 "The website made beautiful", decided alone while the owner slept; the hero, its
films and the Blender scene stay with their own work, `docs/landing.md`). Judged on screenshots at 1440 px dark and
390 px light: the hero and the chapters hold; what reads as "too basic" is lower down. In slices, one pull request each:

1. Developer docs: the theme code guide (`docs/themes.md`) on the Themes page, and a new page, Links and file formats
   (`docs/formats.md`: `legato://` links, the shared playlist's bytes, `.lmix`, `.theme` / `.ltheme`).
2. Get started: the downloads as one card per system (Windows with Lite, Linux by format, Android's APK, until now only
   in the footer) instead of lines of links under the button. No new sentence: the cards reuse the copy's texts.
3. What's next: only what hasn't shipped, checked against the plan and the releases.

Made shorter, 2026-12-25 (the hero untouched, no information lost): a chapter scrolls 100 svh (`STAGE` in `Story.tsx`), each
source is said once, on one card (how it comes in, how it plays), the community's card stands beside the questions. A
wrong address gets `site/app/global-not-found.tsx`, the sitemap is made from the pages (`site/app/sitemap.ts`).
