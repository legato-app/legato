import { expect, it, vi } from 'vitest'
import type { LibraryPlaylist, LibraryTrack } from '../../shared/api'

vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }))
vi.mock('../../app/settings', () => ({ useSettings: { getState: () => ({ settings: {} }) } }))

it('the lock screen’s heart follows Liked Music', async () => {
  const phone = { postMessage: vi.fn(), onmessage: null }
  vi.stubGlobal('window', { LegatoMedia: phone })
  const { useStore } = await import('../../app/store')
  const { usePlayer } = await import('./store')
  const { startMedia } = await import('./media')
  const liked = () => phone.postMessage.mock.calls.map(([text]) => JSON.parse(text as string) as { liked?: boolean }).findLast((m) => m.liked !== undefined)?.liked
  const track = { id: 1, title: 'Song', artist: 'Artist', ids: { youtube: 'video1' } } as LibraryTrack
  useStore.setState({ tracks: [track] })
  usePlayer.setState({ now: { title: 'Song', artist: 'Artist', trackId: 1, via: 'youtube', youtubeId: 'video1' }, playing: true })
  const stop = startMedia()
  await vi.dynamicImportSettled()
  expect(liked()).toBe(false)
  const { raw } = useStore.getState()
  useStore.setState({ raw: { ...raw, playlists: [{ id: 5, custom: true, likes: true } as LibraryPlaylist], orders: { 5: [1] } } })
  expect(liked()).toBe(true)
  useStore.setState({ raw })
  expect(liked()).toBe(false)
  stop()
  vi.unstubAllGlobals()
})

it('Play on a widget with nothing loaded brings the last song back, playing', async () => {
  const phone = { postMessage: vi.fn(), onmessage: null as ((e: { data: unknown }) => void) | null }
  vi.stubGlobal('window', { LegatoMedia: phone })
  const { api } = await import('../../shared/api')
  const { useStore } = await import('../../app/store')
  const { usePlayer } = await import('./store')
  const { startMedia } = await import('./media')
  vi.spyOn(api, 'loadSession').mockResolvedValue({ ids: [1], index: 0, order: [0], positionMs: 42_000, paused: true })
  const resume = vi.fn()
  useStore.setState({ tracks: [{ id: 1, title: 'Song', artist: 'Artist', ids: { youtube: 'video1' } } as LibraryTrack] })
  usePlayer.setState({ now: undefined, playing: false, resume })
  const stop = startMedia()
  phone.onmessage?.({ data: 'play' })
  await vi.dynamicImportSettled()
  expect(resume).toHaveBeenCalledWith(expect.objectContaining({ index: 0, positionMs: 42_000, paused: false }))
  stop()
  vi.unstubAllGlobals()
})
