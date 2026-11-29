// Release notes from commit subjects. Shared by scripts/release.mjs (every beta: the commits since the previous release)
// and scripts/promote.mjs (a Stable: everything since the previous Stable), so both say it the same way. Every line goes
// in, grouped (the owner's rule, 2026-11-05: no "And 39 more").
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
  // A test fix with no change a listener meets.
  'list the profile row, not its group, as desktop only',
])
/** Subjects already in the history worth telling, in a developer's words: said in the reader's. */
const REWORDED = new Map([
  ['Variety in Settings, a Shuffle line in the bench, the measured numbers', 'a Variety setting for what plays next'],
  ['one pure score for what plays next: profiles, z-scores, an explore dose and a diversity re-rank', 'better picks for what plays next, with some discovery and more variety'],
  ['album and artist pages load on their first visit, the launch JS back under its budget', 'album and artist pages load on their first visit, for a quicker launch'],
  ['a plugin can show what plays on Discord, checked in Rust', 'a plugin can show what plays on Discord'],
  ['a Discord link pasted or dropped is checked and fetched in Rust, its kind read from its bytes', 'a Discord link can be pasted or dropped in'],
  ['names that contain a comma (Tyler, The Creator) stay one artist, in the front end and in Rust', 'names that contain a comma (Tyler, The Creator) stay one artist'],
])
/** "feat(player): smoother fades" → "Smoother fades" under "### Added". Other kinds (docs, ci, chore…) left out, and what
 *  only the code's readers care about (above): the update card is the app's. */
export function notesFrom(subjects) {
  const items = subjects
    .map((s) => /^(feat|fix|perf)(?:\(([^)]*)\))?!?:\s*(.+)$/.exec(s.trim()))
    .filter((m) => m && !HIDDEN_SCOPES.has(m[2]) && !DEVELOPER_WORDS.test(m[3]) && !INTERNAL_SUBJECTS.has(m[3]))
    .map(([, kind, , subject]) => {
      const said = REWORDED.get(subject) ?? subject
      return { kind, line: `- ${said[0].toUpperCase()}${said.slice(1)}` }
    })
  if (!items.length) return 'Small fixes and improvements.'
  const out = KINDS.flatMap(([kind, title]) => {
    const lines = items.filter((i) => i.kind === kind).map((i) => i.line)
    return lines.length ? [`### ${title}`, ...lines, ''] : []
  })
  return out.join('\n').trim()
}
