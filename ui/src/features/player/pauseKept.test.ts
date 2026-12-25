import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { api, type LibraryTrack, type PlayerStatus } from '../../shared/api'
import { countInPlay } from './countIn'
import { lastRun } from './engineForTests'
import { NO_FADE } from './fade'
import { startMedia } from './media'
import { startSleep, stopSleep } from './sleep'
import { bindFrame, paused, usePlayer } from './store'
import { pauseUnplugged, phoneSound, startCallPause } from './unplug'

// A pause holds until Play is pressed, whatever YouTube or the queue does meanwhile; a Play is never lost either.
const heard = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>())
vi.mock('@tauri-apps/api/event', () => ({ listen: (name: string, told: (event: { payload: unknown }) => void) => (heard.set(name, told), Promise.resolve(() => {})) }))
vi.mock('./metronome', async (real) => ({ ...(await real<object>()), clickAt: () => {} }))
vi.mock('../../app/settings', () => ({ useSettings: { getState: () => ({ settings: { pauseOnCall: true, pauseOnUnplug: true } }) } }))

const song = (id: number, ids: LibraryTrack['ids'] = { youtube: `video${id}` }): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: 'Artist', album: null, durationMs: null, isrc: null, ids })
const file = (id: number) => song(id, { local: `C:/music/${id}.flac` })
const player = usePlayer.getState
const says = (update: Parameters<ReturnType<typeof player>['onYoutube']>[0]) => player().onYoutube(update)
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms)
const press = (key: string) => heard.get('media-key')!({ payload: key })

const toEmbed = vi.fn<(message: string) => void>()
const embed = { contentWindow: { postMessage: toEmbed } } as unknown as HTMLIFrameElement
/** Play and pause sent to the embed since the last look. */
const asked = () => toEmbed.mock.calls.splice(0).map(([message]) => JSON.parse(message).func as string).filter((name) => name === 'playVideo' || name === 'pauseVideo')

/** The Rust engine: plays or not. */
const engine = { path: null as string | null, paused: true }
const engineSays = (ended = false) => player().onLocal({ run: lastRun(), path: engine.path, positionMs: 1_000, durationMs: 200_000, paused: engine.paused, upcoming: [], error: null, refused: [], ended, trimEndMs: null } as PlayerStatus)

