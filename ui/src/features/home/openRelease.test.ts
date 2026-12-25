import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { api, type HomeItem } from '../../shared/api'

vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }))
vi.mock('../../app/settings', async () => {
  const { create } = await import('zustand')
  const { DEFAULTS } = await import('../../shared/theme/theme')
  return { useSettings: create(() => ({ settings: DEFAULTS, update: () => {}, current: () => DEFAULTS })) }
})
const { useStore } = await import('../../app/store')
const { albumNamed, openRelease } = await import('./openRelease')

const album = (title: string, artist: string, id = `MPRE${title}`): HomeItem => ({ title, subtitle: `Album • ${artist}`, art: null, track: null, list: { type: 'browse', id }, channel: null, by: [] })
const answers = (...items: HomeItem[]) => vi.spyOn(api, 'ytmSearch').mockResolvedValue({ top: null, sections: [{ scope: 'albums', items }], corrected: null, next: null })
const release = { title: 'Don’t Look Down', artist: 'Glass Harbour' }

beforeEach(() => useStore.setState({ view: { name: 'home' }, search: undefined }))
afterEach(() => vi.restoreAllMocks())

it('knows the album under another writing, never another artist’s nor a playlist', () => {
  const right = album("DON'T LOOK DOWN", 'Gláss Harbour')
  expect(albumNamed([album("Don't look down", 'Tidewater'), album("Don't look down", 'Glass Harbour', 'VLPL1'), album("Don't look down (Deluxe)", 'Glass Harbour'), right], release)).toBe(right)
  expect(albumNamed([], release)).toBeUndefined()
})

it('opens the album’s page with one search', async () => {
  const asked = answers(album("Don't Look Down", 'Glass Harbour', 'MPREdown'))
  await openRelease(release)
  expect(asked.mock.calls).toEqual([['Glass Harbour Don’t Look Down', 'albums']])
  expect(useStore.getState().view).toMatchObject({ name: 'ytmList', list: { id: 'MPREdown' } })
})

it('searches as typed when no album is it, or without an answer', async () => {
  answers(album('Undertow', 'Glass Harbour'))
  await openRelease(release)
  expect(useStore.getState()).toMatchObject({ view: { name: 'search' }, search: { q: 'Glass Harbour Don’t Look Down' } })
  useStore.setState({ view: { name: 'home' }, search: undefined })
  vi.spyOn(api, 'ytmSearch').mockRejectedValue('refused')
  await openRelease(release)
  expect(useStore.getState().view.name).toBe('search')
})

it('leaves a listener who went elsewhere where they are', async () => {
  answers(album("Don't Look Down", 'Glass Harbour'))
  const opened = openRelease(release)
  useStore.setState({ view: { name: 'stats' } })
  await opened
  expect(useStore.getState().view.name).toBe('stats')
})
