// Release notes from commit subjects. Shared by scripts/release.mjs (every beta: the commits since the previous release)
// and scripts/promote.mjs (a Stable: everything since the previous Stable), so both say it the same way. Every line goes
// in, grouped (the owner's rule, 2026-11-05: no "And 39 more"). Each line ends with its author's GitHub login, asked of
// GitHub (no name is written here), then the full changelog's link and the contributors.
import { execFileSync } from 'node:child_process'

const REPOSITORY = process.env.GITHUB_REPOSITORY || 'legato-app/legato'
/** Sections in the order shown. The app reads these headers and says them in the user's language (`features/update/notes.ts`). */
const KINDS = [
  ['feat', 'Added'],
  ['fix', 'Fixed'],
  ['perf', 'Performance improved'],
]
/** Scopes whose changes nobody meets in the app: the website (2026-11-01: a beta's card listed the scroll story's six),
 *  the repository's own tools, Linux until a release carries it, and profiles until their screen lands (slice 5). */
const HIDDEN_SCOPES = new Set(['site', 'landing', 'ci', 'test', 'e2e', 'release', 'promote', 'scripts', 'bench', 'dev', 'build', 'deps', 'types', 'linux', 'profiles', 'files', 'filesync'])
/** Words only a developer reads: a subject carrying one stays out. */
const DEVELOPER_WORDS = /__\w+__|\.(?:ts|tsx|rs|mjs|yml|toml)\b|\bpnpm\b|\bcargo\b|\bclippy\b|\bCI\b|\bcompile error\b|\bthe tests\b/
/** Subjects already in the history that tell the code's inner workings in plain words. */
const INTERNAL_SUBJECTS = new Set([
  'the Lite edition in the shell, its own identifier and update feed',
  "Legato Lite's interface leaves out what it cuts, from one table",
  'Legato Lite builds without its cut commands, plugins, internet rooms and Music Detector',
  "Lite's interface never calls the visualizer stream or draws the Discord account",
  'the event names stay in the api call, not a hand-written type',
  // Rearrange's first slice: helpers only, nothing to see in the app until its screen lands.
  "the moves of a rearranged layout, within the theme rules, written back as a theme's layout",
  // Profiles' core halves, nothing to see until their screen (slice 5).
  'the model of profiles on one computer',
  'which profile a launch opens, read from its arguments',
  'what the profiles of one computer share',
  "a sync snapshot says its profile, another's is refused",
  'a profile renamed, its code set or taken off',
  // Diagnostics and the phone's inner signals.
  'log stalls, a phone leaving the screen and three stack frames',
  'the page knows when the screen is off (legatoScreen(on), one state, several listeners); Sync Mode keeps its wake',
  // A theme's script block, kept and carried before any screen shows it.
  "keep a theme's script block as it came, never run",
  'save a restored theme script at once',
  "keep a theme's script through a sync with an older app",
  // A theme's code runs in Rust, but nothing starts one yet.
  "run a theme's code as a plugin of its own kind",
  // Cover layouts' plumbing: the layouts themselves have their own lines.
  "read and set a playlist's cover layout",
  "a playlist's cover layout, kept in its own synced row",
  // A fix to a fix no release carried yet.
  'the tagged-name pass leaves a song turned back since the last one',
  // A test fix with no change a listener meets.
  'list the profile row, not its group, as desktop only',
  // Stable 2026-12: the slices of features that have their own line (recap story, offline, cast, Spotify's key, .ltheme).
  'in Lite too',
  "the core of keeping a server's songs on the device",
  "the recap story's shell, in dev builds only",
  "the recap story's palette, grain and small renders",
  "the recap story's slides as data",
  "the recap story's flat pictures: display, rows, figures, months, emblems",
  "the recap story's objects and their eleven scenes",
  "the recap story's cards, their words and layout in two shapes",
  "the recap's share cards draw the story's objects",
  'a share code sealed with a password, version 5',
  "read a renderer's position, read and set its volume",
  'keep one cast session, with its status and volume',
  'serve a song of your music server by fetching it as the speaker asks',
  "remove the keyed connector, its commands and the phone's sign-in link",
  "retire the old app key from the keychain, and sign out of Spotify's page alone",
  'carry where a play came from, beside the plays and never over a known one',
  "keep where each play's queue was started",
  'carry an opaque PNG as a smaller JPEG in a .ltheme file',
  'send an opaque picture as lossy WebP when it is smaller than JPEG',
  'a see-through PNG travels as a lossless WebP in a small theme file',
  "a .ltheme's long JPEG is scaled down too",
  "a small theme file's picture is scaled down past 2560 px",
  'keep a color-profiled PNG as it is and bound what re-encoding unfolds',
  // Stable 2026-12: fixes to what no Stable carried yet (the recap story, the loading mark, the history check, kept
  // songs, sealed share links, merged songs, Spotify without a key).
  'one look for a recap\'s record and months, an emblem never flipped, one glow a colour',
  'rows a recap slide gives up stay readable to a screen reader',
  'a recap slide gives way before it shrinks past reading, and its objects keep their true shapes and sharp covers',
  'a recap slide taller than a small window shrinks into it instead of scrolling',
  "the recap's end slide keeps its arrows, draws what it shows and says what failed",
  'the recap waits while hidden, is read out, and turns its arrow keys right to left',
  "keep the recap story's slide counter left to right",
  "keep the recap story's arrow keys in order in Arabic and Hebrew",
  "hold the recap story's mark and name through a theme's CSS",
  'the radio arrows stay in the recap, and living-room mode keeps its own',
  'a skipped artist is no discovery, three coins, no month said in a month',
  'show the loading mark after a second when a usually quick wait drags, and let the liquid follow the outlines',
  "the loading mark's liquid waits for the outlines, and a theme's filter and mask stay held",
  'no loading mark when only the library is shown',
  "keep the mark's colour through a theme's CSS",
  'say what the check really looks for: one play many times longer than its song',
  "the recap's check line never says verified (French, Portuguese, Arabic)",
  "word the kept list's Remove buttons as one text, test the server's lyrics and errors",
  'remember kept playlists by their key, not their library id',
  'list the folder once, count unknown sizes, free the worker after a panic',
  'no size said before the sealed link, and the rule for a higher cost',
  "bounds on a sealed link's cost, a typed wrong password, the size shown",
  "a merge journal that can't be written, and a stale book speed",
  'a merge pair whose old id is a song again is dropped',
  "reading a file's row as its song costs next to nothing and needs a file here",
  "read the playlists' keys once when merging where plays came from",
  "compare versions as sets, leave a renamed row alone, keep a moved file's song, write no guessed ISRC",
  'a scanned file links to a song only when it is nothing else yet',
  'put the sync direction back only when it stops imports',
  // Stable 2026-12: inner workings with nothing a listener can tell.
  'the file picker and the updater call Java through with_class too',
  "clear a failed call's Java exception before its thread detaches",
  'count a job interrupted for running too long as an overrun',
  "bound the song's text before searching other uploads",
  "take dropped files from the app's own page only",
  'send no pause to the embed where it is the only player',
  'keep the words centred where safe centring is unknown',
  'listen for output changes again after a listen that failed',
  'cut lines end at their own end right to left, and read a style over several lines',
  "leave a song's remembered lyrics unwritten when they haven't changed",
  "read one song from a Deezer, Apple Music or other service's link",
  "picked files, TCP flows and the interface list for sending files",
  "keep the file sending code out of the first screen",
  "a seek in a local file reaches the engine in whole ms",
  "a phone's page frozen off screen is no stall",
  "shapes drawn from their own module, launch budget 342 kB",
  "the unclosed-run flag only where theme code is built",
  "hear Google's refusals on WebKit, whose timings carry no status (#57)",
  "seal a password link one derivation at a time, and keep the keyboard from learning the password (#47)",
  "smaller .ltheme pictures, see-through and short JPEG (#54)",
])
/** Subjects already in the history worth telling, in a developer's words: said in the reader's. */
const REWORDED = new Map([
  ['no "No results" while a pasted link\'s song is being added','a pasted link no longer shows “No results” while its song is added'],
  ['Variety in Settings, a Shuffle line in the bench, the measured numbers', 'a Variety setting for what plays next'],
  ['one pure score for what plays next: profiles, z-scores, an explore dose and a diversity re-rank', 'better picks for what plays next, with some discovery and more variety'],
  ['album and artist pages load on their first visit, the launch JS back under its budget', 'album and artist pages load on their first visit, for a quicker launch'],
  ['a plugin can show what plays on Discord, checked in Rust', 'a plugin can show what plays on Discord'],
  ['a Discord link pasted or dropped is checked and fetched in Rust, its kind read from its bytes', 'a Discord link can be pasted or dropped in'],
  ['names that contain a comma (Tyler, The Creator) stay one artist, in the front end and in Rust', 'names that contain a comma (Tyler, The Creator) stay one artist'],
  // Stable 2026-12.
  ["the watch page's calls reach Rust in the order asked, so a song change cannot close the page it opens", 'a song change no longer closes the video it just opened'],
  ["checks for what a real history can't hold", "the recap checks for plays a real history can't hold"],
  ['the Tilted launcher and notification icons on Android', 'a new launcher and notification icon on Android'],
  ['the Tilted app icon on Windows, its own drawing at each small size', 'a new app icon on Windows, drawn for each small size'],
  ['the Tilted mark in the app', 'the new logo in the app'],
  ['the hint alone is no list: one Escape leaves the field, no empty listbox', 'one Escape leaves the search field when only its hint shows'],
  ['see an end said late, and stop the first speaker when another is picked', 'a cast song ends on time even when the speaker says so late, and picking another speaker stops the first'],
  ['drop the app-key path from the interface, and say so once', 'Spotify needs no app key any more: playlists come in through Exportify, and the app says so once'],
  ["the resume points and the books' speeds follow a song that was folded into another", "a song merged into another keeps its resume point and audiobook speed"],
  ['folding a song no longer overwrites a change made on the other PC', 'merging songs no longer overwrites a change made on your other PC'],
  ['a file folded into its song is not brought back as a song of its own by an older PC', 'a file merged into its song no longer comes back as a song of its own from an older PC'],
  ['a song folded into another keeps its editor versions and shows once in a playlist', 'a song merged into another keeps its Live Editor versions and shows once in a playlist'],
  ['a file naming another version, or a cover by a known artist, links to nothing', 'a file of another version, or a cover by a known artist, is no longer linked to the wrong song'],
  ['mirror what styles placed physically, keep time axes and left/right sliders', 'right-to-left languages mirror the whole layout, time axes and sliders kept as they are'],
  ['take drops in the page on Windows, so a link dragged from Discord is accepted', 'a link dragged from Discord can be dropped on the window'],
  ['after a player error, the next video gets a new page', 'after a player error, the next video plays normally'],
  ["the A–B loop turns back on its own clock, not on YouTube's reports alone", "the A–B loop turns back on time with YouTube songs"],
  ["a scan keeps another PC's file songs and their listens, and syncs stop toasting", "a scan keeps the songs and listens of your other PC's files, and each sync no longer shows a message"],
  ["a title whose right side is only bracketed tags is no credit", "a title ending only in bracketed tags no longer gives a wrong artist"],
])
/** A commit's line, when listeners should read it: feat, fix and perf, minus what only the code's readers care about. */
function itemOf({ subject, login }) {
  const parts = /^(feat|fix|perf)(?:\(([^)]*)\))?!?:\s*(.+)$/.exec(subject.trim())
  if (!parts || HIDDEN_SCOPES.has(parts[2]) || DEVELOPER_WORDS.test(parts[3]) || INTERNAL_SUBJECTS.has(parts[3])) return []
  const said = REWORDED.get(parts[3]) ?? parts[3]
  const by = login ? ` by @${login}` : ''
  return [{ kind: parts[1], login, line: `- ${said[0].toUpperCase()}${said.slice(1)}${by}` }]
}

