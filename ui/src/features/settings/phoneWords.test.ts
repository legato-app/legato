import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { DEFAULTS } from '../../shared/theme/theme'

// Dec 2026: the phone's Settings said "remembered on this PC" and "right-click menu". Its pages are drawn here as a phone's.
vi.mock('../../shared/platform', async (original) => ({ ...(await original<object>()), phoneApp: true }))
vi.mock('../../app/settings', () => {
  const state = { settings: { ...DEFAULTS, fade: { ...DEFAULTS.fade, advanced: true } }, update: vi.fn(), current: () => ({ dark: false, vars: {} }) }
  return { useSettings: Object.assign((select?: (s: object) => unknown) => (select ? select(state) : state), { getState: () => state }) }
})
vi.mock('../../app/copyText', () => ({ copyText: vi.fn() }))
const { PlaybackSection } = await import('./PlaybackSection')
const { default: MenuCustomize } = await import('./MenuCustomize')
const { SETTINGS_INDEX } = await import('./search')

const PC_WORDS = /\bPCs?\b|\bclick|right-click|\btray\b|keyboard|\bhover a\b/i

it('says nothing of a PC, a click or a tray on the phone’s Playback page and its menus’ window', () => {
  const page = renderToStaticMarkup(createElement(PlaybackSection))
  expect(page).toContain('remembered on this phone')
  expect(page).toContain('hold an artist to add one')
  for (const drawn of [page, renderToStaticMarkup(createElement(MenuCustomize, { onClose: () => {} }))]) {
    const words = drawn.replace(/<[^>]*>/g, ' | ')
    expect(PC_WORDS.exec(words)?.[0], words.slice(Math.max(0, words.search(PC_WORDS) - 80), words.search(PC_WORDS) + 80)).toBeUndefined()
  }
})

it('names the menus by the phone’s own gesture, in the search too', () => {
  expect(SETTINGS_INDEX.find((entry) => entry.label === 'Right-click menus')?.name).toBe('Press-and-hold menus')
})
