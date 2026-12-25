import { beforeEach, expect, it, vi } from 'vitest'
import type { LibraryPlaylist, LibraryTrack } from '../shared/api'
import type { MenuItem } from '../shared/ui/ContextMenu'

vi.stubGlobal('window', Object.assign(new EventTarget(), { matchMedia: () => new EventTarget() }))
vi.mock('../app/settings', () => import('../app/settingsForTests'))
const platform = vi.hoisted(() => ({ phoneApp: false }))
vi.mock('../shared/platform', async (original) => ({
  ...(await original<object>()),
  get phoneApp() {
    return platform.phoneApp
  },
}))
const { api } = await import('../shared/api')
const { useSettings } = await import('../app/settings')
const { useStore } = await import('../app/store')
const { usePlayer } = await import('./player/store')
const { playlistMenu, playlistsMenu, trackMenu } = await import('./menus')

const song = (id: number): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: 'Glass Harbour', album: null, durationMs: 200_000, isrc: null, ids: { youtube: `video${id}` } })
const playlist = (more: Partial<LibraryPlaylist> = {}) => ({ id: 4, name: 'Road trip', source: 'youtube', sourceId: 'PLroad', custom: false, trackCount: 2, ...more }) as LibraryPlaylist
const labels = (entries: MenuItem['items']): string[] => (entries as (MenuItem | '-' | false)[]).flatMap((entry) => (entry && entry !== '-' ? [entry.label, ...labels(entry.items ?? [])] : []))
const press = (label: string, entries: MenuItem['items']) => (entries as (MenuItem | '-' | false)[]).find((entry): entry is MenuItem => !!entry && entry !== '-' && entry.label === label)?.onSelect?.()
const connected = (on: boolean) => useStore.setState((s) => ({ status: { ...s.status, youtube: { ...s.status.youtube, connected: on } } }))

beforeEach(() => {
  platform.phoneApp = false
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

// Dec 2026: a finger's drag scrolls Up next, and a screen reader has none: the row's menu moves it, a song outside the library too.
it('on a phone, a song of Up next moves by its menu, in the order it plays', () => {
  const [one, two, away] = [song(1), song(2), { ...song(3), id: -3 }]
  const list = [one, two, away]
  usePlayer.setState({ list, order: [2, 0, 1], index: 2, added: [], arranged: [] })
  const menu = (queueIndex: number) => trackMenu(list[queueIndex], { list, index: queueIndex, queueIndex })
  expect(labels(menu(1))).not.toContain('Move up')
  platform.phoneApp = true
  press('Move up', menu(1))
  expect(usePlayer.getState().order).toEqual([2, 1, 0])
  press('Move down', menu(2))
  expect(usePlayer.getState().order).toEqual([1, 2, 0])
  const closed = (queueIndex: number) => (menu(queueIndex) as (MenuItem | '-' | false)[]).flatMap((entry) => (entry && entry !== '-' && entry.label.startsWith('Move ') && entry.disabled ? [entry.label] : []))
  expect([closed(1), closed(2), closed(0)]).toEqual([['Move up'], [], ['Move down']])
  expect(labels(trackMenu(one, { list }))).not.toContain('Move up')
})
