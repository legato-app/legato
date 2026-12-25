import { expect, it, vi } from 'vitest'
import { api, type HomeItem } from '../../shared/api'

vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }))
vi.mock('../../app/settings', async () => {
  const { create } = await import('zustand')
  const { DEFAULTS } = await import('../../shared/theme/theme')
  return { useSettings: create(() => ({ settings: DEFAULTS, update: () => {}, current: () => DEFAULTS })) }
})
const { itemMenu } = await import('./YouTubeCard')

const item = (more: Partial<HomeItem>): HomeItem => ({ title: 'Tide', subtitle: '', art: null, track: null, list: null, channel: null, by: [], ...more })
const labels = (of: HomeItem) => itemMenu(of).map((entry) => (entry && typeof entry === 'object' && 'label' in entry ? entry.label : entry))

it("a YouTube Music result's right-click menu fits its kind, and asks nothing before an entry is picked", () => {
  const asked = vi.spyOn(api, 'ytmList')
  expect(labels(item({ channel: 'UCtide' }))).toEqual(['Go to artist'])
  expect(labels(item({ list: { type: 'browse', id: 'MPREtide' } }))).toEqual(['Open', 'Play', 'Shuffle play', 'Add to queue', '-', 'Open in YouTube Music'])
  expect(asked).not.toHaveBeenCalled()
})
