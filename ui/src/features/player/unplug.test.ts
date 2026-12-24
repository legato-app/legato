import { expect, it, vi } from 'vitest'

const pauseOnUnplug = vi.hoisted(() => ({ on: true }))
vi.mock('@tauri-apps/api/event', () => ({ listen: () => Promise.resolve(() => {}) }))
vi.mock('../../app/settings', () => ({ useSettings: { getState: () => ({ settings: { pauseOnUnplug: pauseOnUnplug.on } }) } }))

it('the phone’s headphones unplugged pause the song at once, unless the setting is off', async () => {
  const phone = { postMessage: vi.fn(), onmessage: null as ((e: { data: unknown }) => void) | null }
  vi.stubGlobal('window', { LegatoMedia: phone })
  const { useStore } = await import('../../app/store')
  const { usePlayer } = await import('./store')
  const { startMedia } = await import('./media')
  const notify = vi.fn(() => 0)
  useStore.setState({ notify })
  const stop = startMedia()
  const playing = { now: { title: 'Song', artist: 'Artist', trackId: 1, via: 'youtube' as const, youtubeId: 'video1' }, playing: true }
  usePlayer.setState(playing)
  phone.onmessage!({ data: 'unplugged' })
  await vi.waitFor(() => expect(usePlayer.getState().playing).toBe(false))
  expect(notify).toHaveBeenCalledTimes(1)

  pauseOnUnplug.on = false
  usePlayer.setState(playing)
  phone.onmessage!({ data: 'unplugged' })
  await new Promise((done) => setTimeout(done, 20))
  expect(usePlayer.getState().playing).toBe(true)
  stop()
  vi.unstubAllGlobals()
})
