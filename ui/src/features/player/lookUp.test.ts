import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { api, type LibraryTrack } from '../../shared/api'
import { lastRun } from './engineForTests'
import { NO_FADE } from './fade'
import { followMergedSongs } from './mergedSongs'
import { shufflePlay } from './shufflePlay'
import { bindFrame, onQueueEnd, usePlayer } from './store'

vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (p: string) => p, invoke: vi.fn(async () => undefined) }))

const song = (id: number, ids: LibraryTrack['ids'] = { youtube: `video${id}` }): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: `Artist ${id}`, album: null, durationMs: null, isrc: null, ids })
const settle = () => new Promise((resolve) => setTimeout(resolve))
const p = () => usePlayer.getState()
const notify = vi.fn<(text: string) => number>(() => 0)
const said = () => notify.mock.calls.map(([text]) => text).filter((text) => !text.startsWith('Looking for'))
/** The library as it is once the lookup's answer was written. */
const libraryThen = (tracks: LibraryTrack[], merged: [number, number][] = []) => useStore.setState({ refreshChanged: async () => (followMergedSongs(merged), useStore.setState({ tracks })) })

beforeEach(() => {
  vi.spyOn(api, 'player').mockResolvedValue(undefined as never)
  vi.spyOn(api, 'playPreview').mockResolvedValue('https://music.apple.com/x')
  vi.spyOn(api, 'findNow').mockResolvedValue(true)
  notify.mockClear()
  useStore.setState({ tracks: [], notFound: [], notify })
  usePlayer.setState({ playing: false, now: undefined, repeat: 'off', shuffle: false, fade: NO_FADE, tail: null })
  onQueueEnd(async () => {})
})
afterEach(() => vi.restoreAllMocks())

it('Previous goes back past songs YouTube doesn’t have, looked up now or known already', async () => {
  const tracks = [song(1), song(2, {}), song(500, { spotify: 's' }), song(4)]
  libraryThen(tracks)
  p().playTracks(tracks, 3)
  p().onYoutube({ state: 1, time: 30, duration: 200 })
  p().step(-1)
  await settle()
  await settle()
  expect(p()).toMatchObject({ index: 0, playing: true, now: { trackId: 1 } })
})

// Song 1 plays, the song in the middle is looked up, then song 3 follows.
// Ids from `first` on: a song looked up in vain isn't looked up again.
const ways: [string, number, () => void][] = [
  ['clicked', 100, () => void p().playAt(1)],
  ['reached by the queue on its own', 200, () => p().onYoutube({ state: 0 })],
]
describe.each(ways)('a song YouTube has, but that its row did not get, %s', (_way, first, come) => {
  async function lookedUp(middle: LibraryTrack) {
    p().playTracks([song(1), middle, song(3)], 0)
    p().onYoutube({ state: 1, time: 1, duration: 200 })
    come()
    await settle()
    await settle()
  }

  it('its row was folded into one that already had the video: that one plays', async () => {
    libraryThen([song(1), { ...song(20), ids: { youtube: 'kept' } }, song(3)], [[first, 20]])
    await lookedUp(song(first, { spotify: 's' }))
    expect(p()).toMatchObject({ index: 1, playing: true, now: { trackId: 20, youtubeId: 'kept' } })
    expect(p().list.map((t) => t.id)).toEqual([1, 20, 3])
  })

  it('its row is gone: said, and the next song plays', async () => {
    libraryThen([song(1), song(3)])
    await lookedUp(song(first + 1, { spotify: 's' }))
    expect(p()).toMatchObject({ index: 2, playing: true, now: { trackId: 3 } })
    expect(said()).toEqual([`“Song ${first + 1}” wasn’t found on YouTube: skipped`])
  })

  it('the link was refused: its preview, else the next song', async () => {
    const preview = song(first + 2, { apple: '44' })
    libraryThen([song(1), preview, song(3)])
    await lookedUp(preview)
    expect(p()).toMatchObject({ index: 1, playing: true, now: { trackId: first + 2, via: 'preview' } })
    const none = song(first + 3, { spotify: 's' })
    libraryThen([song(1), none, song(3)])
    await lookedUp(none)
    expect(p()).toMatchObject({ index: 2, playing: true, now: { trackId: 3 } })
  })

  it('a queue of nothing else, on Repeat all: looked up once, then a stop', async () => {
    const none = song(first + 4, { spotify: 's' })
    libraryThen([none])
    usePlayer.setState({ repeat: 'all' })
    p().playTracks([none], 0)
    for (let n = 0; n < 5; n++) await settle()
    expect(api.findNow).toHaveBeenCalledTimes(1)
    expect(p().playing).toBe(false)
    expect(said()).toHaveLength(1)
  })
})