let stop: () => void
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('navigator', { onLine: true })
  vi.spyOn(api, 'alternativeVideos').mockResolvedValue([])
  vi.spyOn(api, 'player').mockImplementation((command) => {
    if (command.type === 'play') Object.assign(engine, { path: command.paths[0], paused: false })
    else if (command.type === 'toggle') engine.paused = !engine.paused
    else if (command.type === 'stop') Object.assign(engine, { path: null, paused: true })
    return Promise.resolve(undefined as never)
  })
  useStore.setState({ notify: vi.fn(() => 0), dismissToast: vi.fn(), tracks: [], notFound: [] })
  usePlayer.setState({ now: undefined, tail: null, playing: false, hold: false, repeat: 'off', shuffle: false, skipLong: 0, fade: NO_FADE })
  bindFrame(embed)
  toEmbed.mockClear()
  stop = startMedia()
})
afterEach(() => {
  stop()
  stopSleep()
  bindFrame(null)
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

/** Song 1 of the queue, a minute in. */
function playing(...queue: LibraryTrack[]) {
  player().playTracks(queue.length ? queue : [song(1), song(2)], 0)
  says({ state: 1, time: 0 })
  says({ state: 1, time: 60 })
  asked()
}

describe('a video that plays later than its pause, however late, is paused again', () => {
  const pauses: [string, () => void][] = [
    ['the button', () => player().toggle()],
    ['a pause key', () => press('pause')],
    ['the phone remote', () => press('toggle')],
    ['headphones unplugged', () => player().pauseNow()],
  ]

  it.each(pauses)('paused while it loads: %s', async (_way, pause) => {
    player().playTracks([song(1)], 0)
    says({ state: -1 })
    pause()
    await wait(9_000)
    asked()
    for (const time of [0, 0.2, 1.2]) says({ state: 1, time })
    expect(player().playing).toBe(false)
    expect(asked()).toEqual(['pauseVideo', 'pauseVideo', 'pauseVideo'])
    says({ state: 2, time: 1.3 })
    player().toggle()
    says({ state: 1, time: 1.4 })
    expect(player().playing).toBe(true)
  })

  it.each(pauses)('paused while it waits for data midway: %s', async (_way, pause) => {
    playing()
    says({ state: 3, time: 61 })
    pause()
    await wait(9_000)
    says({ state: 1, time: 61 })
    expect(player().playing).toBe(false)
  })

  it('paused during an overlap, before the next song has its embed: both stay quiet', async () => {
    usePlayer.setState({ fade: { ...NO_FADE, out: 8, in: 8 } })
    player().playTracks([song(1), song(2)], 0)
    says({ state: 1, time: 1, duration: 200 })
    says({ time: 193 })
    expect(player()).toMatchObject({ now: { youtubeId: 'video2' }, tail: { videoId: 'video1', done: false } })
    player().toggle()
    expect(player().tail).toMatchObject({ done: true })
    bindFrame(embed)
    await wait(9_000)
    says({ state: 1, time: 0 })
    expect(player().playing).toBe(false)
    expect(asked()).toEqual(['pauseVideo'])
  })

  it('paused on the video itself during an overlap: the song that fades out stops too', () => {
    usePlayer.setState({ fade: { ...NO_FADE, out: 8, in: 8 } })
    player().playTracks([song(1), song(2)], 0)
    says({ state: 1, time: 1, duration: 200 })
    says({ time: 193 })
    says({ state: 1, time: 0 })
    says({ state: 2, time: 1 })
    expect(player()).toMatchObject({ playing: false, tail: { videoId: 'video1', done: true } })
  })

  it('Next right after a pause, in the first seconds of a song: its embed starts, whatever the last one still says', () => {
    player().playTracks([song(1), song(2)], 0)
    says({ state: 1, time: 1 })
    player().toggle()
    player().step(1)
    says({ state: 2, time: 1 })
    // What PlayerBar asks as it gives the embed its video.
    expect(paused()).toBe(false)
  })

  it('paused on its own controls, then the network goes: its return starts nothing', () => {
    playing()
    says({ state: 2, time: 61 })
    vi.stubGlobal('navigator', { onLine: false })
    says({ error: 5 })
    vi.stubGlobal('navigator', { onLine: true })
    window.dispatchEvent(new Event('online'))
    expect(player().playing).toBe(false)
  })

  it('once YouTube said it is paused, a play from its own controls counts', async () => {
    playing()
    player().toggle()
    says({ state: 2, time: 61 })
    // Pressed again, a pause key or the sleep timer's end: it rests already.
    player().pauseNow()
    await wait(9_000)
    says({ state: 1, time: 61 })
    expect(player().playing).toBe(true)
  })
})

describe('a song restored paused', () => {
  beforeEach(() => {
    player().resume({ list: [song(1)], index: 0, order: [0], shuffle: false, repeat: 'off', positionMs: 30_000, paused: true })
    says({ state: 5, time: 30 })
  })

  it('plays from YouTube’s own controls', () => {
    says({ state: 1, time: 30 })
    expect(player()).toMatchObject({ playing: true, hold: false })
    expect(asked()).toEqual([])
  })

  it('stays paused when it is sent elsewhere: YouTube starts a cued video then', () => {
    player().seek(90_000)
    says({ state: 1, time: 90 })
    expect(player().playing).toBe(false)
  })
})

describe('while a pause fades out', () => {
  beforeEach(() => usePlayer.setState({ fade: { ...NO_FADE, pause: 500 } }))

  it('Play goes on with a file: the engine was not paused yet', async () => {
    player().playTracks([file(1)], 0)
    await wait()
    engineSays()
    player().toggle()
    await wait(200)
    // Its report meanwhile: still heard, and paused all the same.
    engineSays()
    expect(player().playing).toBe(false)
    player().toggle()
    await wait(1_000)
    engineSays()
    expect(engine.paused).toBe(false)
    expect(player().playing).toBe(true)
  })

  it('Play goes on with a video that says it plays', async () => {
    playing()
    player().toggle()
    await wait(200)
    says({ state: 1, time: 60.2 })
    player().toggle()
    await wait(1_000)
    expect(asked()).toEqual([])
    expect(player().playing).toBe(true)
  })

  it('Next plays the next song: the pause was the last one’s', async () => {
    playing()
    player().toggle()
    await wait(200)
    player().step(1)
    // The embed it was cued in, bound as PlayerBar swaps the two.
    bindFrame(embed)
    asked()
    await wait(1_000)
    expect(asked()).toEqual([])
    expect(player()).toMatchObject({ playing: true, now: { youtubeId: 'video2' } })
  })

  it('headphones unplugged pause at once', async () => {
    playing()
    player().toggle()
    await wait(100)
    player().pauseNow()
    expect(asked()).toEqual(['pauseVideo'])
  })
})

describe('two presses in a row, on a file', () => {
  /** The engine's word of before the last press, late. */
  const late = (paused: boolean) => player().onLocal({ run: lastRun(), path: engine.path, positionMs: 1_000, durationMs: 200_000, paused, upcoming: [], error: null, refused: [], ended: false, trimEndMs: null } as PlayerStatus)
  const fileOn = async (...queue: LibraryTrack[]) => {
    player().playTracks(queue, 0)
    await wait()
    engineSays()
  }

  it('Pause then Play, a late word between them: it plays, and so does the song after it', async () => {
    await fileOn(file(1), song(2))
    player().toggle()
    late(false)
    expect(player().playing).toBe(false)
    player().toggle()
    engineSays()
    expect(engine.paused).toBe(false)
    expect(player().playing).toBe(true)
    engineSays(true)
    expect(player()).toMatchObject({ playing: true, now: { youtubeId: 'video2' } })
  })

  it('Pause then a pause key, a late word between them: still paused', async () => {
    await fileOn(file(1))
    player().toggle()
    late(false)
    press('pause')
    pauseUnplugged()
    expect(engine.paused).toBe(true)
  })

  it('Pause just before its early end, the last of the queue: the silence after it does not play', async () => {
    await fileOn(file(1))
    usePlayer.setState({ skipSilence: true })
    player().toggle()
    player().onLocal({ run: lastRun(), path: engine.path, positionMs: 100_000, durationMs: 200_000, paused: false, upcoming: [], error: null, refused: [], ended: false, trimEndMs: 90_000 } as PlayerStatus)
    usePlayer.setState({ skipSilence: false })
    expect(engine.paused).toBe(true)
  })

  it('dropped files, Next while the pause fades or after it: the next one plays', async () => {
    usePlayer.setState({ fade: { ...NO_FADE, pause: 500 } })
    const next = vi.mocked(api.player).getMockImplementation()!
    vi.mocked(api.player).mockImplementation((command) => (command.type === 'next' && Object.assign(engine, { path: 'C:/b.flac', paused: false }), next(command)))
    for (const pause of [200, 2_000]) {
      player().playFiles(['C:/a.flac', 'C:/b.flac'])
      engineSays()
      usePlayer.setState({ upcoming: ['C:/b.flac'] })
      player().toggle()
      await wait(pause)
      player().step(1)
      await wait(1_000)
      engineSays()
      expect(engine.paused).toBe(false)
      expect(player()).toMatchObject({ playing: true, now: { path: 'C:/b.flac' } })
    }
  })

  it('Pause as the first song of all is still measured, then Play: both are heard', async () => {
    vi.spyOn(api, 'localPrepare').mockReturnValue(new Promise(() => {}))
    for (const presses of [1, 2]) {
      usePlayer.setState({ now: undefined, playing: false, normalise: true })
      Object.assign(engine, { path: null, paused: true })
      player().playTracks([file(1)], 0)
      for (let press = 0; press < presses; press++) player().toggle()
      await wait(1_000)
      engineSays()
      expect(engine.paused).toBe(presses === 1)
      expect(player().playing).toBe(presses === 2)
    }
    usePlayer.setState({ normalise: false })
  })

  it('Next then Pause, from a file that was paused: neither is heard', async () => {
    await fileOn(file(1), file(2))
    player().toggle()
    engineSays()
    usePlayer.setState({ normalise: true })
    // Its loudness takes a while to be known.
    vi.spyOn(api, 'localPrepare').mockReturnValue(new Promise(() => {}))
    player().step(1)
    await wait(100)
    player().toggle()
    expect(engine).toEqual({ path: 'C:/music/1.flac', paused: true })
    await wait(1_000)
    expect(engine).toEqual({ path: 'C:/music/2.flac', paused: true })
    usePlayer.setState({ normalise: false })
  })
})

describe('a song that ends as it is paused', () => {
  it('a video: the next one waits', () => {
    playing()
    player().toggle()
    says({ state: 0 })
    expect(player()).toMatchObject({ playing: false, hold: true, now: { youtubeId: 'video2' } })
  })

  it('a file, while the pause fades: the next song waits', async () => {
    usePlayer.setState({ fade: { ...NO_FADE, pause: 500 } })
    player().playTracks([file(1), song(2)], 0)
    await wait()
    engineSays()
    player().toggle()
    Object.assign(engine, { path: null, paused: true })
    engineSays(true)
    await wait(1_000)
    expect(player()).toMatchObject({ playing: false, hold: true, now: { youtubeId: 'video2' } })
  })

  it('the last of the queue, or one played over again (Repeat one)', () => {
    playing(song(1))
    player().toggle()
    says({ state: 0 })
    expect(player()).toMatchObject({ playing: false, now: { youtubeId: 'video1' } })
    playing()
    usePlayer.setState({ repeat: 'one' })
    player().toggle()
    says({ state: 0 })
    expect(player()).toMatchObject({ playing: false, hold: true, now: { youtubeId: 'video1' } })
  })

  it('a song too long, known as such once paused: the next one waits', () => {
    usePlayer.setState({ skipLong: 10 })
    playing(song(1), song(2), song(3))
    says({ state: 0 })
    player().toggle()
    says({ state: 3, time: 0, duration: 3_600 })
    expect(player()).toMatchObject({ playing: false, now: { youtubeId: 'video3' } })
  })
})

it('headphones unplugged as a file starts, before the engine said it plays: it is paused', async () => {
  Object.assign(engine, { path: null, paused: true })
  engineSays()
  player().playTracks([file(1)], 0)
  await wait()
  expect(engine.paused).toBe(false)
  player().pauseNow()
  expect(engine.paused).toBe(true)
  engineSays()
  expect(player().playing).toBe(false)
})

it('the sleep timer stops the music at its end, even paused and played again as it fades', async () => {
  usePlayer.setState({ fade: { ...NO_FADE, pause: 500 } })
  playing()
  startSleep(15)
  await wait(13 * 60_000)
  player().toggle()
  await wait(1_000)
  player().toggle()
  expect(player().playing).toBe(true)
  await wait(2 * 60_000)
  expect(player().playing).toBe(false)
})

describe('Android’s sound taken from a song of our engine', () => {
  const pressed: [string, () => void][] = [
    ['a pause in the app, the notification or the lock screen', () => press('pause')],
    ['headphones unplugged', () => pauseUnplugged()],
    ['Play in its first second, meant as Pause,', () => player().toggle()],
    ['another player started for good', () => phoneSound('lost')],
  ]
  /** A file plays, a second in. */
  async function filePlays() {
    player().playTracks([file(1), file(2)], 0)
    await wait(1_000)
    engineSays()
    expect(player().playing).toBe(true)
  }
  const loudness = () => vi.mocked(api.player).mock.calls.flatMap(([command]) => (command.type === 'volume' ? [command.value] : [])).at(-1)

  it('for a call: paused, then it plays on', async () => {
    await filePlays()
    phoneSound('away')
    expect(player().playing).toBe(false)
    expect(engine.paused).toBe(true)
    phoneSound('back')
    expect(player().playing).toBe(true)
    expect(engine.paused).toBe(false)
  })

  it.each(pressed)('%s during the call: it stays paused after it', async (_way, press) => {
    await filePlays()
    phoneSound('away')
    press()
    phoneSound('back')
    expect(player().playing).toBe(false)
    expect(engine.paused).toBe(true)
  })

  it.each(pressed)('%s as the call’s pause still fades: it stays paused after it', async (_way, press) => {
    usePlayer.setState({ fade: { ...NO_FADE, pause: 500 } })
    await filePlays()
    phoneSound('away')
    await wait(100)
    press()
    await wait(1_000)
    phoneSound('back')
    await wait(1_000)
    expect(player().playing).toBe(false)
    expect(engine.paused).toBe(true)
  })

  it('a song paused before the call stays paused', async () => {
    await filePlays()
    player().toggle()
    phoneSound('away')
    phoneSound('back')
    expect(player().playing).toBe(false)
  })

  it('for good: paused, and stays so', async () => {
    await filePlays()
    phoneSound('lost')
    phoneSound('back')
    expect(player().playing).toBe(false)
    expect(engine.paused).toBe(true)
  })

  it('a voice over it: lower, then as loud as before', async () => {
    await filePlays()
    const before = loudness()!
    phoneSound('low')
    expect(player().playing).toBe(true)
    expect(loudness()).toBeCloseTo(before * 0.2)
    phoneSound('back')
    expect(loudness()).toBe(before)
  })

  it('a video goes on: its own player hears Android', () => {
    playing()
    for (const said of ['away', 'low', 'lost']) phoneSound(said)
    expect(player().playing).toBe(true)
    expect(asked()).toEqual([])
    phoneSound('back')
  })
})

describe('a pause of the app’s own, its end awaited', () => {
  const calledOff: [string, () => void][] = [
    ['Stop or a pause key', () => press('stop')],
    ['headphones unplugged', () => pauseUnplugged()],
    ['Play, then Pause', () => (player().toggle(), player().toggle())],
  ]

  it.each(calledOff)('a call: %s meanwhile, its end starts nothing', (_way, pressed) => {
    startCallPause()
    playing()
    heard.get('audio-call')!({ payload: true })
    pressed()
    heard.get('audio-call')!({ payload: false })
    expect(player().playing).toBe(false)
  })

  it('a call as the song ends: the next one plays once it is over', () => {
    startCallPause()
    playing()
    heard.get('audio-call')!({ payload: true })
    says({ state: 0 })
    expect(player()).toMatchObject({ playing: false, now: { youtubeId: 'video2' } })
    heard.get('audio-call')!({ payload: false })
    expect(player().playing).toBe(true)
  })

  it.each([...calledOff, ['nothing pressed', () => {}] as const])('a count-in: %s', async (way, pressed) => {
    vi.stubGlobal('AudioContext', class { currentTime = 0; resume = async () => {}; close = async () => {} })
    playing()
    await countInPlay(120)
    expect(player().playing).toBe(false)
    pressed()
    await wait(3_000)
    expect(player().playing).toBe(way === 'nothing pressed')
  })
})