/**
 * What a release says of its commits (`{ subject, login }`), twice: `page` for its page on GitHub, laid out like
 * GitHub's own notes, and `feed` for the app's update card (latest.json), the same as headings and "- " lines so that
 * every installed version reads it (`features/update/notes.ts`). `previous` and `tag`: the changelog's two ends, no link
 * without a previous release.
 */
export function notesFrom(commits, { previous, tag } = {}) {
  const items = commits.flatMap(itemOf)
  const grouped = KINDS.flatMap(([kind, title]) => {
    const lines = items.filter((item) => item.kind === kind).map((item) => item.line)
    return lines.length ? [[`### ${title}`, ...lines].join('\n')] : []
  })
  const changes = grouped.join('\n\n') || 'Small fixes and improvements.'
  const changelog = previous && `https://github.com/${REPOSITORY}/compare/${previous}...${tag}`
  const mentions = [...new Set(items.flatMap((item) => (item.login ? [`@${item.login}`] : [])))]
  const sections = (...parts) => parts.filter(Boolean).join('\n\n')
  return {
    feed: sections(changes, changelog && `### Full Changelog\n- ${changelog}`, mentions.length && ['### Contributors', ...mentions.map((mention) => `- ${mention}`)].join('\n')),
    page: sections(`## What's Changed\n${changes}`, changelog && `**Full Changelog**: ${changelog}`, mentions.length && ['## Contributors', ...mentions].join('\n')),
  }
}

