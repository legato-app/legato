# Writing a theme with code

A theme is a JSON file (`.theme`): its 13 colors, and optionally its CSS, its `layout` (where the app's parts go,
[design.md › Theme layout](design.md#theme-layout)) and a `script` block, the theme's own code. The code changes how
the app looks while the theme is on: CSS, CSS variables, class names on the shell's parts, the layout, and parts of its
own beside the page, following what plays. It runs on a PC only (not on Android, not in Lite), in a sandbox nothing
leaves: no network, no files, no library, no secrets.

Example: [`examples/themes/now-glow`](../examples/themes/now-glow) (a column with the cover, the song, its progress and
the line being sung, and a glow on the player bar). `code.js` is its code as you write it; `now-glow.theme` the file
to import, the same code in its `script` block: drop the file on the app, or paste its text in Settings › Appearance.

## The script block

```json
"script": {
  "api": 1,
  "permissions": ["player:read", "lyrics:read"],
  "code": "theme.style('…')"
}
```

- `api`: the theme API you wrote for. This app offers **1**. A theme asking for more keeps its colors, CSS and layout;
  its card says its code needs a newer Legato.
- `permissions`: what it hears or does beyond its own looks, 8 at most. A theme may ask only these:

| Permission | Lets the code |
|---|---|
| `player:read` | hear `state` and `position`, call `theme.player.state()` |
| `player:queue` | hear `queue`, call `theme.player.queue()` |
| `player:control` | `theme.action('play' / 'pause' / 'toggle' / 'next' / 'previous')` |
| `lyrics:read` | hear `lyrics` |
| `visualizer` | hear `visualizer` frames |

  Any other permission (the network above all) and the whole theme is refused at import.
- `code`: 64 KB at most (the block 72 KB). One file: bundle if you write several.

## What the user sees

Code never runs before the user allows it on this PC. The theme's card in Settings › Appearance says its code is
waiting; **Review…** says what it asks, and **Allow its code** runs it. **Take back** stops it. A changed code or permission
asks again; a theme arriving by Sync is asked on each PC. "Let themes run code" (Settings › Appearance) turns all of it
off. Holding Shift as Legato starts, or a last run that didn't close, starts no theme code until the next start.

The code stops when the theme changes, when the user arranges the app (its layout, classes and CSS pause until Done),
when it throws as it starts, or when its runs go over a second three times. Everything it changed goes with it.

Legato's name, logo and legal notices (`data-brand`) always show. Two frames after each change, the app looks at what
lies over them: if the code covered them, all its changes are taken off, its next ones refused until it starts again,
and the user is told. The mark a page shows while it loads is not watched: the page itself lands over it.

## The API

The code runs in QuickJS (64 MB, 1 s per run: an event, an answer, a timer), with `theme` in place of a plugin's `app`.
Calls answer with a promise; a call that the theme may not make throws.

```js
theme.id, theme.api, theme.appVersion

// looks: each call replaces the last of its kind
theme.style(css)                 // CSS, 100 KB, cleaned like a theme's own; url() only data: and the app's own pictures
theme.vars({ '--glow': '0.4' })  // CSS variables, 200 at most, 30 times a second; null removes one
                                 // ('--track': the empty part of every bar, worked out from the 13 colors)
theme.classes(surface, names)    // class names on 'topbar', 'sidebar', 'sidePanel' or 'playerBar'; [] removes them
theme.layout(layout)             // a layout as in the theme file, checked; null: the theme's own again
theme.slot(id, parts)            // parts of its own (below); id a-z 0-9 -, 8 at most; [] empties it

// moves: once a second at most, never while the user arranges the app
theme.navigate(page)  // 'home', 'search', 'add', 'mixes', 'radio', 'podcasts', 'tv', 'books', 'stats', 'history',
                      // 'songs', 'albums', 'artists' (never Settings or Add-ons)
theme.action(id)      // 'search' (the search field), 'sidebar' (widen / narrow the library), 'nowPlaying' (open /
                      // close), and with player:control 'play', 'pause', 'toggle', 'next', 'previous'

// what plays
await theme.player.state()   // player:read: { track: { title, artist, album, art } | null, playing, durationMs }
await theme.player.queue()   // player:queue: { index, tracks: [{ title, artist, durationMs }] }

// storage of its own, 256 KB, JSON values
await theme.storage.set('key', value); await theme.storage.get('key')
await theme.storage.remove('key'); await theme.storage.keys()
```

A song is its title, artist and album, never an id, a file or a cover's address. `art: true` means the app's CSS
variable `--now-art` holds its cover (`url(…)`), which the theme's CSS can use (`background: var(--now-art)`).

### Events

```js
theme.on('state', ({ track, playing, durationMs }) => {})  // player:read: what plays changed
theme.on('position', ({ positionMs, durationMs }) => {})   // player:read: 4 times a second while it plays
theme.on('queue', ({ index, tracks }) => {})               // player:queue
theme.on('lyrics', ({ line, next, index }) => {})          // lyrics:read: the line being sung (null: none)
theme.on('visualizer', (frame) => {})                      // visualizer: a plugin's frames (plugins.md), window shown
theme.on('page', ({ name }) => {})                         // the page on screen
theme.on('window', ({ width, height, focused, visible }) => {})
theme.on('scheme', ({ dark }) => {})                       // light or dark
```

Most come once as the code starts, then as they change. During a blind test, what plays is hidden: no `state`,
`position` or `lyrics` until it ends.

### Its own parts

`theme.slot(id, parts)` fills a column named `theme:<id>`. It shows once a layout places it, the theme's or the
code's: `{ "v": 1, "regions": { "right": ["theme:now"] } }`. Two such columns at most; an older Legato passes over
them. Parts (100 at most, rows 4 deep):

```js
{ type: 'heading', text }
{ type: 'text', text, muted? }
{ type: 'divider' }
{ type: 'row', children: [ …parts… ] }
{ type: 'art', size? }              // the cover of what plays, 32..320 px (96)
{ type: 'progress' }                // where the song is
{ type: 'lyrics' }                  // the line being sung
{ type: 'shapes', height?, ops }    // a drawing, 16..400 px high (120): the visualizer's shapes (plugins.md)
```

No buttons, fields or links: the code hears no clicks.
