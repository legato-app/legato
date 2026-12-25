import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { api, type LibraryTrack } from '../../shared/api'
import { lastRun } from './engineForTests'
import { NO_FADE } from './fade'
import { onQueueEnd, usePlayer } from './store'

vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (p: string) => p, invoke: vi.fn(async () => undefined) }))
const similar = vi.fn<() => Promise<LibraryTrack[]>>()
vi.mock('./radio', () => ({ similarForQueue: () => similar() }))
vi.mock('./autoDj', () => ({ djMore: () => false }))

const song = (id: number): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: `Artist ${id}`, album: null, durationMs: null, isrc: null, ids: { youtube: `video${id}` } })
/** Known by its Apple preview only: looked up on YouTube before it plays. */
const unfound = (id: number): LibraryTrack => ({ ...song(id), ids: { apple: String(id) } })
const settle = () => new Promise((resolve) => setTimeout(resolve))
const p = () => usePlayer.getState()
const queueIds = () => p().order.map((i) => p().list[i].id)
/** An answer that comes when told to. */
function held<T>() {
  let answer!: (value: T) => void
  let fail!: (reason: unknown) => void
  const promise = new Promise<T>((resolve, reject) => ([answer, fail] = [resolve, reject]))
  return { promise, answer, fail }
}

beforeEach(async () => {
  // The app's own hook (autoplay.ts), on the answers of the test.
  const { similarSongs } = await import('./autoplay')
  onQueueEnd(similarSongs)
  vi.spyOn(api, 'player').mockResolvedValue(undefined as never)
  useStore.setState({ tracks: [], notFound: [], notify: vi.fn(() => 0) })
  usePlayer.setState({ repeat: 'off', shuffle: false, fade: NO_FADE, tail: null })
})
afterEach(() => {
  onQueueEnd(async () => false)
  vi.restoreAllMocks()
})

describe('similar songs asked for as Up next runs out, answered late', () => {
  /** The last song ends and similar songs are asked for; an album is played before they come. */
  async function pickedMeanwhile() {
    const ask = held<LibraryTrack[]>()
    similar.mockReturnValueOnce(ask.promise)
    p().playTracks([song(1)], 0)
    p().step(1, true)
    p().playTracks([song(11), song(12), song(13)], 0)
    return ask
  }
  const untouched = () => {
    expect(queueIds()).toEqual([11, 12, 13])
    expect(p()).toMatchObject({ playing: true, now: { trackId: 11 } })
  }

  it('found: the album played meanwhile goes on, alone', async () => {
    const ask = await pickedMeanwhile()
    ask.answer([song(90), song(91)])
    await settle()
    untouched()
  })

  it('none, or an error: it is not stopped', async () => {
    const none = await pickedMeanwhile()
    none.answer([])
    await settle()
    untouched()
    const failed = await pickedMeanwhile()
    failed.fail(new Error('offline'))
    await settle()
    untouched()
  })

  it('a song queued meanwhile plays, whatever the answer', async () => {
    const ask = held<LibraryTrack[]>()
    similar.mockReturnValueOnce(ask.promise)
    p().playTracks([song(1)], 0)
    p().step(1, true)
    p().enqueue([song(5)], false)
    ask.answer([])
    await settle()
    expect(p()).toMatchObject({ playing: true, now: { trackId: 5 } })
  })

  it('the queue played meanwhile runs out too: its own ask, not the old one waited for', async () => {
    const old = held<LibraryTrack[]>()
    similar.mockReturnValueOnce(old.promise)
    p().playTracks([song(1)], 0)
    p().step(1, true)
    similar.mockResolvedValueOnce([song(92)])
    p().playTracks([song(21)], 0)
    p().step(1, true)
    await settle()
    expect(p().now?.trackId).toBe(92)
    old.answer([song(90)])
    await settle()
    expect(queueIds()).toEqual([21, 92])
  })
})

describe('a song picked, looked up on YouTube first', () => {
  it('the song playing ends before it is found: the picked one still plays, not the one after it', async () => {
    const lookup = held<boolean>()
    vi.spyOn(api, 'findNow').mockReturnValue(lookup.promise)
    p().playTracks([song(1), unfound(2), song(3)], 0)
    p().onYoutube({ state: 1, time: 1 })
    void p().playAt(1)
    p().onYoutube({ state: 0 })
    expect(p().now?.trackId).toBe(1)
    const found = song(2)
    // Only what changed is read again, never the whole library as a song must start.
    const refresh = vi.fn(async () => {})
    useStore.setState({ refresh, refreshChanged: async () => useStore.setState({ tracks: [found] }) })
    lookup.answer(true)
    await settle()
    expect(p()).toMatchObject({ index: 1, now: { trackId: 2, youtubeId: 'video2' } })
    expect(refresh).not.toHaveBeenCalled()
  })

  it('not found while a later file of yours plays: the queue goes on from the picked song', async () => {
    const file = (id: number): LibraryTrack => ({ ...song(id), ids: { local: `C:/music/${id}.flac` } })
    const report = (id: number) => p().onLocal({ run: lastRun(), path: `C:/music/${id}.flac`, positionMs: 1000, durationMs: 200_000, paused: false, upcoming: [], error: null, refused: [], ended: false, trimEndMs: null })
    const lookup = held<boolean>()
    vi.spyOn(api, 'findNow').mockReturnValue(lookup.promise)
    p().playTracks([{ ...song(1), ids: { spotify: '1' } }, file(2), file(3), file(4)], 2)
    await settle()
    report(3)
    void p().playAt(0)
    report(3)
    lookup.answer(false)
    await settle()
    expect(p().now?.trackId).toBe(2)
  })

  it('the preview left for it arrives late: silenced, and the lookup goes on', async () => {
    const lookup = held<boolean>()
    const preview = held<string>()
    vi.spyOn(api, 'findNow').mockReturnValue(lookup.promise)
    vi.spyOn(api, 'playPreview').mockReturnValue(preview.promise)
    p().playTracks([unfound(1), unfound(2)], 0, 'preview')
    void p().playAt(1)
    vi.mocked(api.player).mockClear()
    preview.answer('https://music.apple.com/x')
    await settle()
    expect(vi.mocked(api.player).mock.calls).toEqual([[{ type: 'stop' }]])
    expect(api.playPreview).toHaveBeenCalledTimes(1)
  })
})