/** The commits of a `git log` range with their authors' logins (`authors`: hash → login, from `authorsBetween`). */
export function commitsIn(range, authors) {
  const log = execFileSync('git', ['log', '--no-merges', '--format=%H %s', range], { encoding: 'utf8', maxBuffer: 1 << 26 })
  return log
    .split('\n')
    .filter(Boolean)
    .map((line) => ({ subject: line.slice(line.indexOf(' ') + 1), login: authors.get(line.slice(0, line.indexOf(' '))) }))
}

/** Hash → GitHub login for the commits between two refs, as GitHub's compare links them to accounts. Throws without
 *  `gh`, its sign-in or the network. */
export function authorsBetween(previous, head) {
  const pairs = execFileSync('gh', ['api', '--paginate', `repos/${REPOSITORY}/compare/${previous}...${head}?per_page=100`, '--jq', '.commits[] | select(.author.login) | .sha + " " + .author.login'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 1 << 26 })
  return new Map(
    pairs
      .split('\n')
      .filter(Boolean)
      .map((pair) => pair.split(' ')),
  )
}

/** The authors, or `otherwise` with a warning: a release never fails for want of its "by". */
export function authorsOr(otherwise, previous, head) {
  if (!previous) return new Map()
  try {
    return authorsBetween(previous, head)
  } catch (error) {
    console.warn(`No authors from GitHub: ${String(error.stderr || error.message).trim()}`)
    return otherwise
  }
}
