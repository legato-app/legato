import { expect, it, vi } from 'vitest'

const listeners = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>())
const pauseOnUnplug = vi.hoisted(() => ({ on: true }))
vi.mock('@tauri-apps/api/event', () => ({ listen: (name: string, heard: (event: { payload: unknown }) => void) => (listeners.set(name, heard), Promise.resolve(() => {})) }))
vi.mock('../../app/settings', () => ({ useSettings: { getState: () => ({ settings: { pauseOnUnplug: pauseOnUnplug.on, pauseOnCall: true } }) } }))

it('a call pauses the song and its end plays it on, unless it was played, paused or unplugged meanwhile', async () => {
  vi.stubGlobal('window', {})
  const { usePlayer } = await import('./store')
  const { pauseUnplugged, startCallPause } = await import('./unplug')
  const { useStore } = await import('../../app/store')
  useStore.setState({ notify: vi.fn(() => 0) })
  startCallPause()
  const call = (on: boolean) => listeners.get('audio-call')!({ payload: on })
  const now = { title: 'Song', artist: 'Artist', trackId: 1, via: 'youtube' as const, youtubeId: 'video1' }
  const play = () => usePlayer.setState((s) => ({ now, playing: true, playId: s.playId + 1 }))
  play()
  call(true)
  expect(usePlayer.getState().playing).toBe(false)
  call(false)
  expect(usePlayer.getState().playing).toBe(true)

  // Played, then paused by hand, during the call.
  call(true)
  usePlayer.getState().toggle()
  usePlayer.getState().toggle()
  call(false)
  expect(usePlayer.getState().playing).toBe(false)

  play()
  call(true)
  pauseUnplugged()
  call(false)
  expect(usePlayer.getState().playing).toBe(false)
  vi.unstubAllGlobals()
})

it('the phone is asked for its sound as a song of our engine plays, and given it back', async () => {
  const phone = { postMessage: vi.fn<(text: string) => void>(), onmessage: null as ((e: { data: unknown }) => void) | null }
  vi.stubGlobal('window', { LegatoMedia: phone })
  const { usePlayer } = await import('./store')
  const { startMedia } = await import('./media')
  const { useCasting } = await import('./casting')
  usePlayer.setState({ now: undefined, playing: false, awaitedId: -1, callId: -1 })
  const stop = startMedia()
  /** The words sent of it since the last look. */
  const sounds = async () => (await Promise.resolve(), phone.postMessage.mock.calls.splice(0).flatMap(([text]) => (JSON.parse(text) as { sound?: string }).sound ?? []))
  const sound = async () => (await sounds()).at(-1)
  const local = { title: 'File', artist: 'Artist', trackId: 1, via: 'local' as const, path: '/music/1.flac' }
  usePlayer.setState((s) => ({ now: local, playing: true, playId: s.playId + 1 }))
  expect(await sound()).toBe('play')

  phone.onmessage!({ data: 'sound:away' })
  await vi.waitFor(() => expect(usePlayer.getState().playing).toBe(false))
  // Never given back meanwhile: Android would not say when the call ends.
  expect(new Set(await sounds())).toEqual(new Set(['keep']))
  phone.onmessage!({ data: 'pause' })
  expect(await sound()).toBe('')

  // A video comes next: ours is given back before its player asks.
  usePlayer.setState({ playing: true })
  expect(await sound()).toBe('play')
  usePlayer.setState((s) => ({ now: { title: 'Song', artist: 'Artist', trackId: 2, via: 'youtube', youtubeId: 'video1' }, playId: s.playId + 1 }))
  expect(await sound()).toBe('')

  // On a speaker, the phone itself is silent.
  useCasting.setState({ device: { id: 'speaker' } as never })
  usePlayer.setState((s) => ({ now: local, playId: s.playId + 1 }))
  expect(await sound()).toBe('')
  useCasting.setState({ device: null })
  stop()
  vi.unstubAllGlobals()
})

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
