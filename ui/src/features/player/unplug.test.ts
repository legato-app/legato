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

it('Play pressed during a phone’s call waits for its end, says so on every button, and a second press takes it back', async () => {
  const phone = { postMessage: vi.fn<(text: string) => void>(), onmessage: null as ((e: { data: unknown }) => void) | null }
  vi.stubGlobal('window', { LegatoMedia: phone })
  const { playButton, usePlayer } = await import('./store')
  const { startMedia } = await import('./media')
  const p = () => usePlayer.getState()
  let late = 0
  const start = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => start + late)
  usePlayer.setState((s) => ({ now: { title: 'File', artist: 'Artist', trackId: 1, via: 'local' as const, path: '/music/1.flac' }, playing: true, playId: s.playId + 1, awaitedId: -1, callId: -1, callAsked: false }))
  const stop = startMedia()
  const says = async (data: string) => {
    phone.onmessage!({ data })
    await new Promise((done) => setTimeout(done, 5))
  }
  /** The notification and the widgets: what they show, once the page has said it. */
  const shown = () => phone.postMessage.mock.calls.map(([text]) => JSON.parse(text)).findLast((said) => 'title' in said)
  const [play, waiting] = [{ label: 'Play', pauses: false }, { label: 'Plays after the call', pauses: true }]

  // The call's own pause: Play, as ever.
  await says('sound:away')
  expect(playButton(p())).toEqual(play)
  expect(shown()).toMatchObject({ playing: false, loading: false, sound: 'keep' })
  late = 1_500
  await says('play')
  expect(p().playing).toBe(true)
  await says('sound:later')
  expect(playButton(p())).toEqual(waiting)
  expect(shown()).toMatchObject({ artist: 'Artist', waiting: 'Plays after the call', playing: false, loading: true, sound: 'keep' })
  // Asked again (a headset's Play, a voice command): still waiting.
  await says('play')
  p().setPlaying(true)
  expect(playButton(p())).toEqual(waiting)
  await says('sound:back')
  expect(p().playing).toBe(true)
  expect(shown()).toMatchObject({ playing: true })
  expect(shown()).not.toHaveProperty('waiting')

  // Taken back by the app's button, then by the notification's: Android's sound is given back, the end starts nothing.
  for (const takeBack of [async () => p().toggle(), () => says('pause')]) {
    p().setPlaying(true)
    await says('sound:later')
    await takeBack()
    await says('')
    expect(playButton(p())).toEqual(play)
    expect(shown()).toMatchObject({ loading: false, sound: '' })
    expect(shown()).not.toHaveProperty('waiting')
    await says('sound:back')
    expect(p().playing).toBe(false)
  }
  stop()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('a call longer than the phone’s service stays: the song no longer says it plays after it', async () => {
  const phone = { postMessage: vi.fn(), onmessage: null as ((e: { data: unknown }) => void) | null }
  vi.stubGlobal('window', { LegatoMedia: phone })
  const { playButton, usePlayer } = await import('./store')
  const { startMedia } = await import('./media')
  const { phoneSound } = await import('./unplug')
  usePlayer.setState((s) => ({ now: { title: 'File', artist: 'Artist', trackId: 1, via: 'local' as const, path: '/music/1.flac' }, playing: true, playId: s.playId + 1, awaitedId: -1, callId: -1, callAsked: false }))
  const stop = startMedia()
  phoneSound('later')
  expect(playButton(usePlayer.getState()).pauses).toBe(true)
  phone.onmessage!({ data: 'stopped' })
  expect(playButton(usePlayer.getState())).toEqual({ label: 'Play', pauses: false })
  stop()
  vi.unstubAllGlobals()
})

it('Play pressed just as a phone’s call pauses the song was a Pause; a short call plays on by itself', async () => {
  const { usePlayer } = await import('./store')
  const { phoneSound } = await import('./unplug')
  const p = () => usePlayer.getState()
  let late = 0
  const start = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => start + late)
  usePlayer.setState({ playing: true })
  phoneSound('away')
  late = 400
  p().toggle()
  phoneSound('back')
  expect(p().playing).toBe(false)

  p().setPlaying(true)
  phoneSound('away')
  phoneSound('back')
  expect(p().playing).toBe(true)

  // Not a press: a listening room's host, an alarm.
  phoneSound('away')
  p().setPlaying(true)
  expect(p().playing).toBe(true)
  vi.restoreAllMocks()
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
