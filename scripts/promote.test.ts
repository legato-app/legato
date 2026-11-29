import { describe, expect, it } from 'vitest'
import { notesFrom } from './notes.mjs'
import { betaTitle, compareTags, currentStable, newestBeta, parseTag, promoteArgs, refusal, stableTitle, toTag, updaterFiles, withNotes } from './promote.mjs'

/** The update card's text for these commit subjects. */
const said = (subjects: string[]) => notesFrom(subjects.map((subject) => ({ subject }))).feed

const rel = (tagName: string, isPrerelease = true, isDraft = false) => ({ tagName, isPrerelease, isDraft })

describe('promote', () => {
  it('reads version tags, not the rolling beta release', () => {
    expect(parseTag('v1.0.375')).toEqual([1, 0, 375])
    expect(parseTag('beta')).toBeNull()
    expect(parseTag('v1.0')).toBeNull()
    expect(toTag('1.0.375')).toBe('v1.0.375')
    expect(toTag(' v1.0.375 ')).toBe('v1.0.375')
    expect(() => toTag('beta')).toThrow('not a version')
  })

  it('compares numbers, not text', () => {
    expect(compareTags('v1.0.1000', 'v1.0.999')).toBeGreaterThan(0)
    expect(compareTags('v1.1.0', 'v1.0.999')).toBeGreaterThan(0)
    expect(compareTags('v2.0.0', 'v1.9.9')).toBeGreaterThan(0)
    expect(compareTags('v1.0.5', 'v1.0.5')).toBe(0)
  })

  it('picks the newest prerelease by version, skipping drafts, normal releases and the beta pointer', () => {
    const list = [rel('beta'), rel('v1.0.9', false), rel('v1.0.12', true, true), rel('v1.0.10'), rel('v1.0.11'), rel('v1.0.2')]
    expect(newestBeta(list)?.tagName).toBe('v1.0.11')
    expect(newestBeta([rel('v1.0.9', false), rel('beta')])).toBeUndefined()
  })

  it('refuses what is not a beta newer than the current Stable', () => {
    expect(refusal(rel('v1.0.11'), 'v1.0.9')).toBeUndefined()
    expect(refusal(rel('v1.0.1000'), 'v1.0.999')).toBeUndefined()
    expect(refusal(rel('v1.0.11'), undefined)).toBeUndefined()
    expect(refusal(rel('v1.0.9'), 'v1.0.9')).toContain('not newer')
    expect(refusal(rel('v1.0.8'), 'v1.0.9')).toContain('not newer')
    expect(refusal(rel('v1.0.11', false), 'v1.0.9')).toContain('already Stable')
    expect(refusal(rel('v1.0.11', true, true), 'v1.0.9')).toContain('draft')
  })

  it('takes only a real not-found for "no Stable yet", any other failure stops the run', () => {
    const fail = (stderr?: string) => () => {
      throw Object.assign(new Error('Command failed: gh release view'), { stderr })
    }
    expect(currentStable(() => 'v1.0.9')).toBe('v1.0.9')
    expect(currentStable(fail('release not found'))).toBeUndefined()
    expect(currentStable(fail('HTTP 404: Not Found (https://api.github.com/repos/o/r/releases/latest)'))).toBeUndefined()
    for (const stderr of ['HTTP 403: API rate limit exceeded for user ID 1', 'HTTP 502: Bad Gateway', 'HTTP 401: Bad credentials', 'error connecting to api.github.com', '', undefined]) {
      expect(() => currentStable(fail(stderr))).toThrow('Command failed')
    }
  })

  const manifest = (over: object = {}) => JSON.stringify({ version: '1.0.11', notes: 'old', pub_date: '2026-10-30T10:00:00Z', platforms: { 'windows-x86_64': { signature: 'sig', url: 'https://example.com/setup.exe' } }, ...over })

  it('rewrites the notes of latest.json and nothing else', () => {
    const out = JSON.parse(withNotes(manifest(), '1.0.11', '- Better fades'))
    expect(out).toEqual({ ...JSON.parse(manifest()), notes: '- Better fades' })
    expect(JSON.parse(withNotes(manifest({ version: 'v1.0.11' }), '1.0.11', 'x')).notes).toBe('x')
  })

  it('does not promote a release whose latest.json is not complete', () => {
    expect(() => withNotes(manifest({ version: '1.0.10' }), '1.0.11', 'x')).toThrow('not a complete updater file')
    expect(() => withNotes(manifest({ platforms: {} }), '1.0.11', 'x')).toThrow('not a complete')
    expect(() => withNotes(manifest({ platforms: { w: { url: 'https://example.com/setup.exe' } } }), '1.0.11', 'x')).toThrow('not a complete')
    expect(() => withNotes('{}', '1.0.11', 'x')).toThrow('not a complete')
    expect(() => withNotes('{}', '1.0.11', 'x', 'latest-lite.json')).toThrow('latest-lite.json of v1.0.11 is not a complete')
  })

  it("names the way out of a broken Lite file, which also holds the full app back", () => {
    expect(() => withNotes('{}', '1.0.11', 'x', 'latest-lite.json')).toThrow("delete latest-lite.json from v1.0.11's assets")
    expect(() => withNotes('{}', '1.0.11', 'x')).not.toThrow('delete')
  })

  it("promotes the Lite's updater file beside the full app's, when the release has one", () => {
    expect(updaterFiles(['Legato_1.2.5_x64-setup.exe', 'latest.json', 'Legato.Lite_1.2.5_x64-setup.exe', 'latest-lite.json'])).toEqual(['latest.json', 'latest-lite.json'])
    // A beta from before the Lite, or whose Lite build failed.
    expect(updaterFiles(['Legato_1.2.5_x64-setup.exe', 'latest.json'])).toEqual(['latest.json'])
  })

  it('words the notes like a release does: feat, fix and perf only, grouped', () => {
    expect(said(['feat(player): smoother fades', 'docs: x', 'fix(sync): no loop', 'chore: y', 'perf: faster'])).toBe('### Added\n- Smoother fades\n\n### Fixed\n- No loop\n\n### Performance improved\n- Faster')
    expect(said(['docs: x', 'ci: y'])).toBe('Small fixes and improvements.')
    // The website isn't in the app.
    expect(said(['feat(site): a 3D window', 'fix(player): no black video', 'fix(sites): kept'])).toBe('### Fixed\n- No black video\n- Kept')
    expect(said(['feat(site): a 3D window'])).toBe('Small fixes and improvements.')
    // Nothing only a developer meets: the repository's tools, Linux before it ships, file names and build words.
    const internal = [
      'fix(ci): the macOS check runs',
      'feat(bench): measure the Lite',
      'feat(linux): hide what is missing',
      'feat(lite): the __LITE__ define, shared/edition.ts and pnpm dev:lite / build:lite',
      'fix(lite): a Lite built with the full app’s dependencies is a compile error',
      'feat(lite): the Lite edition in the shell, its own identifier and update feed',
      "feat(themes): the moves of a rearranged layout, within the theme rules, written back as a theme's layout",
    ]
    expect(said([...internal, 'feat(lite): one YouTube embed', 'fix: a .lmix opens', 'fix(themes): the CSS of a theme'])).toBe('### Added\n- One YouTube embed\n\n### Fixed\n- A .lmix opens\n- The CSS of a theme')
    // Work with no screen yet: profiles, and a theme's code (its block carried, nothing starting it).
    const unseen = ["feat(themes): run a theme's code as a plugin of its own kind", 'feat(profiles): each profile syncs apart', "feat(core): a sync snapshot says its profile, another's is refused", 'feat(core): the model of profiles on one computer', "fix(themes): keep a theme's script through a sync with an older app"]
    expect(said([...unseen, 'fix(android): offer Exportify where Spotify is listed on the phone'])).toBe('### Fixed\n- Offer Exportify where Spotify is listed on the phone')
    // The website's scene, and old subjects in a developer's words: hidden, or said in the reader's.
    expect(said(['feat(landing): the six moves rendered again', 'feat(diag): log stalls, a phone leaving the screen and three stack frames', 'fix(ui): album and artist pages load on their first visit, the launch JS back under its budget'])).toBe('### Fixed\n- Album and artist pages load on their first visit, for a quicker launch')
    // Every line, however many (the owner's rule, 2026-11-05).
    const many = Array.from({ length: 60 }, (_, i) => `fix: n${i}`)
    expect(said(many).split('\n')).toHaveLength(61)
    expect(said(many).split('\n').at(-1)).toBe('- N59')
  })
})

