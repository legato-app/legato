import { invoke } from '@tauri-apps/api/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import type { LibraryTrack, Play, Track, YtmHome } from '../../shared/api'
import { startAutoDj } from './autoDj'
import './autoplay'
import { endListen, progress, session } from './listens'
import { playSong } from './playSong'
import { similarForQueue, startDiscovery, startMix, startRadio, startRadioFrom } from './radio'
import { redrawComing } from './shuffleRedraw'
import { usePlayer } from './store'
import { useTaste } from './taste'

const { asked, answer, settings } = vi.hoisted(() => ({
  asked: [] as string[],
  answer: { radio: (video: string): unknown[] => (void video, []) },
  settings: { hideExplicit: false, blockedArtists: [] as string[], similarVariety: 'balanced' },
}))
vi.mock('../../app/settings', () => ({ useSettings: { getState: () => ({ settings }) } }))
vi.mock('@tauri-apps/api/core', () => ({
  convertFileSrc: (p: string) => p,
  invoke: vi.fn(async (command: string, args?: { list?: { videoId?: string } }) => {
    if (command === 'ytm_list') return asked.push(args!.list!.videoId!), answer.radio(args!.list!.videoId!)
    return command === 'mixes' || command === 'taste_signals' ? [] : undefined
  }),
}))

const track = (video: string, artist: string): Track => ({ title: `Title ${video}`, artist, album: null, durationMs: 200_000, isrc: null, ids: { youtube: video } })
const row = (id: number, video: string, artist: string): LibraryTrack => ({ ...track(video, artist), id, added: id, addedAt: null })
/** Sixty songs of 20 artists, untagged; the first five are in the radio too. */
const library = Array.from({ length: 60 }, (_, i) => row(i + 1, `mine${i + 1}`, `Mine ${1 + (i % 20)}`))
const found = Array.from({ length: 30 }, (_, i) => track(`found${i}`, `Found ${i % 12}`))
const owned = library.slice(0, 5).map((t) => track(t.ids.youtube!, t.artist))
/** YouTube's radio, as it answers most often (its own seed first) and without it. */
const withSeed = (video: string) => [track(video, 'Whoever'), ...owned, ...found]
const withoutSeed = () => [...owned, ...found]

/** YouTube Music's Home, one shelf of the radio's songs. */
const home = { shelves: [{ title: 'Shelf', items: found.map((song) => ({ track: song })) }] } as unknown as YtmHome
const videos = (list: LibraryTrack[]) => list.map((t) => t.ids.youtube)
const queue = () => usePlayer.getState().list

/** In the radio, in the library, and the song played by hand. */
const blocked = ['Found 1', 'Mine 2', 'Mine 11']
const theirs = (list: LibraryTrack[]) => list.filter((t) => blocked.includes(t.artist)).map((t) => t.id)

beforeEach(() => {
  asked.length = 0
  answer.radio = withSeed
  settings.blockedArtists = []
  session.last.clear()
  session.skips.clear()
  useTaste.setState({ signals: new Map(), loaded: true })
  useStore.setState({ tracks: library, stats: {}, status: { ...useStore.getState().status, youtube: { ...useStore.getState().status.youtube, connected: true } } })
  usePlayer.setState({ shuffle: false, repeat: 'off' })
})

describe('what comes after Up next', () => {
  it('is asked from the songs kept, not from the ones just skipped: three requests at most', async () => {
    const list = library.slice(0, 6)
    for (const t of list.slice(3)) session.last.set(t.id, -1)
    await similarForQueue(list, 5, 15)
    expect(asked).toEqual(['mine3', 'mine2', 'mine1'])
  })

  it('Next on the last song, a few seconds in: that skip counts too', async () => {
    usePlayer.getState().playTracks(library.slice(0, 6), 5)
    for (const at of [3000, 6000]) progress(at)
    usePlayer.getState().step(1)
    await vi.waitFor(() => expect(queue()).toHaveLength(21))
    expect(asked).toEqual(['mine5', 'mine4', 'mine3'])
  })

  it('Next on the last song with nothing like it to be had: the song played again is a listen, not a skip', async () => {
    answer.radio = () => []
    useStore.setState({ tracks: [] })
    vi.mocked(invoke).mockClear()
    usePlayer.getState().playTracks([library[40]], 0)
    for (const at of [3000, 6000]) progress(at)
    usePlayer.getState().step(1)
    await vi.waitFor(() => expect(usePlayer.getState()).toMatchObject({ awaitedId: -1, playing: false }))
    expect(session.last.get(41)).toBe(-1)
    usePlayer.getState().toggle()
    for (let at = 0; at <= 200_000; at += 4000) progress(at)
    endListen(true)
    expect(vi.mocked(invoke).mock.calls.filter(([command]) => command === 'record_play').map(([, args]) => (args as { play: Play }).play)).toMatchObject([{ trackId: 41, completed: true }])
    expect([session.last.get(41), session.skips.get(41)]).toEqual([1, undefined])
  })

  it('Next before the songs like a searched one came: its radio asked once, none twice, the first of them plays', async () => {
    const answered = playSong(library, 30, { text: 'title' })
    usePlayer.getState().step(1)
    await answered
    await vi.waitFor(() => expect(usePlayer.getState().index).toBe(1))
    await new Promise((resolve) => setTimeout(resolve))
    expect(asked).toEqual(['mine31'])
    expect(queue()).toHaveLength(16)
    expect(new Set(videos(queue())).size).toBe(16)
  })
})

