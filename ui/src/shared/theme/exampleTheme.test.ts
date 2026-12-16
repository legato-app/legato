import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import { codeCss, codeLayout, withClasses, withSlot, withVars, type CodeOutput } from './codeOutput'
import { importedTheme } from './theme'

// The example in docs/themes.md: its file reads, its code is code.js, and all it asks of the app is kept.
const example = (name: string) => readFileSync(new URL(`../../../../examples/themes/now-glow/${name}`, import.meta.url), 'utf8')

describe('the example theme with code', () => {
  it('imports, its code the same as code.js', () => {
    const theme = importedTheme(JSON.parse(example('now-glow.theme')))
    expect(theme.name).toBe('Now Glow')
    expect(theme.script).toEqual({ api: 1, permissions: ['player:read', 'lyrics:read'], code: example('code.js') })
  })

  it('asks only what the app keeps', async () => {
    const output: CodeOutput = { css: '', vars: {}, classes: {}, layout: null, slots: {} }
    const heard: Record<string, (payload: unknown) => void> = {}
    const theme = {
      on: (name: string, listener: (payload: unknown) => void) => (heard[name] = listener),
      style: (css: unknown) => (output.css = codeCss(css)),
      vars: (vars: unknown) => (output.vars = withVars(output.vars, vars)),
      classes: (surface: unknown, names: unknown) => (output.classes = withClasses(output.classes, surface, names)),
      layout: (layout: unknown) => (output.layout = codeLayout(layout)),
      slot: (id: unknown, parts: unknown) => (output.slots = withSlot(output.slots, id, parts)),
      player: { state: async () => ({ track: { title: 'A song', artist: 'Someone', album: null, art: true }, playing: true, durationMs: 200_000 }) },
    }
    new Function('theme', example('code.js'))(theme)
    await Promise.resolve()
    heard.position({ positionMs: 100_000, durationMs: 200_000 })
    heard.scheme({ dark: true })
    expect(output.css).toContain('.now-glow-on')
    expect(output.layout?.regions?.right).toEqual(['theme:now'])
    expect(output.classes).toEqual({ playerBar: ['now-glow-on'] })
    expect(output.vars).toEqual({ '--now-glow': '0.50', '--now-glow-ink': '#7cb8ff' })
    expect(output.slots.now.map((part) => part.type)).toEqual(['art', 'heading', 'text', 'progress', 'divider', 'lyrics'])
  })
})
