import { beforeEach, expect, it, vi } from 'vitest'
import type { LibraryPlaylist, LibraryTrack } from '../shared/api'
import type { MenuItem } from '../shared/ui/ContextMenu'

vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }))
vi.mock('../app/settings', () => import('../app/settingsForTests'))
const { api } = await import('../shared/api')
const { useSettings } = await import('../app/settings')
const { useStore } = await import('../app/store')
const { usePlayer } = await import('./player/store')
const { playlistMenu, playlistsMenu } = await import('./menus')

const song = (id: number): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: 'Glass Harbour', album: null, durationMs: 200_000, isrc: null, ids: { youtube: `video${id}` } })
const playlist = (more: Partial<LibraryPlaylist> = {}) => ({ id: 4, name: 'Road trip', source: 'youtube', sourceId: 'PLroad', custom: false, trackCount: 2, ...more }) as LibraryPlaylist
const labels = (entries: MenuItem['items']): string[] => (entries as (MenuItem | '-' | false)[]).flatMap((entry) => (entry && entry !== '-' ? [entry.label, ...labels(entry.items ?? [])] : []))
const press = (label: string, entries: MenuItem['items']) => (entries as (MenuItem | '-' | false)[]).find((entry): entry is MenuItem => !!entry && entry !== '-' && entry.label === label)?.onSelect?.()
const connected = (on: boolean) => useStore.setState((s) => ({ status: { ...s.status, youtube: { ...s.status.youtube, connected: on } } }))

beforeEach(() => {
  vi.restoreAllMocks()
  vi.spyOn(api, 'player').mockResolvedValue(undefined as never)
  vi.spyOn(api, 'playlistTracks').mockResolvedValue([song(1), song(2)])
  useStore.setState({ tracks: [song(1), song(2)], playlists: [playlist()], orders: { 4: [1, 2] }, view: { name: 'home' } })
  usePlayer.setState({ now: undefined, list: [], from: undefined, fromKind: undefined, fromId: undefined })
})

it.each(['Play', 'Shuffle play'])('%s in a playlist’s menu says which playlist it is, whatever the page', async (label) => {
  press(label, playlistMenu(playlist()))
  await vi.waitFor(() => expect(usePlayer.getState()).toMatchObject({ from: 'Road trip', fromKind: 'playlist', fromId: 4 }))
  expect(usePlayer.getState().list.map((t) => t.id)).toEqual([1, 2])
})

it('offers the account’s changes only where the account takes them', () => {
  connected(true)
  const edit = 'Edit on YouTube Music…'
  expect(labels(playlistMenu(playlist()))).toContain(edit)
  for (const other of [{ sourceId: 'LM' }, { sourceId: 'LM~1' }, { custom: true }, { source: 'spotify' as const }]) expect(labels(playlistMenu(playlist(other)))).not.toContain(edit)
  expect(labels(playlistsMenu())).toContain('New playlist on YouTube Music…')
  connected(false)
  expect(labels(playlistsMenu())).not.toContain('New playlist on YouTube Music…')
})

// Dec 2026: the phone has no sidebar, where hidden playlists are brought back.
it('a hidden playlist’s own menu shows it again', () => {
  useSettings.setState({ update: (change) => useSettings.setState((s) => ({ settings: { ...s.settings, ...change } })) } as Partial<ReturnType<typeof useSettings.getState>>)
  press('Hide playlist', playlistMenu(playlist()))
  expect(useSettings.getState().settings.hiddenPlaylists).toHaveLength(1)
  expect(labels(playlistMenu(playlist()))).not.toContain('Hide playlist')
  press('Show playlist', playlistMenu(playlist()))
  expect(useSettings.getState().settings.hiddenPlaylists).toEqual([])
})
