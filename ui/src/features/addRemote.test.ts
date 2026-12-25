import { expect, it, vi } from 'vitest'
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
const { tracksMenu } = await import('./menus')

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
