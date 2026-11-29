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
const HIDDEN_SCOPES = new Set(['site', 'landing', 'ci', 'test', 'e2e', 'release', 'promote', 'scripts', 'bench', 'dev', 'build', 'deps', 'types', 'linux', 'profiles'])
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