describe('a song whose way to play is gone since it was queued', () => {
  it('no source left: said, and the next song plays', async () => {
    useStore.setState({ tracks: [song(1), song(52, {}), song(3)], notFound: [52] })
    p().playTracks([song(1), song(52), song(3)], 0)
    p().onYoutube({ state: 1, time: 1 })
    p().onYoutube({ state: 0 })
    await settle()
    expect(p()).toMatchObject({ index: 2, playing: true, now: { trackId: 3 } })
    expect(said()).toEqual(['“Song 52” wasn’t found on YouTube: skipped'])
  })

  it('a whole queue of them on Repeat all stops', async () => {
    useStore.setState({ tracks: [song(53, {}), song(54, {})], notFound: [53, 54] })
    usePlayer.setState({ repeat: 'all' })
    p().playTracks([song(53), song(54)], 0)
    await settle()
    expect(p().playing).toBe(false)
    expect(said()).toHaveLength(2)
  })

  it('the file it was resumed on is gone: its other source', async () => {
    p().resume({ list: [song(55)], index: 0, order: [0], shuffle: false, repeat: 'off', positionMs: 9000, via: 'local' })
    await settle()
    expect(p()).toMatchObject({ playing: true, positionMs: 9000, now: { via: 'youtube' } })
  })

  it('restored paused: the next song waits too, nothing plays by itself', async () => {
    useStore.setState({ tracks: [song(56, {}), song(3)], notFound: [56] })
    p().resume({ list: [song(56), song(3)], index: 0, order: [0, 1], shuffle: false, repeat: 'off', positionMs: 9000, paused: true })
    await settle()
    expect(p()).toMatchObject({ index: 1, playing: false, hold: true, now: { trackId: 3 } })
  })
})

it('a video that plays is still followed while a song is looked up, a file clicked in between', async () => {
  vi.spyOn(api, 'localPrepare').mockReturnValue(new Promise(() => {}))
  vi.spyOn(api, 'findNow').mockReturnValue(new Promise(() => {}))
  usePlayer.setState({ skipSilence: true })
  p().playTracks([song(71), song(72, { local: 'C:/music/72.flac' }), song(73, { apple: '73' })], 0)
  p().onYoutube({ state: 1, time: 1, duration: 200 })
  void p().playAt(1)
  void p().playAt(2)
  p().onYoutube({ state: 1, time: 30, duration: 200 })
  usePlayer.setState({ skipSilence: false })
  expect(p().positionMs).toBe(30_000)
})

it('files dropped while a preview downloads play again once it lands', async () => {
  let land: (page: string) => void = () => {}
  vi.mocked(api.playPreview).mockReturnValue(new Promise((resolve) => (land = resolve)))
  p().playTracks([song(60, { apple: '60' })], 0, 'preview')
  p().playFiles(['C:/music/a.mp3'])
  vi.mocked(api.player).mockClear()
  land('https://music.apple.com/x')
  await settle()
  expect(vi.mocked(api.player).mock.calls[0][0]).toEqual({ type: 'play', paths: ['C:/music/a.mp3'], run: lastRun() })
})

const FILE = 'C:/music/found.flac'
const sentPlays = () => vi.mocked(api.player).mock.calls.flatMap(([command]) => (command.type === 'play' ? [command.paths] : []))

