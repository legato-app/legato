import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import type { LibraryTrack, RoomStatus } from '../../shared/api'
import { useRoom } from '../rooms/room'
import { useCasting } from './casting'
import { NO_FADE } from './fade'
import { startMedia } from './media'
import { holdControls, onQueueEnd, onSongEnd, stopAfterSong, usePlayer } from './store'
import { startCallPause } from './unplug'

// What Rust is told (`media_update`): the page is suspended in the tray only once music is not wanted (background.rs).
const heard = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>())
const api = vi.hoisted(() => ({ mediaUpdate: vi.fn(), findNow: vi.fn(), alternativeVideos: vi.fn(), diagLog: vi.fn(), player: vi.fn(), playPreview: vi.fn(), localPrepare: vi.fn() }))
vi.mock('@tauri-apps/api/event', () => ({ listen: (name: string, told: (event: { payload: unknown }) => void) => (heard.set(name, told), Promise.resolve(() => {})) }))
vi.mock('../../app/settings', () => ({ useSettings: { getState: () => ({ settings: { pauseOnCall: true } }) } }))
vi.mock('../../shared/api', async (real) => ({ ...(await real<object>()), api: new Proxy(api, { get: (calls, name) => calls[name as keyof typeof calls] ?? (() => Promise.reject(new Error('no Tauri here'))) }) }))

const song = (id: number, ids: LibraryTrack['ids'] = { youtube: `video${id}` }): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: 'Artist', album: null, durationMs: null, isrc: null, ids })
/** A song to look up on YouTube: another id each time, what was looked up is remembered for the session. */
let lastId = 100
const unfound = () => song(++lastId, {})
/** The lookup's answer gives the row its video. */
const foundThen = (t: LibraryTrack) => useStore.setState({ refreshChanged: () => Promise.resolve(useStore.setState({ tracks: [{ ...t, ids: { youtube: 'found' } }] })) })
const told = () => api.mediaUpdate.mock.calls.map(([, , , wanted]) => wanted as boolean)
const lastTold = () => told().at(-1)
const press = (key: string) => heard.get('media-key')!({ payload: key })
const call = (on: boolean) => heard.get('audio-call')!({ payload: on })
const sent = () => api.player.mock.calls.map(([command]) => (command as { type: string }).type)
/** An answer that comes when told to. */
function later<Answer>() {
  let answer!: (value: Answer) => void
  return { promise: new Promise<Answer>((done) => (answer = done)), answer: (value: Answer) => (answer(value), wait()) }
}
const player = () => usePlayer.getState()
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