it.each<[string, () => Promise<unknown>]>([
  ['Start radio', () => startRadio(library[30])],
  ['Start radio on several songs', () => startRadioFrom(library.slice(0, 5))],
  ['a mix from a song', () => startMix(library[30])],
])('%s, answered late: the song played since goes on', async (_, start) => {
  const answered = start()
  const since = [row(70, 'since', 'Since')]
  usePlayer.getState().playTracks(since, 0)
  await answered
  expect(queue()).toBe(since)
})

describe('Start radio signed out (every phone)', () => {
  beforeEach(() => {
    const { status } = useStore.getState()
    useStore.setState({ status: { ...status, youtube: { ...status.youtube, connected: false } } })
  })

  it('is YouTube Music’s public radio, asked once', async () => {
    await startRadio(library[30])
    expect(asked).toEqual(['mine31'])
    expect(new Set(queue().map((t) => t.artist)).size).toBeGreaterThan(10)
    expect(usePlayer.getState()).toMatchObject({ fromKind: 'radio', from: 'Title mine31 radio' })
  })

  it.each<[string, () => unknown[]]>([
    ['a refusal', () => { throw new Error('429') }],
    ['an empty answer', () => []],
  ])('%s: the library’s own picks, nothing asked again', async (_, radio) => {
    answer.radio = radio
    await startRadio(library[30])
    expect(asked).toHaveLength(1)
    // The two other songs of its artist: what the library has like it.
    expect(queue().map((t) => t.id).sort()).toEqual([11, 31, 51])
  })
})

describe('New for you', () => {
  it.each([['a library never played', library], ['an empty library', []]])('%s: still 20 songs, the shelves’ first ones most of all', async (_, tracks) => {
    useStore.setState({ tracks })
    await startDiscovery(home)
    expect(queue()).toHaveLength(20)
    expect(usePlayer.getState().from).toBe('New for you')
    expect(videos(queue()).filter((video) => Number(video!.slice(5)) < 15).length).toBeGreaterThan(10)
  })
})

describe('one song is one song', () => {
  it.each([['its seed first', withSeed], ['no seed in it', withoutSeed]])('a radio with %s: no video twice, none of the queue again', async (_, radio) => {
    answer.radio = radio
    for (let time = 0; time < 5; time++) {
      const list = [library[0], library[1], library[30]]
      const picks = await similarForQueue(list, 2, 15)
      expect(picks).toHaveLength(15)
      const all = videos([...list, ...picks])
      expect(new Set(all).size).toBe(all.length)
      await startMix(library[0])
      expect(new Set(videos(queue())).size).toBe(queue().length)
    }
  })

  it('a song of yours the radio names plays as yours', async () => {
    await startRadio(library[30])
    const mine = queue().filter((t) => t.ids.youtube!.startsWith('mine'))
    expect(mine).toHaveLength(6)
    expect(mine.every((t) => t.id > 0)).toBe(true)
  })

  it('"Never in mixes" on your row keeps the radio from bringing it back', async () => {
    const never = { id: 2, playsDecayed: 0, playsLong: 0, lastPlayed: 0, skipsRecent: 0, liked: false, less: false, never: true, hours: 0, replays: 0, near: [] }
    useTaste.setState({ signals: new Map([[2, never]]), loaded: true })
    for (let time = 0; time < 5; time++) expect(videos(await similarForQueue([library[30]], 0, 15))).not.toContain('mine2')
  })
})

describe('an artist never played again stays out of everything the app picks; their song played by hand still plays', () => {
  const byHand = library[30]
  beforeEach(() => void (settings.blockedArtists = blocked))

  it.each<[string, () => Promise<unknown>, number[]]>([
    ['Start radio on a song', () => startRadio(byHand), [31]],
    ['Start radio on several songs', () => startRadioFrom(library.slice(0, 12)), []],
    ['a mix from a song', () => startMix(byHand), [31]],
    ['what comes after Up next', async () => usePlayer.getState().playTracks(await similarForQueue([byHand], 0, 15), 0), []],
    ['the Auto-DJ', async () => startAutoDj(library), []],
    ['New for you', () => (useStore.setState({ stats: { 1: [3, 100] } }), startDiscovery(home)), []],
  ])('%s', async (_, play, kept) => {
    for (let time = 0; time < 5; time++) {
      await play()
      expect(queue().length).toBeGreaterThan(5)
      expect(theirs(queue())).toEqual(kept)
    }
  })

  it('Shuffle drawing the songs to come again', async () => {
    usePlayer.getState().playTracks([library[30], library[20], library[21], library[22]], 0)
    usePlayer.setState({ shuffle: true, fromKind: 'mix' })
    await redrawComing()
    const { order, list } = usePlayer.getState()
    expect(order.length).toBeGreaterThan(1)
    expect(theirs(order.map((i) => list[i]))).toEqual([31])
  })

  it('the library’s own picks, when no radio answers', async () => {
    answer.radio = () => {
      throw new Error('refused')
    }
    useStore.setState({ tracks: library.map((t) => ({ ...t, artist: t.id % 3 ? 'Mine 11' : 'Mine 11 feat. Other' })).concat(row(90, 'other', 'Mine 11, Guest')) })
    usePlayer.getState().playTracks([row(99, 'before', 'Someone')], 0)
    await startRadio(byHand)
    expect(queue().map((t) => t.id)).toEqual([99])
  })
})