it('its row was folded into a file of yours: the file plays', async () => {
  libraryThen([song(80), song(82, { local: FILE })], [[81, 82]])
  p().playTracks([song(80), song(81, { spotify: 's' })], 0)
  void p().playAt(1)
  await settle()
  await settle()
  expect(p()).toMatchObject({ index: 1, playing: true, now: { trackId: 82, via: 'local', path: FILE } })
  expect(sentPlays()).toEqual([[FILE]])
})

it('a file added to the song since it was queued plays', async () => {
  p().playTracks([song(83), song(84)], 0)
  useStore.setState({ tracks: [song(83), song(84, { youtube: 'video84', local: FILE })] })
  void p().playAt(1)
  await settle()
  expect(sentPlays()).toEqual([[FILE]])
})

it('clicked twice, a song is searched on YouTube once', async () => {
  const wanted = song(85, { spotify: 's' })
  libraryThen([wanted])
  p().playTracks([song(86), wanted], 0)
  void p().playAt(1)
  void p().playAt(1)
  await settle()
  await settle()
  expect(api.findNow).toHaveBeenCalledTimes(1)
})

it('a lookup that failed says why, and the song is looked up again a minute later', async () => {
  const wanted = song(90, { spotify: 's' })
  libraryThen([wanted])
  usePlayer.setState({ repeat: 'all' })
  vi.mocked(api.findNow).mockRejectedValue('error sending request for url (https://music.youtube.com/): client error (Connect): dns error')
  p().playTracks([wanted], 0)
  for (let n = 0; n < 5; n++) await settle()
  expect(api.findNow).toHaveBeenCalledTimes(1)
  expect(said()).toEqual(['No internet connection: check your network, then try again.'])
  vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 61_000)
  libraryThen([{ ...wanted, ids: { youtube: 'found' } }])
  vi.mocked(api.findNow).mockResolvedValue(true)
  p().playTracks([wanted], 0)
  for (let n = 0; n < 5; n++) await settle()
  expect(p()).toMatchObject({ playing: true, now: { trackId: 90, youtubeId: 'found' } })
})

it('a song that got the id of one removed after a vain lookup is looked up', async () => {
  const removed = song(87, { spotify: 's' })
  libraryThen([removed])
  p().playTracks([removed], 0)
  await settle()
  await settle()
  const added = { ...song(87, { spotify: 'other' }), title: 'Another song' }
  useStore.setState({ tracks: [added] })
  libraryThen([{ ...added, ids: { youtube: 'found' } }])
  p().playTracks([added], 0)
  await settle()
  await settle()
  expect(p()).toMatchObject({ playing: true, now: { trackId: 87, youtubeId: 'found' } })
})

describe('the last song of the queue is not found and nothing follows', () => {
  const missing = (id: number) => song(id, { spotify: 's' })

  it('the video that ended is not started again, and keeps the place in the queue', async () => {
    const post = vi.fn<(message: string) => void>()
    bindFrame({ contentWindow: { postMessage: post }, getBoundingClientRect: () => null } as unknown as HTMLIFrameElement)
    libraryThen([song(90), missing(91)])
    p().playTracks([song(90), missing(91)], 0)
    p().onYoutube({ state: 1, time: 1, duration: 200 })
    post.mockClear()
    p().onYoutube({ state: 0 })
    for (let n = 0; n < 4; n++) await settle()
    bindFrame(null)
    expect(p()).toMatchObject({ index: 0, playing: false, now: { trackId: 90 } })
    expect(post.mock.calls.filter(([message]) => message.includes('seekTo'))).toEqual([])
  })

  it('Play starts the file that ended again', async () => {
    const file = song(92, { local: FILE })
    libraryThen([file, missing(93)])
    p().playTracks([file, missing(93)], 0)
    await settle()
    const status = { run: lastRun(), path: FILE as string | null, positionMs: 1000, durationMs: 200_000, paused: false, upcoming: [], error: null, refused: [], ended: false, trimEndMs: null }
    p().onLocal(status)
    p().onLocal({ ...status, path: null, ended: true })
    for (let n = 0; n < 4; n++) await settle()
    vi.mocked(api.player).mockClear()
    p().toggle()
    await settle()
    expect(p()).toMatchObject({ index: 0, playing: true, now: { trackId: 92 } })
    expect(sentPlays()).toEqual([[FILE]])
  })
})

