import { expect, it, vi } from 'vitest'
import type { LibraryTrack, RoomStatus } from '../../shared/api'

const api = vi.hoisted(() => ({ roomHostNow: vi.fn(() => Promise.resolve()), roomStatus: vi.fn(), onRoom: vi.fn(() => Promise.resolve(() => {})) }))
vi.mock('../../shared/api', async (real) => ({ ...(await real<object>()), api: new Proxy(api, { get: (calls, name) => calls[name as keyof typeof calls] ?? (() => Promise.reject(new Error('no Tauri here'))) }) }))

it('the host’s song counts as playing once it is heard, and still does while it buffers midway', async () => {
  vi.stubGlobal('window', new EventTarget())
  api.roomStatus.mockResolvedValue({ role: 'host' } as RoomStatus)
  const { usePlayer } = await import('../player/store')
  const { startRooms } = await import('./rooms')
  const stop = startRooms()
  await vi.waitFor(() => expect(api.roomHostNow).toHaveBeenCalled())
  const lastPlaying = () => (api.roomHostNow.mock.lastCall as unknown as [{ playing: boolean }])[0].playing
  usePlayer.getState().playTracks([{ id: 1, added: 0, addedAt: null, title: 'Song', artist: 'Artist', album: null, durationMs: null, isrc: null, ids: { youtube: 'video1' } } as LibraryTrack], 0)
  const { onYoutube } = usePlayer.getState()
  onYoutube({ state: -1 })
  expect(lastPlaying()).toBe(false)
  onYoutube({ state: 3, time: 0 })
  expect(lastPlaying()).toBe(false)
  onYoutube({ state: 1, time: 0 })
  expect(lastPlaying()).toBe(true)
  onYoutube({ state: 1, time: 0.5 })
  api.roomHostNow.mockClear()
  onYoutube({ state: 3, time: 0.5 })
  onYoutube({ state: 1, time: 0.5 })
  expect(api.roomHostNow).not.toHaveBeenCalled()
  stop()
  vi.unstubAllGlobals()
})
