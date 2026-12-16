import { readdirSync, readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

/**
 * The page's content policy keeps what runs in it (a theme's code, a plugin's CSS, a theme's pictures) from reaching
 * anything but the app itself: no remote picture, font, media or connection, ever (plan-v2 "Theme code": nothing
 * leaves). The only remote page is YouTube's embedded player, in its frame.
 */
const folder = new URL('../../../src-tauri/', import.meta.url)
const policies = readdirSync(folder)
  .filter((name) => /^tauri(\..+)?\.conf\.json$/.test(name))
  .flatMap((name) => {
    const csp: unknown = JSON.parse(readFileSync(new URL(name, folder), 'utf8')).app?.security?.csp
    return typeof csp === 'string' ? [{ name, csp }] : []
  })

/** Each directive's sources. */
const directives = (csp: string) => new Map(csp.split(';').map((part) => part.trim().split(/\s+/)).filter((words) => words[0]).map(([name, ...sources]) => [name, sources]))

/** What the page may load from: itself, data: pictures, the app's own schemes (pictures through the Rust cache, IPC). */
const LOCAL = new Set(["'self'", 'data:', 'art:', 'http://art.localhost', 'ipc:', 'http://ipc.localhost', "'unsafe-inline'"])

describe('the page’s content policy', () => {
  it('is set in the main config, and every config that sets one is read', () => {
    expect(policies.map((policy) => policy.name)).toContain('tauri.conf.json')
  })

  it.each(policies)('$name: nothing but the app itself for pictures, fonts, media, styles and connections', ({ csp }) => {
    const read = directives(csp)
    expect(read.get('default-src')).toEqual(["'self'"])
    for (const directive of ['img-src', 'media-src', 'font-src', 'style-src', 'connect-src']) {
      const sources = read.get(directive)
      expect(sources, directive).toBeDefined()
      expect(sources!.filter((source) => !LOCAL.has(source)), directive).toEqual([])
    }
    // Scripts follow default-src: none from elsewhere, none inline.
    expect(read.has('script-src')).toBe(false)
    expect(read.get('connect-src')).not.toContain("'unsafe-inline'")
  })

  it.each(policies)('$name: the only page from elsewhere is YouTube’s player, in its frame', ({ csp }) => {
    const frames = directives(csp).get('frame-src') ?? []
    expect(frames.filter((source) => source !== 'https://www.youtube.com' && source !== 'http://127.0.0.1:*')).toEqual([])
  })
})