it('restored paused on a preview: it waits, paused', async () => {
  p().resume({ list: [song(94, { apple: '94' })], index: 0, order: [0], shuffle: false, repeat: 'off', positionMs: 0, via: 'preview', paused: true })
  await settle()
  expect(vi.mocked(api.player).mock.calls.map(([command]) => command.type)).toEqual(['stop', 'toggle'])
})

it('a file clicked while a preview downloads plays as the file, not as its own preview', async () => {
  let land: (page: string) => void = () => {}
  vi.mocked(api.playPreview).mockReturnValueOnce(new Promise((resolve) => (land = resolve)))
  vi.spyOn(api, 'localPrepare').mockReturnValue(new Promise(() => {}))
  p().playTracks([song(95, { apple: '95' }), song(96, { local: FILE, apple: '96' })], 0, 'preview')
  usePlayer.setState({ skipSilence: true })
  void p().playAt(1)
  usePlayer.setState({ skipSilence: false })
  land('https://music.apple.com/x')
  await settle()
  expect(p().now).toMatchObject({ trackId: 96, via: 'local' })
})

it('a file that plays is still followed while a song is looked up, another file clicked in between, and nothing of its run comes next', async () => {
  const playing = song(97, { local: 'C:/music/97.flac' })
  vi.spyOn(api, 'localPrepare').mockReturnValue(new Promise(() => {}))
  vi.spyOn(api, 'findNow').mockReturnValue(new Promise(() => {}))
  p().playTracks([playing, song(98, { local: FILE }), song(99, { spotify: 's' })], 0)
  await settle()
  const status = { run: lastRun(), path: 'C:/music/97.flac', positionMs: 1000, durationMs: 200_000, paused: false, upcoming: [FILE], error: null, refused: [], ended: false, trimEndMs: null }
  p().onLocal(status)
  usePlayer.setState({ skipSilence: true })
  void p().playAt(1)
  vi.mocked(api.player).mockClear()
  void p().playAt(2)
  usePlayer.setState({ skipSilence: false })
  p().onLocal({ ...status, positionMs: 30_000 })
  expect(p().positionMs).toBe(30_000)
  expect(vi.mocked(api.player).mock.calls[0][0]).toEqual({ type: 'truncate' })
})

it('Shuffle play starts on a song that can play', () => {
  useStore.setState({ notFound: [102] })
  vi.spyOn(Math, 'random').mockReturnValue(0.99)
  shufflePlay([song(101), song(102, {})])
  expect(p()).toMatchObject({ playing: true, shuffle: true, now: { trackId: 101 } })
})

// Last: it leaves the lookups stopped by a clock ahead of the real one.
it('a queue where no lookup gets an answer stops after three, on Repeat all too', async () => {
  const songs = Array.from({ length: 40 }, (_, n) => song(300 + n, { spotify: 's' }))
  libraryThen(songs)
  usePlayer.setState({ repeat: 'all' })
  // Three seconds between two lookups, as Rust spaces them: the first songs' minute is over before the last one's turn.
  let clock = Date.now()
  vi.spyOn(Date, 'now').mockImplementation(() => clock)
  vi.mocked(api.findNow).mockImplementation(async () => {
    clock += 3_000
    // Without a stop, the queue goes round for ever.
    if (vi.mocked(api.findNow).mock.calls.length > 60) return new Promise(() => {})
    throw 'YouTube search → 500 Internal Server Error'
  })
  p().playTracks(songs, 0)
  for (let n = 0; n < 100; n++) await settle()
  expect(api.findNow).toHaveBeenCalledTimes(3)
  expect(p().playing).toBe(false)
  expect(new Set(said())).toEqual(new Set(['YouTube: The service is having trouble right now: try again later.']))
  // One that answers later: the queue is looked up again.
  clock += 61_000
  vi.mocked(api.findNow).mockClear()
  vi.mocked(api.findNow).mockResolvedValue(false)
  p().playTracks(songs.slice(0, 5), 0)
  for (let n = 0; n < 30; n++) await settle()
  expect(api.findNow).toHaveBeenCalledTimes(5)
})
