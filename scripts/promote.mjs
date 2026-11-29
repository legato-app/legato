// Promotes a beta to Stable (CI: .github/workflows/promote.yml, run by hand). Every green push is a prerelease
// (release.yml); Stable is what `releases/latest/download/latest.json` serves, the file every installed version reads, and
// GitHub's "latest" skips prereleases. So promoting = giving the prerelease the notes of everything since the previous
// Stable, then making it a normal, Latest release. The minisign signature covers the installer, not latest.json: the notes
// can change. Nothing is touched when the checks fail; the last step is the switch, so a failed run can run again.
// Usage: node scripts/promote.mjs [version] [--dry-run]   (version like 1.0.375, empty: the newest beta; --dry-run: change nothing)
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { authorsOr, commitsIn, notesFrom } from './notes.mjs'

/** "v1.0.375" → [1, 0, 375]. The rolling "beta" release and anything else → null. */
export function parseTag(tag) {
  const m = /^v(\d+)\.(\d+)\.(\d+)$/.exec(tag ?? '')
  return m ? m.slice(1).map(Number) : null
}

/** Sort order of two version tags (negative: a is older). */
export function compareTags(a, b) {
  const [x, y] = [parseTag(a), parseTag(b)]
  return x[0] - y[0] || x[1] - y[1] || x[2] - y[2]
}

/**
 * Release titles. The Discord bot (MonitoRSS) reads the releases feed and splits it on the word "beta" in the title: a Beta's title
 * has it (embed with the Beta News Ping role), a Stable's has not (Updates Ping). release.yml names a Beta `betaTitle`; promoting it
 * sets `stableTitle`, and that change of title is what re-announces it as Stable.
 */
export const betaTitle = (version) => `Legato ${toTag(version)} beta`
export const stableTitle = (version) => `Legato ${toTag(version)}`

/** The last `gh` call of a promotion: the Stable title and the Stable flip land together. */
export const promoteArgs = (tag) => ['release', 'edit', tag, '--title', stableTitle(tag), '--prerelease=false', '--latest']

/** "1.0.375" or "v1.0.375" → "v1.0.375". */
export function toTag(version) {
  const v = version.trim()
  const tag = v.startsWith('v') ? v : `v${v}`
  if (!parseTag(tag)) throw new Error(`"${version}" is not a version like 1.0.375`)
  return tag
}

/** The highest version among the prereleases (gh's tagName, isPrerelease, isDraft), or undefined. */
export function newestBeta(releases) {
  return releases.filter((r) => r.isPrerelease && !r.isDraft && parseTag(r.tagName)).sort((a, b) => compareTags(b.tagName, a.tagName))[0]
}

/** Why `release` can't become Stable after `stableTag` (undefined: it can). */
export function refusal(release, stableTag) {
  if (release.isDraft) return `${release.tagName} is a draft`
  if (!release.isPrerelease) return `${release.tagName} is already Stable`
  if (stableTag && compareTags(release.tagName, stableTag) <= 0) return `${release.tagName} is not newer than the current Stable, ${stableTag}`
  return undefined
}

/** An updater file (latest.json, latest-lite.json) with `notes` replaced. Throws when it isn't a complete one for `version`: nothing broken becomes Stable. */
export function withNotes(text, version, notes, name = 'latest.json') {
  const file = JSON.parse(text)
  const platforms = Object.values(file.platforms ?? {})
  if (String(file.version).replace(/^v/, '') !== version || !platforms.length || platforms.some((p) => !p?.url || !p?.signature)) {
    // A broken Lite file holds the full app back too: say the way out (the full app then promotes, the Lite stays put).
    const wayOut = name === 'latest-lite.json' ? `; to promote the full app without the Lite, delete latest-lite.json from v${version}'s assets and run again` : ''
    throw new Error(`${name} of v${version} is not a complete updater file${wayOut}`)
  }
  return `${JSON.stringify({ ...file, notes }, null, 2)}\n`
}

/**
 * The current Stable's tag from `read`, undefined when GitHub says there is none yet. Only a real "not found" counts: a
 * rate limit, a 5xx or a bad login throws, since reading it as "none" would switch the downgrade refusal off.
 */
export function currentStable(read) {
  try {
    return read()
  } catch (e) {
    if (/release not found|HTTP 404/i.test(String(e?.stderr ?? ''))) return undefined
    throw e
  }
}

/** The updater files a release carries: always the full app's latest.json, the Lite's when its build made it (none before Lite slice 4, or when that job failed). */
export function updaterFiles(assetNames) {
  return ['latest.json', ...(assetNames.includes('latest-lite.json') ? ['latest-lite.json'] : [])]
}

const run = (cmd, ...args) => execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'inherit'] }).trim()
const view = (...tag) => JSON.parse(run('gh', 'release', 'view', ...tag, '--json', 'tagName,isPrerelease,isDraft,assets'))
// Stderr kept (not shown): `currentStable` reads it.
const viewLatest = () => JSON.parse(execFileSync('gh', ['release', 'view', '--json', 'tagName'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })).tagName

function main(argv) {
  const dry = argv.includes('--dry-run')
  const input = argv.find((a) => !a.startsWith('--'))?.trim()
  // The current Stable = GitHub's Latest, what installed versions are served. None yet: any beta can be the first.
  const stable = currentStable(viewLatest)
  const tag = input ? toTag(input) : newestBeta(JSON.parse(run('gh', 'release', 'list', '--exclude-drafts', '--limit', '200', '--json', 'tagName,isPrerelease,isDraft')))?.tagName
  if (!tag) throw new Error('No beta to promote')
  const release = view(tag)
  const why = refusal(release, stable)
  if (why) throw new Error(why)

  const commits = commitsIn(stable ? `${stable}..${tag}` : tag, authorsOr(new Map(), stable, tag))
  const { feed, page } = notesFrom(commits, { previous: stable, tag })
  const dir = mkdtempSync(join(tmpdir(), 'promote-'))
  // Every file checked before anything is written.
  const manifests = updaterFiles(release.assets.map((asset) => asset.name)).map((name) => {
    run('gh', 'release', 'download', tag, '--pattern', name, '--dir', dir)
    const file = join(dir, name)
    return { file, text: withNotes(readFileSync(file, 'utf8'), tag.slice(1), feed, name) }
  })
  // No Lite file: Lite PCs on Stable find no update (a 404) until a Stable that has one.
  if (manifests.length === 1) console.warn(`${tag} has no latest-lite.json: Legato Lite stays where it is`)
  console.log(`${tag} becomes Stable (now ${stable ?? 'none'})\n${page}`)
  if (dry) return

  for (const { file, text } of manifests) writeFileSync(file, text)
  const notesFile = join(dir, 'notes.md')
  writeFileSync(notesFile, page)
  run('gh', 'release', 'upload', tag, ...manifests.map(({ file }) => file), '--clobber')
  run('gh', 'release', 'edit', tag, '--notes-file', notesFile)
  // Last: until here it is still a prerelease and nobody's update changes. The title goes back to the Stable one in the same call.
  run('gh', ...promoteArgs(tag))
  console.log(`${tag} is Stable`)
}

// Run as a script, not when a test imports the functions.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2))
  } catch (e) {
    console.error(e instanceof Error ? e.message : e)
    process.exit(1)
  }
}
