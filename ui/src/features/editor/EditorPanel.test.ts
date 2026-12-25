import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import type { Effects } from '../../shared/api'
import { NEUTRAL } from '../player/effects'

vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }))
vi.mock('../../app/settings', async () => {
  const { create } = await import('zustand')
  const { DEFAULTS } = await import('../../shared/theme/theme')
  return { useSettings: create(() => ({ settings: DEFAULTS, update: () => {}, current: () => DEFAULTS })) }
})
let effects: Effects
vi.mock('./editor', async (real) => ({ ...(await real<typeof import('./editor')>()), useEditor: () => ({ song: 'song', effects, versions: [], presets: [], versionId: null, dirty: false }) }))
let outputPreset: string | undefined
vi.mock('../player/outputPreset', () => ({ useOutputPreset: () => outputPreset }))
const { EditorPanel } = await import('./EditorPanel')

/** What the panel says of the song, and its switch: pressed, not pressed, or none. */
function said(change: Partial<Effects>) {
  effects = { ...NEUTRAL, ...change }
  const html = renderToStaticMarkup(createElement(EditorPanel, { onHide: () => {} }))
  return [html.includes('>Edited<') ? 'Edited' : ['Original sound', 'Equalizer for this output'].find((words) => html.includes(`>${words}<`)), html.match(/aria-checked="(\w+)" aria-label="Hear the changes/)?.[1]]
}

it('a song nobody touched is the original, with no changes to switch off', () => {
  expect(said({})).toEqual(['Original sound', undefined])
  expect(said({ bass: 3 })).toEqual(['Edited', 'true'])
  expect(said({ bass: 3, on: false })).toEqual(['Original sound', 'false'])
})

it('changes switched off then put back: the switch stays, as the next one would not be heard', () => {
  expect(said({ on: false })).toEqual(['Original sound', 'false'])
})

it('an equalizer heard on this output is never the original sound', () => {
  outputPreset = 'Rock'
  expect(said({})).toEqual(['Equalizer for this output', undefined])
  expect(said({ bass: 3, on: false })).toEqual(['Equalizer for this output', 'false'])
  expect(said({ bass: 3 })).toEqual(['Edited', 'true'])
})
