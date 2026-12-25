import { readdirSync, readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { pageSource } from './pageSource'
import { ROW, ROW_TEXT } from './rowStyle'

const read = (f: string) => readFileSync(new URL(`./${f}`, import.meta.url), 'utf8')

it('a settings row wraps on a narrow pane and keeps its words at least half the row', () => {
  expect(ROW).toContain('@max-lg:flex-wrap')
  expect(ROW_TEXT).toContain('@max-lg:min-w-[55%]')
  // Desktop: one line, the words taking the room.
  expect(ROW).toContain('flex items-center gap-4')
  expect(ROW_TEXT).toContain('flex-1')
})

it('every settings page draws its rows with the shared style, so none is squeezed (the About page was)', () => {
  for (const f of ['SettingsRows.tsx', 'AboutSection.tsx']) {
    expect(read(f), f).toContain('ROW')
  }
  expect(pageSource()).not.toMatch(/className="flex items-center gap-4 border-b border-line-soft px-4 py-3/)
})

it('every slider shows its thumb, so one at zero (Skip long songs) reads as a slider', () => {
  const sliders = readdirSync(new URL('.', import.meta.url)).filter((f) => f.endsWith('.tsx')).flatMap((f) => read(f).match(/className="bar\b[^"]*"/g) ?? [])
  expect(sliders.length).toBeGreaterThan(5)
  for (const slider of sliders) expect(slider).toContain('bar handle')
})
