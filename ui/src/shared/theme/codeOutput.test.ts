import { describe, expect, it } from 'vitest'
import { cleanSlot, codeCss, codeLayout, varsCss, withClasses, withSlot, withVars } from './codeOutput'

const WINDOWS_COVER = 'http://art.localhost/cover%2Fbg-1a2b.png'
const LINUX_COVER = 'art://localhost/cover%2Fbg-1a2b.png'

describe('a theme code’s CSS', () => {
  it('keeps data: pictures and the app’s own local ones, on Windows’ and Linux’s scheme', () => {
    for (const kept of [`url("${WINDOWS_COVER}")`, `url(${LINUX_COVER})`, "url('http://art.localhost/local%2F42~1700?s=256')", 'url(art://localhost/plugin%2Fdemo.rings~1.2.0)', 'url(data:image/png;base64,AAAA)']) {
      const css = `.a { background: ${kept}; }`
      expect(codeCss(css), kept).toBe(css)
    }
  })

  it('takes out every other address: remote pictures through the cache too, and tricks around the rule', () => {
    for (const gone of [
      'url(https://example.com/a.png)',
      'url("http://art.localhost/https%3A%2F%2Fexample.com%2Fa.png")',
      'url(art://localhost/https%3A%2F%2Fexample.com%2Fa.png)',
      'url(http://art.localhost/cover%2F..%2F..%2Fsecret)',
      'url("http://art.localhost/cover%2Fa.png" ) url(https://example.com/b.png)',
      'url(http://art.localhost/cover%2Fa.png?x=https://example.com)',
      'url(http://art.localhost.example.com/cover%2Fa.png)',
      '\\75 rl(https://example.com/a.png)',
    ]) {
      expect(codeCss(`.a { background: ${gone}; }`), gone).not.toMatch(/example\.com|%2F\.\./)
    }
  })

  it('stays text in its <style>, like a theme’s own', () => {
    expect(codeCss('@import "x.css"; .a{} </style><script>')).not.toMatch(/@import|<\/style/)
  })
})

describe('a theme code’s variables', () => {
  it('adds to the ones it set and takes one off when it is null or empty', () => {
    const first = withVars({}, { '--glow': '0.4', '--tint': '#ff5a1f', '--gap': 12 })
    expect(first).toEqual({ '--glow': '0.4', '--tint': '#ff5a1f', '--gap': '12' })
    expect(withVars(first, { '--glow': null, '--tint': '', '--gap': 'calc(2px + 1em)' })).toEqual({ '--gap': 'calc(2px + 1em)' })
  })

  it('passes over a name or a value that could step out of its declaration', () => {
    const passed = withVars({}, {
      glow: '1',
      '--a b': '1',
      '--end': 'red; } body { display: none',
      '--important': 'red !important',
      '--open': 'url(data:image/png;base64,AAAA',
      '--quote': '"half',
      '--far': 'url(https://example.com/a.png)',
      '--escape': '\\75 rl(x)',
      '--tag': '</style>',
      '--long': 'x'.repeat(501),
      '--object': { a: 1 },
      '--kept': 'url(art://localhost/cover%2Fa.png)',
    })
    expect(passed).toEqual({ '--kept': 'url(art://localhost/cover%2Fa.png)' })
    expect(() => withVars({}, 'glow')).toThrow()
    expect(() => withVars({}, ['--a'])).toThrow()
  })

  it('holds 200 at most, and goes over the app’s own palette', () => {
    const many = Object.fromEntries(Array.from({ length: 250 }, (_, index) => [`--v${index}`, '1']))
    expect(Object.keys(withVars({}, many))).toHaveLength(200)
    expect(varsCss({ '--accent': '#000', '--glow': '1' })).toBe(':root:root { --accent: #000 !important; --glow: 1 !important; }')
    expect(varsCss({})).toBe('')
  })
})

describe('a theme code’s class names', () => {
  it('puts names on the shell’s parts, replacing the last, and none takes them off', () => {
    const set = withClasses({}, 'playerBar', ['glow', 'glow', 'is-loud', 'bad name', '1st', 3, 'x'.repeat(65)])
    expect(set).toEqual({ playerBar: ['glow', 'is-loud'] })
    expect(withClasses(set, 'sidebar', ['dim'])).toEqual({ playerBar: ['glow', 'is-loud'], sidebar: ['dim'] })
    expect(withClasses(set, 'playerBar', [])).toEqual({})
  })

  it('never on the logo or a part it doesn’t know', () => {
    for (const surface of ['brand', 'body', 'plugin:demo.rings', undefined]) expect(() => withClasses({}, surface, ['a'])).toThrow()
    expect(() => withClasses({}, 'topbar', 'a')).toThrow()
  })
})

describe('a theme code’s layout', () => {
  it('is checked like a theme file’s, and null gives the theme’s own back', () => {
    expect(codeLayout({ v: 1, regions: { right: ['sidebar'] }, later: true })).toEqual({ v: 1, regions: { right: ['sidebar'] } })
    expect(codeLayout(null)).toBeNull()
    expect(codeLayout(undefined)).toBeNull()
  })

  it('refuses one it can’t draw', () => {
    for (const bad of [{}, { v: 1 }, 'sidebar', { v: 2, regions: { right: ['sidebar'] } }]) expect(() => codeLayout(bad), JSON.stringify(bad)).toThrow()
  })
})

describe('a theme code’s parts', () => {
  it('keep words, what plays and shapes, never a control, a field or a link', () => {
    const parts = cleanSlot([
      { type: 'heading', text: 'Now' },
      { type: 'text', text: 'hello', muted: true },
      { type: 'button', id: 'b', label: 'Go' },
      { type: 'input', id: 'i', label: 'Name', value: '' },
      { type: 'tracks', ids: [1, 2] },
      { type: 'row', children: [{ type: 'art', size: 9999 }, { type: 'toggle', id: 't', label: 'x' }, { type: 'progress' }] },
      { type: 'lyrics' },
      { type: 'shapes', height: 5, ops: [{ op: 'rect', x: 0, y: 0, w: 1, h: 1, color: 'url(x)' }, { op: 'script' }] },
      'text',
    ])
    expect(parts).toEqual([
      { type: 'heading', text: 'Now' },
      { type: 'text', text: 'hello', muted: true },
      { type: 'row', children: [{ type: 'art', size: 320 }, { type: 'progress' }] },
      { type: 'lyrics' },
      { type: 'shapes', height: 16, ops: [{ op: 'rect', x: 0, y: 0, w: 1, h: 1, color: 'ink', alpha: 1 }] },
    ])
    expect(cleanSlot(Array.from({ length: 300 }, () => ({ type: 'divider' })))).toHaveLength(100)
  })

  it('are filled by name, replaced, and taken off with none', () => {
    const filled = withSlot({}, 'now', [{ type: 'lyrics' }])
    expect(filled).toEqual({ now: [{ type: 'lyrics' }] })
    expect(withSlot(filled, 'now', null)).toEqual({})
    expect(withSlot(filled, 'now', [])).toEqual({})
    for (const name of ['', 'Now', 'a b', 'x'.repeat(33), 3]) expect(() => withSlot({}, name, [])).toThrow()
    expect(() => withSlot({}, 'now', 'lyrics')).toThrow()
    const eight = Object.fromEntries(Array.from({ length: 8 }, (_, index) => [`s${index}`, [{ type: 'lyrics' as const }]]))
    expect(() => withSlot(eight, 'ninth', [{ type: 'lyrics' }])).toThrow()
  })
})