describe('release titles (MonitoRSS filters the releases feed on the word "beta")', () => {
  it('a Beta carries "beta" in its title, a Stable does not', () => {
    expect(betaTitle('1.2.37')).toBe('Legato v1.2.37 beta')
    expect(stableTitle('1.2.37')).toBe('Legato v1.2.37')
    expect(betaTitle('1.2.37')).toMatch(/\bbeta\b/)
    expect(stableTitle('1.2.37')).not.toMatch(/beta/i)
    expect(betaTitle(' v1.2.37 ')).toBe('Legato v1.2.37 beta')
  })

  it('the last edit of a promotion sets the Stable title together with the Stable flip', () => {
    expect(promoteArgs('v1.2.37')).toEqual(['release', 'edit', 'v1.2.37', '--title', 'Legato v1.2.37', '--prerelease=false', '--latest'])
  })

  it('release.yml names a Beta with the same words', async () => {
    const { readFileSync } = await import('node:fs')
    const yml = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')
    expect(yml).toContain('releaseName: Legato v${{ steps.release.outputs.version }} beta')
  })

  it("lays the release page out like GitHub's notes, and the update card as lists every version reads", () => {
    const commits = [
      { subject: 'feat(player): smoother fades', login: 'first-author' },
      { subject: 'fix(sync): no loop', login: 'second-author' },
      { subject: 'fix(sync): kept' },
      { subject: 'perf: faster', login: 'first-author' },
      // A hidden line brings no contributor.
      { subject: 'docs: a page', login: 'third-author' },
    ]
    const { page, feed } = notesFrom(commits, { previous: 'v1.0.9', tag: 'v1.0.11' })
    const changes = '### Added\n- Smoother fades by @first-author\n\n### Fixed\n- No loop by @second-author\n- Kept\n\n### Performance improved\n- Faster by @first-author'
    const link = 'https://github.com/legato-app/legato/compare/v1.0.9...v1.0.11'
    expect(page).toBe(`## What's Changed\n${changes}\n\n**Full Changelog**: ${link}\n\n## Contributors\n@first-author\n@second-author`)
    expect(feed).toBe(`${changes}\n\n### Full Changelog\n- ${link}\n\n### Contributors\n- @first-author\n- @second-author`)
    // The first release: nothing to compare with.
    expect(notesFrom([{ subject: 'docs: x' }], { tag: 'v1.0.0' })).toEqual({ feed: 'Small fixes and improvements.', page: "## What's Changed\nSmall fixes and improvements." })
  })
})
