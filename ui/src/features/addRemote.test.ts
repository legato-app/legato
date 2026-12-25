import { beforeEach, expect, it, vi } from 'vitest'
import type { Track } from '../shared/api'
import type { MenuItem } from '../shared/ui/ContextMenu'

vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }))
vi.mock('../app/settings', async () => {
  const { create } = await import('zustand')
  const { DEFAULTS } = await import('../shared/theme/theme')
  return { useSettings: create(() => ({ settings: DEFAULTS, update: () => {} })) }
})
const { api } = await import('../shared/api')
const { useStore } = await import('../app/store')
const { remoteTrack } = await import('./player/store')
const { addToItems, addToLibraryItem, tracksMenu } = await import('./menus')
const { libraryRows, ownRows } = await import('./library/libraryRows')
const { likedAmong } = await import('./player/like')

beforeEach(() => void vi.restoreAllMocks())

const song = (video: string): Track => ({ title: video, artist: 'Glass Harbour', album: null, durationMs: 1, isrc: null, ids: { youtube: video } }) as Track
const items = (entries: MenuItem['items']) => (entries as (MenuItem | '-' | false)[]).filter((entry): entry is MenuItem => !!entry && entry !== '-')

it('songs of a YouTube Music page join the library before they go into a playlist', async () => {
  const added = vi.spyOn(api, 'addTrack').mockResolvedValueOnce(71).mockResolvedValueOnce(72)
  const editPlaylist = vi.spyOn(api, 'editPlaylist').mockResolvedValue(null)
  const mine = { ...remoteTrack(song('kept')), id: 9 }
  useStore.setState({ tracks: [mine], playlists: [{ id: 4, name: 'Road trip', source: 'youtube', sourceId: 'x', custom: true, trackCount: 0 } as never], orders: {}, refreshChanged: vi.fn().mockResolvedValue(undefined) })
  const addTo = items(tracksMenu(['one', 'kept', 'two'].map((video) => remoteTrack(song(video))))).find((entry) => entry.label === 'Add to playlist')
  items(addTo?.items).find((entry) => entry.label === 'Road trip')?.onSelect?.()
  await vi.waitFor(() => expect(editPlaylist).toHaveBeenCalledWith({ type: 'add', id: 4, trackIds: [71, 9, 72] }))
  expect(added).toHaveBeenCalledTimes(2)
})

it('songs of a YouTube Music page dropped on a playlist are its library rows, never their page ids', async () => {
  const refreshChanged = vi.fn().mockResolvedValue(undefined)
  const kept = { ...remoteTrack(song('kept')), id: 9 }
  const station = { ...remoteTrack(song('x')), ids: { server: 'radio:1' } }
  useStore.setState({ tracks: [kept], refreshChanged })
  const added = vi.spyOn(api, 'addTrack').mockResolvedValueOnce(71)
  expect(await libraryRows([remoteTrack(song('one')), station, remoteTrack(song('kept'))])).toEqual([71, 9])
  expect(refreshChanged).toHaveBeenCalledTimes(1)
  // Stopped halfway: said, and what came in shows.
  added.mockResolvedValueOnce(72).mockRejectedValueOnce('no')
  await expect(libraryRows([remoteTrack(song('two')), remoteTrack(song('three'))])).rejects.toBe('no')
  expect(refreshChanged).toHaveBeenCalledTimes(2)
})

it('offers only what a song outside the library can do', () => {
  const kept = { ...remoteTrack(song('kept')), id: 9 }
  useStore.setState({ tracks: [kept] })
  const [one, own] = [remoteTrack(song('one')), remoteTrack(song('kept'))]
  expect(ownRows([one, own])).toEqual([one, kept])
  expect(addToLibraryItem([own])).toBe(false)
  expect(addToLibraryItem([one, own])).toMatchObject({ label: 'Add to library' })
  const within = (entries: MenuItem['items']): string[] => items(entries).flatMap((entry) => [entry.label, ...within(entry.items ?? [])])
  const labels = (tracks: Parameters<typeof tracksMenu>[0]) => within(tracksMenu(tracks))
  expect(labels([one, own])).not.toContain('Find duplicates')
  expect(labels([kept, { ...kept, id: 10 }])).toContain('Find duplicates')
})

it('the heart of a YouTube Music page says what a click on it does', () => {
  const kept = { ...remoteTrack(song('kept')), id: 9 }
  const liked = likedAmong(new Set([9]), [kept, { ...remoteTrack(song('one')), id: 10 }])
  expect([kept, remoteTrack(song('kept')), remoteTrack(song('one')), remoteTrack(song('two'))].map(liked)).toEqual([true, true, false, false])
})

it('says it when a song could not be added on its way to a playlist', async () => {
  const notify = vi.fn()
  useStore.setState({ tracks: [], playlists: [{ id: 5, name: 'Mine', custom: true } as never], notify })
  items(addToItems(() => Promise.reject('offline'))).find((entry) => entry.label === 'Mine')!.onSelect!()
  await vi.waitFor(() => expect(notify).toHaveBeenCalled())
  expect(String(notify.mock.calls[0][0])).toContain('offline')
})
