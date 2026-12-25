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
  const { LIKED } = await import('../library/likedMusic')
  const liked = () => phone.postMessage.mock.calls.map(([text]) => JSON.parse(text as string) as { liked?: boolean }).findLast((m) => m.liked !== undefined)?.liked
  const track = { id: 1, title: 'Song', artist: 'Artist', ids: { youtube: 'video1' } } as LibraryTrack
  useStore.setState({ tracks: [track] })
  usePlayer.setState({ now: { title: 'Song', artist: 'Artist', trackId: 1, via: 'youtube', youtubeId: 'video1' }, playing: true })
  const stop = startMedia()
  await vi.dynamicImportSettled()
  expect(liked()).toBe(false)
  const { raw } = useStore.getState()
  useStore.setState({ raw: { ...raw, playlists: [{ id: 5, name: LIKED, custom: true } as LibraryPlaylist], orders: { 5: [1] } } })
  expect(liked()).toBe(true)
  useStore.setState({ raw })
  expect(liked()).toBe(false)
  stop()
  vi.unstubAllGlobals()
})