let stop: () => void
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('navigator', { onLine: true })
  for (const call of Object.values(api)) call.mockReset().mockResolvedValue(undefined)
  api.alternativeVideos.mockResolvedValue([])
  useStore.setState({ notify: vi.fn(() => 0), dismissToast: vi.fn(), refreshChanged: vi.fn(() => Promise.resolve()), tracks: [], notFound: [] })
  usePlayer.setState({ repeat: 'off', shuffle: false, fade: NO_FADE, skipSilence: false })
  stop = startMedia()
})
afterEach(() => {
  stop()
  onQueueEnd(() => Promise.resolve(false))
  onSongEnd(null)
  useRoom.setState({ status: null, own: false })
  useCasting.setState({ device: null })
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** The first of two songs, heard for a minute. */
function playing(next = song(2)) {
  player().playTracks([song(1), next], 0)
  player().onYoutube({ state: 1, time: 0 })
  player().onYoutube({ state: 1, time: 60 })
  api.mediaUpdate.mockClear()
}

describe('music is wanted', () => {
  it('through a song that ends and the next one that loads, however long it takes', () => {
    playing()
    player().onYoutube({ state: 0 })
    // The old video's last word, then the new one's silence.
    player().onYoutube({ state: 2 })
    player().onYoutube({ state: -1 })
    expect(player()).toMatchObject({ playing: true, now: { youtubeId: 'video2' } })
    expect(player().bufferingId).toBe(player().playId)
    expect(lastTold()).toBe(true)
    player().onYoutube({ state: 3, time: 0 })
    expect(lastTold()).toBe(true)
    // Not "playing" for the media panel meanwhile.
    expect(api.mediaUpdate.mock.lastCall?.[0]).toMatchObject({ playing: false, asked: true })
    player().onYoutube({ state: 1, time: 0 })
    expect(api.mediaUpdate.mock.lastCall?.[0]).toMatchObject({ playing: true, asked: true })
  })

  it('while the network is gone, before a song and in the middle of one', async () => {
    playing()
    vi.stubGlobal('navigator', { onLine: false })
    player().onYoutube({ state: 3, time: 61 })
    await wait(6_000)
    expect(player().playing).toBe(false)
    expect(lastTold()).toBe(true)
    vi.stubGlobal('navigator', { onLine: true })
    window.dispatchEvent(new Event('online'))
    expect(player().playing).toBe(true)
    player().toggle()
    expect(lastTold()).toBe(false)

    playing()
    vi.stubGlobal('navigator', { onLine: false })
    player().onYoutube({ error: 5 })
    expect(player().playing).toBe(false)
    expect(lastTold()).toBe(true)
  })

  it('while the next song is looked up, and while similar songs are asked for', async () => {
    let answer: (found: boolean) => void = () => {}
    api.findNow.mockReturnValue(new Promise<boolean>((done) => (answer = done)))
    playing(unfound())
    player().onYoutube({ state: 0 })
    player().onYoutube({ state: 2 })
    expect(lastTold()).toBe(true)
    let similar: (found: boolean) => void = () => {}
    onQueueEnd(() => new Promise<boolean>((done) => (similar = done)))
    answer(false)
    await wait()
    expect(lastTold()).toBe(true)
    similar(false)
    await wait()
    expect(lastTold()).toBe(false)
  })

  it('in the tray, the queue over and similar songs still asked for: they play once they come', async () => {
    let similar: () => void = () => {}
    onQueueEnd(() => new Promise<void>((done) => (similar = done)))
    playing()
    player().step(1)
    player().onYoutube({ state: 1, time: 0 })
    player().onYoutube({ state: 0 })
    player().onYoutube({ state: 2 })
    // Under a minute: the log says a longer wait once, for the test below.
    await wait(50_000)
    expect(lastTold()).toBe(true)
    player().enqueue([song(3)], false, false)
    similar()
    await wait()
    expect(player()).toMatchObject({ playing: true, now: { youtubeId: 'video3' } })
    expect(lastTold()).toBe(true)
  })

  it('mid-song, though the player then says an error: it starts again with the network', async () => {
    playing()
    vi.stubGlobal('navigator', { onLine: false })
    player().onYoutube({ state: 3, time: 61 })
    await wait(6_000)
    player().onYoutube({ error: 5 })
    expect(lastTold()).toBe(true)
    vi.stubGlobal('navigator', { onLine: true })
    window.dispatchEvent(new Event('online'))
    expect(player().playing).toBe(true)
    expect(lastTold()).toBe(true)
  })

  it('by a listener whose room has played nothing yet', () => {
    usePlayer.setState({ now: undefined, playing: false })
    useRoom.setState({ status: { role: 'listener' } as RoomStatus })
    expect(api.mediaUpdate.mock.lastCall?.[0]).toBeNull()
    expect(lastTold()).toBe(true)
  })

  it('during a call that paused it, unless it was stopped meanwhile', () => {
    playing()
    player().toggle()
    usePlayer.setState((s) => ({ callId: s.playId }))
    expect(lastTold()).toBe(true)
    player().pauseNow()
    expect(lastTold()).toBe(false)
  })

  it('by a listening room between the host’s songs, and by a speaker that follows the queue', () => {
    playing()
    player().pauseNow()
    expect(lastTold()).toBe(false)
    useRoom.setState({ status: { role: 'listener' } as RoomStatus })
    expect(lastTold()).toBe(true)
    useRoom.setState({ own: true })
    expect(lastTold()).toBe(false)
    useCasting.setState({ device: { id: 'a', name: 'Speaker' } })
    expect(lastTold()).toBe(true)
    useCasting.setState({ device: null })
    expect(lastTold()).toBe(false)
  })
})

it('the last video’s “paused”, said as the next one loads, does not stop the check that loads a silent one again', async () => {
  playing()
  player().onYoutube({ state: 0 })
  player().onYoutube({ state: 2 })
  await wait(6_000)
  expect(api.diagLog.mock.calls.map(([, , message]) => message as string)).toContain('youtube: the video never started, loading it again')
})

it('a long wait is said in the log, once, with what it waits for', async () => {
  const waits = () => api.diagLog.mock.calls.map(([, , message]) => message as string).filter((message) => message.includes('waited'))
  // Looked up and never answered: no video is loading.
  api.findNow.mockReturnValue(new Promise(() => {}))
  playing(unfound())
  await wait(60_000)
  expect(waits()).toEqual([])
  player().onYoutube({ state: 0 })
  await wait(59_000)
  expect(waits()).toEqual([])
  await wait(60_000)
  expect(waits()).toEqual(['the music has waited over a minute for the next song, and no song is loading'])
  // Then a video that never gets its data.
  playing()
  await wait(60_000)
  player().onYoutube({ state: 3, time: 61 })
  await wait(60_000)
  expect(waits().at(-1)).toBe('the music has waited over a minute for a video that is loading')
})

describe('music is not wanted', () => {
  it('once paused, here or by the player’s own button', () => {
    playing()
    player().toggle()
    expect(lastTold()).toBe(false)
    playing()
    player().onYoutube({ state: 2, time: 61 })
    expect(lastTold()).toBe(false)
  })

  it('paused while the song loads, or restored paused', () => {
    playing()
    player().onYoutube({ state: 0 })
    player().onYoutube({ state: -1 })
    player().toggle()
    player().onYoutube({ state: 3, time: 0 })
    expect(lastTold()).toBe(false)
    player().resume({ list: [song(3)], index: 0, order: [0], shuffle: false, repeat: 'off', positionMs: 5_000, via: 'youtube', paused: true })
    player().onYoutube({ state: -1 })
    player().onYoutube({ state: 5 })
    expect(lastTold()).toBe(false)
  })

  it('once the queue is over', async () => {
    player().playTracks([song(1)], 0)
    player().onYoutube({ state: 1, time: 0 })
    player().onYoutube({ state: 1, time: 60 })
    player().onYoutube({ state: 0 })
    await wait()
    expect(lastTold()).toBe(false)
  })

  it('once a lookup, or the ask for similar songs, was called off (headphones unplugged): the late answer plays nothing', async () => {
    let answer: (found: boolean) => void = () => {}
    api.findNow.mockReturnValue(new Promise<boolean>((done) => (answer = done)))
    const next = unfound()
    foundThen(next)
    playing(next)
    player().onYoutube({ state: 0 })
    player().pauseNow()
    expect(lastTold()).toBe(false)
    const { playId } = player()
    answer(true)
    await wait()
    expect(player()).toMatchObject({ playing: false, playId })

    let similar: (added: boolean) => void = () => {}
    onQueueEnd(() => new Promise<boolean>((done) => (similar = done)))
    player().playTracks([song(1)], 0)
    player().onYoutube({ state: 1, time: 0 })
    player().onYoutube({ state: 0 })
    expect(lastTold()).toBe(true)
    player().pauseNow()
    player().enqueue([song(3)], false)
    similar(true)
    await wait()
    expect(player()).toMatchObject({ playing: false, index: 0 })
  })

  it('once Stop, or a pause key, is pressed while the next song or the network is awaited', async () => {
    let answer: (found: boolean) => void = () => {}
    api.findNow.mockReturnValue(new Promise<boolean>((done) => (answer = done)))
    const next = unfound()
    foundThen(next)
    playing(next)
    player().onYoutube({ state: 0 })
    expect(lastTold()).toBe(true)
    press('stop')
    expect(lastTold()).toBe(false)
    const { playId } = player()
    answer(true)
    await wait()
    expect(player()).toMatchObject({ playing: false, playId })
    // The shortcut also goes back to the song's start: a video that ended plays again when it is sent anywhere.
    player().onYoutube({ state: 1, time: 0 })
    expect(player().playing).toBe(false)
  })

  it('once the sleep timer ends while the network is awaited', () => {
    playing()
    vi.stubGlobal('navigator', { onLine: false })
    player().onYoutube({ error: 5 })
    expect(lastTold()).toBe(true)
    player().sleep(180_000)
    expect(lastTold()).toBe(false)
    vi.stubGlobal('navigator', { onLine: true })
    window.dispatchEvent(new Event('online'))
    expect(player().playing).toBe(false)
  })

  it('once played, then paused, on the video itself after a lost network or a call', async () => {
    playing()
    vi.stubGlobal('navigator', { onLine: false })
    player().onYoutube({ state: 3, time: 61 })
    await wait(6_000)
    // Past the moment a late "playing" is paused again (PAUSE_HOLD_MS).
    await wait(6_000)
    player().onYoutube({ state: 1, time: 61 })
    player().onYoutube({ state: 2, time: 62 })
    expect(lastTold()).toBe(false)

    playing()
    player().toggle()
    usePlayer.setState((s) => ({ callId: s.playId }))
    player().onYoutube({ state: 2, time: 61 })
    await wait(6_000)
    player().onYoutube({ state: 1, time: 61 })
    player().onYoutube({ state: 2, time: 62 })
    expect(lastTold()).toBe(false)
  })

  it.each([
    ['the queue over', song(2)],
    ['the last song not found', unfound()],
  ])('once paused by hand while similar songs are asked for, %s: they wait in Up next', async (_when, last) => {
    let similar: () => void = () => {}
    onQueueEnd(() => new Promise<void>((done) => (similar = done)))
    api.findNow.mockResolvedValue(false)
    playing(last)
    if (last.ids.youtube) {
      player().step(1)
      player().onYoutube({ state: 1, time: 0 })
    }
    player().onYoutube({ state: 0 })
    await wait()
    expect(lastTold()).toBe(true)
    // Play, then Pause: the song in the bar starts again, and is stopped.
    player().toggle()
    player().toggle()
    expect(lastTold()).toBe(false)
    player().enqueue([song(3)], false, false)
    similar()
    await wait()
    expect(player().playing).toBe(false)
    expect(player().list[player().index].id).toBe(player().now?.trackId)
  })

  it.each([
    ['after', 0],
    ['before', 1],
  ])('once a lookup is called off, and the song looked up, %s the one in the bar, is not passed over', async (_place, first) => {
    api.findNow.mockReturnValue(new Promise(() => {}))
    const wanted = unfound()
    const list = first ? [wanted, song(1)] : [song(1), wanted]
    player().playTracks(list, first)
    player().onYoutube({ state: 1, time: 60 })
    void player().playAt(1 - first)
    expect(player().index).toBe(1 - first)
    player().pauseNow()
    expect(player()).toMatchObject({ index: first, now: { trackId: 1 } })
  })

  it('once the ask that follows a song not found is called off', async () => {
    let similar: (added: boolean) => void = () => {}
    onQueueEnd(() => new Promise<boolean>((done) => (similar = done)))
    api.findNow.mockResolvedValue(false)
    playing(unfound())
    player().onYoutube({ state: 0 })
    await wait()
    expect(lastTold()).toBe(true)
    player().pauseNow()
    player().enqueue([song(3)], false)
    similar(true)
    await wait()
    expect(player()).toMatchObject({ playing: false, now: { youtubeId: 'video1' } })
  })

  it('by a session restored paused without network: it stays paused as the network comes back', () => {
    vi.stubGlobal('navigator', { onLine: false })
    player().resume({ list: [song(3)], index: 0, order: [0], shuffle: false, repeat: 'off', positionMs: 5_000, via: 'youtube', paused: true })
    player().onYoutube({ error: 5 })
    expect(lastTold()).toBe(false)
    vi.stubGlobal('navigator', { onLine: true })
    window.dispatchEvent(new Event('online'))
    expect(player().playing).toBe(false)
  })

  it('once the network came back to a song paused by hand meanwhile', () => {
    playing()
    vi.stubGlobal('navigator', { onLine: false })
    player().onYoutube({ error: 5 })
    player().toggle()
    player().toggle()
    expect(lastTold()).toBe(false)
    vi.stubGlobal('navigator', { onLine: true })
    window.dispatchEvent(new Event('online'))
    expect(player().playing).toBe(false)
  })
})

describe('paused while something is on its way, with a song still playing', () => {
  const pauses: [string, () => void][] = [
    ['the button', () => player().toggle()],
    ['a pause key', () => press('pause')],
    ['the video itself', () => player().onYoutube({ state: 2, time: 61 })],
    ['headphones unplugged', () => player().pauseNow()],
  ]

  /** Song 1 plays; the one after it was clicked, and is looked up. */
  function picked() {
    const lookup = later<boolean>()
    api.findNow.mockReturnValue(lookup.promise)
    const wanted = unfound()
    foundThen(wanted)
    playing(wanted)
    void player().playAt(1)
    return lookup
  }

  it.each(pauses)('a song looked up does not start: %s', async (_way, pause) => {
    const lookup = picked()
    pause()
    expect(lastTold()).toBe(false)
    await lookup.answer(true)
    expect(player()).toMatchObject({ playing: false, index: 0, now: { trackId: 1 } })
  })

  it('played again before the answer, the song picked comes', async () => {
    const lookup = picked()
    player().toggle()
    player().toggle()
    await lookup.answer(true)
    expect(player()).toMatchObject({ playing: true, index: 1, now: { youtubeId: 'found' } })
  })

  it('a song that ends, its video said paused first, is no pause: the song picked comes', async () => {
    const lookup = picked()
    player().onYoutube({ state: 2, time: 199 })
    player().onYoutube({ state: 0 })
    expect(lastTold()).toBe(true)
    await lookup.answer(true)
    expect(player()).toMatchObject({ playing: true, index: 1 })
  })

  it('a late “playing” of the video that ended, then its end said again, is no pause either', async () => {
    const lookup = later<boolean>()
    api.findNow.mockReturnValue(lookup.promise)
    const wanted = unfound()
    foundThen(wanted)
    playing(wanted)
    for (const state of [0, 1, 0]) player().onYoutube({ state })
    expect(lastTold()).toBe(true)
    await lookup.answer(true)
    expect(player()).toMatchObject({ playing: true, index: 1 })
  })

  it.each(pauses)('similar songs asked for by Next wait in Up next, the song stays where it was: %s', async (_way, pause) => {
    const similar = later<void>()
    playing()
    player().step(1)
    player().onYoutube({ state: 1, time: 0 })
    player().onYoutube({ state: 1, time: 60 })
    onQueueEnd(() => similar.promise)
    player().step(1)
    pause()
    player().enqueue([song(3)], false, false)
    await similar.answer()
    expect(player()).toMatchObject({ playing: false, now: { trackId: 2 } })
    expect(player().positionMs).toBeGreaterThanOrEqual(60_000)
  })

  it('the sleep timer’s end of the song too', async () => {
    const similar = later<void>()
    playing()
    player().step(1)
    player().onYoutube({ state: 1, time: 0 })
    onQueueEnd(() => similar.promise)
    player().step(1)
    stopAfterSong(() => {})
    player().onYoutube({ state: 0 })
    player().enqueue([song(3)], false, false)
    await similar.answer()
    expect(player().playing).toBe(false)
    expect(lastTold()).toBe(false)
  })
})

it('Stop holds for the first song of all, still looked up', async () => {
  const lookup = later<boolean>()
  api.findNow.mockReturnValue(lookup.promise)
  const wanted = unfound()
  foundThen(wanted)
  usePlayer.setState({ now: undefined, playing: false })
  player().playTracks([wanted], 0)
  press('stop')
  await lookup.answer(true)
  expect(player().playing).toBe(false)
})

describe('paused while the song itself is being fetched: it loads, and waits', () => {
  it('a preview downloading', async () => {
    vi.stubGlobal('navigator', { onLine: true, language: 'en-US' })
    const preview = later<string>()
    api.playPreview.mockReturnValue(preview.promise)
    player().playTracks([song(4, { apple: '4' })], 0, 'preview')
    player().pauseNow()
    api.player.mockClear()
    await preview.answer('https://music.apple.com/x')
    expect(sent()).toEqual(['toggle'])
  })

  it('a preview that lands while the pause still fades out', async () => {
    vi.stubGlobal('navigator', { onLine: true, language: 'en-US' })
    const preview = later<string>()
    api.playPreview.mockReturnValue(preview.promise)
    usePlayer.setState({ fade: { ...NO_FADE, pause: 500 } })
    player().playTracks([song(6, { apple: '6' })], 0, 'preview')
    api.player.mockClear()
    player().toggle()
    await preview.answer('https://music.apple.com/x')
    await wait(1_000)
    expect(sent().filter((type) => type !== 'volume')).toEqual(['toggle'])
  })

  it('a file being measured', async () => {
    const measured = later<void>()
    api.localPrepare.mockReturnValue(measured.promise)
    usePlayer.setState({ skipSilence: true })
    player().playTracks([song(5, { local: 'C:/music/5.flac' })], 0)
    player().pauseNow()
    api.player.mockClear()
    await measured.answer()
    expect(sent().filter((type) => type !== 'volume')).toEqual(['play', 'toggle'])
  })

  it('another upload of a video that is gone, or the next song when there is none', async () => {
    let uploads = later<string[]>()
    api.alternativeVideos.mockImplementation(() => uploads.promise)
    playing(song(7))
    player().onYoutube({ error: 100 })
    player().toggle()
    await uploads.answer(['otherVideo'])
    expect(player()).toMatchObject({ playing: false, hold: true, now: { youtubeId: 'otherVideo' } })

    uploads = later()
    player().playTracks([song(8), song(9)], 0)
    player().onYoutube({ state: 1, time: 0 })
    player().onYoutube({ error: 100 })
    player().toggle()
    await uploads.answer([])
    expect(player()).toMatchObject({ playing: false, hold: true, now: { trackId: 9 } })
  })
})

describe('a call while the next song is on its way', () => {
  it.each([
    ['looked up as the last one ended', () => player().onYoutube({ state: 0 })],
    ['picked while another plays', () => void player().playAt(1)],
  ])('%s: it waits for the end of the call', async (_when, come) => {
    startCallPause()
    const lookup = later<boolean>()
    api.findNow.mockReturnValue(lookup.promise)
    const wanted = unfound()
    foundThen(wanted)
    playing(wanted)
    come()
    call(true)
    await lookup.answer(true)
    expect(player().playing).toBe(false)
    expect(lastTold()).toBe(true)
    call(false)
    await wait()
    expect(player()).toMatchObject({ playing: true, index: 1, now: { youtubeId: 'found' } })
  })

  it('similar songs asked for: they play after it', async () => {
    startCallPause()
    let similar = later<void>()
    onQueueEnd(() => similar.promise)
    player().playTracks([song(1)], 0)
    player().onYoutube({ state: 1, time: 0 })
    player().onYoutube({ state: 0 })
    call(true)
    await similar.answer()
    expect(player().playing).toBe(false)
    similar = later()
    call(false)
    player().enqueue([song(3)], false, false)
    await similar.answer()
    expect(player()).toMatchObject({ playing: true, now: { trackId: 3 } })
  })
})

describe('in a room, as a listener', () => {
  beforeEach(() => {
    holdControls(() => {})
    return () => holdControls(null)
  })

  /** The room's song, looked up while the listener's last one plays. */
  function given() {
    const lookup = later<boolean>()
    api.findNow.mockReturnValue(lookup.promise)
    const wanted = unfound()
    playing()
    player().resume({ list: [wanted], index: 0, order: [0], shuffle: false, repeat: 'off', positionMs: 0 })
    return { lookup, wanted }
  }

  it.each([
    ['paused', () => player().toggle()],
    ['unplugged', () => player().pauseNow()],
  ])('the room’s song loads and waits when %s meanwhile', async (_way, pause) => {
    const { lookup, wanted } = given()
    foundThen(wanted)
    pause()
    await lookup.answer(true)
    expect(player()).toMatchObject({ playing: false, hold: true, now: { trackId: wanted.id } })
  })

  it('a song not found leaves nothing awaited once the room is left', async () => {
    const { lookup } = given()
    player().onYoutube({ state: 0 })
    await lookup.answer(false)
    expect(lastTold()).toBe(false)
  })
})
