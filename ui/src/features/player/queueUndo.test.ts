import { beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore, type ToastOptions } from '../../app/store'
import { api, type LibraryTrack } from '../../shared/api'
import { NO_FADE } from './fade'
import { restore, snapshot } from './session'
import { shufflePlay } from './shufflePlay'
import { usePlayer } from './store'

vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (p: string) => p, invoke: vi.fn(async () => undefined) }))

const song = (id: number): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: `Artist ${id}`, album: null, durationMs: 200_000, isrc: null, ids: { youtube: `video${id}` } })
const p = () => usePlayer.getState()
const queueIds = () => p().order.map((i) => p().list[i].id)
const notify = vi.fn<(text: string, options?: ToastOptions) => number>(() => 0)
const dismissToast = vi.fn()
const undo = () => notify.mock.calls.at(-1)![1]!.action!.run()

beforeEach(() => {
  vi.spyOn(api, 'player').mockResolvedValue(undefined as never)
  notify.mockReset().mockReturnValue(0)
  dismissToast.mockClear()
  useStore.setState({ tracks: [], notFound: [], notify, dismissToast })
  usePlayer.setState({ now: undefined, repeat: 'off', shuffle: false, fade: NO_FADE, tail: null })
  p().playTracks([song(1), song(2), song(3)], 0)
})

describe('another queue played over one the user had made', () => {
  it('Undo gives back the songs they added, the order, the song and its place', () => {
    usePlayer.setState({ from: 'Road trip', fromKind: 'playlist', fromId: 4 })
    p().enqueue([song(8)], true)
    p().enqueue([song(9)], false)
    p().onYoutube({ state: 1, time: 1 })
    p().onYoutube({ state: 1, time: 65 })
    p().playTracks([song(21), song(22)], 0)
    expect(notify.mock.calls.map(([text, options]) => [text, options?.action?.label])).toEqual([['Your queue was replaced', 'Undo']])
    // The new queue is a radio: the old one isn't.
    usePlayer.setState({ radio: true })
    undo()
    expect(queueIds()).toEqual([1, 8, 9, 2, 3])
    expect(p()).toMatchObject({ index: 0, now: { trackId: 1 }, positionMs: 65_000, playing: true, radio: false, added: [3, 4], from: 'Road trip', fromKind: 'playlist', fromId: 4 })
    // Given back, not replaced: no toast of its own.
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('a queue moved or trimmed by hand counts too, and comes back paused if it was', () => {
    p().moveTo(2, 1)
    p().pauseNow()
    p().playTracks([song(21)], 0)
    undo()
    expect(queueIds()).toEqual([1, 3, 2])
    expect(p().playing).toBe(false)
    // Still one they arranged.
    p().playTracks([song(22)], 0)
    expect(notify).toHaveBeenCalledTimes(2)
    notify.mockClear()
    p().playTracks([song(1), song(2), song(3)], 0)
    p().dequeue(1)
    p().playTracks([song(21)], 0)
    expect(notify).toHaveBeenCalledTimes(1)
  })

  it('files dropped on the window replace it as well', () => {
    p().enqueue([song(8)], true)
    p().playFiles(['C:/music/a.mp3'])
    undo()
    expect(queueIds()).toEqual([1, 8, 2, 3])
  })

  it('says nothing when nothing of the user’s is lost', () => {
    // As it was played.
    p().playTracks([song(11), song(12)], 0)
    // Their song already played, or cleared.
    p().enqueue([song(8)], true)
    p().step(1)
    p().playTracks([song(11), song(12)], 0)
    p().enqueue([song(8)], true)
    p().clearNext()
    p().playTracks([song(13)], 0)
    // Songs the app added.
    p().enqueue([song(14)], false, false)
    p().playTracks([song(15)], 0)
    expect(notify).not.toHaveBeenCalled()
  })

  it('nor once the songs they moved have played, were cleared, or were put back where they were', () => {
    const replaced = () => {
      p().playTracks([song(1), song(2), song(3), song(4)], 0)
      return notify.mock.calls.length
    }
    replaced()
    // Song 3 right after song 1, then played: what is left is the list's own.
    p().moveTo(2, 1)
    p().step(1)
    p().step(1)
    expect(replaced()).toBe(0)
    p().moveTo(2, 1)
    p().clearNext()
    // Similar songs came in since.
    p().enqueue([song(14)], false, false)
    expect(replaced()).toBe(0)
    // Dropped where it was: before itself, or before the one after it.
    p().moveTo(2, 2)
    p().moveTo(2, 3)
    p().move(2, 2)
    expect(replaced()).toBe(0)
    // Song 2 removed: song 3 comes next by their hand.
    p().dequeue(1)
    p().step(1)
    p().step(1)
    expect(replaced()).toBe(0)
    p().dequeue(1)
    expect(replaced()).toBe(1)
  })

  it('Undo gives Shuffle back as it was', () => {
    p().enqueue([song(8)], true)
    shufflePlay([song(21), song(22)])
    expect(p().shuffle).toBe(true)
    undo()
    expect(p().shuffle).toBe(false)
    expect(queueIds()).toEqual([1, 8, 2, 3])
  })

  it('replaced while a song is looked up: that song comes back from its start, by its own source', async () => {
    vi.spyOn(api, 'findNow').mockReturnValue(new Promise(() => {}))
    const file: LibraryTrack = { ...song(1), ids: { local: 'C:/music/1.flac' } }
    const both: LibraryTrack = { ...song(5), ids: { apple: '5' } }
    p().playTracks([file, both, song(3)], 0)
    usePlayer.setState({ positionMs: 65_000 })
    void p().playAt(1)
    p().enqueue([song(8)], false)
    p().playTracks([song(21)], 0)
    // Found since, in the library.
    useStore.setState({ tracks: [{ ...both, ids: { apple: '5', youtube: 'video5' } }] })
    undo()
    expect(p()).toMatchObject({ index: 1, positionMs: 0, now: { trackId: 5, via: 'youtube' } })
  })

  it('the offer goes away with the queue that made it', () => {
    p().enqueue([song(8)], true)
    notify.mockReturnValue(7)
    p().playTracks([song(21)], 0)
    expect(dismissToast).not.toHaveBeenCalledWith(7)
    p().playTracks([song(22)], 0)
    expect(dismissToast).toHaveBeenCalledWith(7)
  })

  it('a queue arranged before a relaunch still counts', () => {
    p().move(2, 1)
    const saved = restore(JSON.parse(JSON.stringify(snapshot(p()))), [song(1), song(2), song(3)])!
    usePlayer.setState({ now: undefined, arranged: [] })
    p().resume(saved.queue!)
    p().playTracks([song(21)], 0)
    expect(notify).toHaveBeenCalledTimes(1)
  })
})

describe('a queue that starts elsewhere than its first song’s beginning', () => {
  it('starts at the place asked for, under the name of the list it came from', () => {
    const source = { from: 'Road trip', fromKind: 'playlist' as const, fromId: 4 }
    p().playTracks([song(5), song(6)], 1, undefined, undefined, { ms: 65_000, source })
    expect(p()).toMatchObject({ index: 1, positionMs: 65_000, startAt: 65_000, playing: true, ...source })
  })

  it('from the beginning of the song after it, when that one can’t play', () => {
    const lost = { ...song(5), title: '', artist: '', ids: {} }
    p().playTracks([lost, song(6)], 0, undefined, undefined, { ms: 65_000 })
    expect(p()).toMatchObject({ index: 1, positionMs: 0 })
  })
})
