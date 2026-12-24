import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import type { LibraryTrack, RoomStatus } from '../../shared/api'
import { useRoom } from '../rooms/room'
import { useCasting } from './castStore'
import { NO_FADE } from './fade'
import { startMedia } from './media'
import { onQueueEnd, onSongEnd, usePlayer } from './store'

// What Rust is told (`media_update`): the page is suspended in the tray only once music is not wanted (background.rs).
const media = vi.hoisted(() => ({ key: null as ((event: { payload: string }) => void) | null }))
const api = vi.hoisted(() => ({ mediaUpdate: vi.fn(), findNow: vi.fn(), alternativeVideos: vi.fn(), diagLog: vi.fn() }))
vi.mock('@tauri-apps/api/event', () => ({ listen: (name: string, heard: (event: { payload: string }) => void) => (name === 'media-key' && (media.key = heard), Promise.resolve(() => {})) }))
vi.mock('../../shared/api', async (real) => ({ ...(await real<object>()), api: new Proxy(api, { get: (calls, name) => calls[name as keyof typeof calls] ?? (() => Promise.reject(new Error('no Tauri here'))) }) }))

const song = (id: number, ids: LibraryTrack['ids'] = { youtube: `video${id}` }): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: 'Artist', album: null, durationMs: null, isrc: null, ids })
const told = () => api.mediaUpdate.mock.calls.map(([, , , wanted]) => wanted as boolean)
const lastTold = () => told().at(-1)
const player = () => usePlayer.getState()
const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms)

let stop: () => void
beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  vi.stubGlobal('navigator', { onLine: true })
  for (const call of Object.values(api)) call.mockReset().mockResolvedValue(undefined)
  api.alternativeVideos.mockResolvedValue([])
  useStore.setState({ notify: vi.fn(() => 0), dismissToast: vi.fn(), refresh: vi.fn(() => Promise.resolve()), tracks: [], notFound: [] })
  usePlayer.setState({ repeat: 'off', shuffle: false, fade: NO_FADE })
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
    playing(song(2, {}))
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
  playing(song(2, {}))
  await wait(60_000)
  expect(waits()).toEqual([])
  // Looked up and never answered, or found yet with nothing to play: no video is loading.
  api.findNow.mockReturnValue(new Promise(() => {}))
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
    playing(song(2, {}))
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
    playing(song(2, {}))
    player().onYoutube({ state: 0 })
    expect(lastTold()).toBe(true)
    media.key!({ payload: 'stop' })
    expect(lastTold()).toBe(false)
    const { playId } = player()
    answer(true)
    await wait()
    expect(player()).toMatchObject({ playing: false, playId })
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
    await wait(6_000)
    player().onYoutube({ state: 1, time: 61 })
    player().onYoutube({ state: 2, time: 62 })
    expect(lastTold()).toBe(false)
  })

  it('once the ask that follows a song not found is called off', async () => {
    let similar: (added: boolean) => void = () => {}
    onQueueEnd(() => new Promise<boolean>((done) => (similar = done)))
    api.findNow.mockResolvedValue(false)
    playing(song(2, {}))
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
