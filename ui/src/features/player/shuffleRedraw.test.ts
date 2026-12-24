import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryTrack } from '../../shared/api'
import { usePlayer } from './store'

vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (p: string) => p, invoke: vi.fn(async () => undefined) }))
const song = (id: number): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: `Artist ${id}`, album: null, durationMs: null, isrc: null, ids: { youtube: `video${id}` } })
const drawn = [song(901), song(902), song(903)]
vi.mock('./autoDj', () => ({ djMore: vi.fn(async () => false) }))
vi.mock('./radio', () => ({ similarForQueue: vi.fn(async () => drawn) }))

const settle = () => new Promise((resolve) => setTimeout(resolve))

/** A queue of six songs, the first playing, from `kind`; Shuffle off. */
async function queue(kind: 'mix' | 'playlist' | undefined) {
  await import('./autoplay')
  const { similarForQueue } = await import('./radio')
  vi.mocked(similarForQueue).mockClear()
  vi.mocked(similarForQueue).mockResolvedValue(drawn)
  usePlayer.setState({ shuffle: false, smartShuffle: false })
  usePlayer.getState().playTracks([1, 2, 3, 4, 5, 6].map(song), 0)
  await settle()
  usePlayer.setState({ fromKind: kind })
  return similarForQueue
}

const ids = (): number[] => usePlayer.getState().order.map((i) => usePlayer.getState().list[i].id)

describe('Shuffle turned on draws the songs still to come again, where the queue is no list of its own', () => {
  beforeEach(() => usePlayer.setState({ added: [] }))

  it('a mix: the songs to come are others, what plays and what the user queued stay', async () => {
    const similar = await queue('mix')
    // The user queues song 7 right after the current one.
    usePlayer.getState().enqueue([song(7)], true)
    await settle()
    usePlayer.getState().toggleShuffle()
    await settle()
    expect(similar).toHaveBeenCalledTimes(1)
    const order = ids()
    expect(order.slice(0, 2)).toEqual([1, 7])
    // The six songs of the mix are replaced by the three drawn.
    expect(order.slice(2).sort()).toEqual([901, 902, 903])
    expect(usePlayer.getState().shuffle).toBe(true)
  })

  it('a skip while the answer comes: the queue is left alone, the song now playing stays in it', async () => {
    await queue('mix')
    usePlayer.getState().toggleShuffle()
    usePlayer.getState().step(1)
    await settle()
    const { index, order, list } = usePlayer.getState()
    expect(index).not.toBe(0)
    expect(order).toContain(index)
    expect(list.length).toBe(6)
  })

  it('Up next cleared while the answer comes: it stays empty', async () => {
    await queue('mix')
    usePlayer.getState().toggleShuffle()
    usePlayer.getState().clearNext()
    await settle()
    expect(ids()).toEqual([1])
  })

  it('a playlist keeps its own songs, reordered as ever, and nothing is asked', async () => {
    const similar = await queue('playlist')
    usePlayer.getState().toggleShuffle()
    await settle()
    expect(similar).not.toHaveBeenCalled()
    expect(ids().slice().sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('nothing new to be had (offline, a refusal): the reordered queue as it is, and no second ask', async () => {
    const similar = await queue('mix')
    vi.mocked(similar).mockResolvedValue([])
    usePlayer.getState().toggleShuffle()
    await settle()
    expect(similar).toHaveBeenCalledTimes(1)
    expect(ids().slice().sort((a, b) => a - b)).toEqual([1, 2, 3, 4, 5, 6])
    vi.mocked(similar).mockRejectedValue(new Error('refused'))
    usePlayer.getState().toggleShuffle()
    usePlayer.getState().toggleShuffle()
    await settle()
    expect(usePlayer.getState().list.length).toBe(6)
  })

  it('Shuffle toggled again and again: one ask, and the queue does not grow', async () => {
    const similar = await queue('mix')
    // Faster than the answer, then slower than it.
    for (let toggle = 0; toggle < 5; toggle++) usePlayer.getState().toggleShuffle()
    await settle()
    for (let toggle = 0; toggle < 5; toggle++) {
      usePlayer.getState().toggleShuffle()
      await settle()
    }
    expect(similar).toHaveBeenCalledTimes(1)
    expect(usePlayer.getState().shuffle).toBe(false)
    expect(usePlayer.getState().list.length).toBe(6)
    usePlayer.getState().toggleShuffle()
    await settle()
    expect(ids().slice(1).sort()).toEqual([901, 902, 903])
    expect(usePlayer.getState().list.length).toBe(9)
    expect(similar).toHaveBeenCalledTimes(1)
  })

  it('Shuffle off again: the songs from before come back, the drawn ones that did not play go', async () => {
    await queue('mix')
    usePlayer.getState().toggleShuffle()
    await settle()
    expect(ids().slice(1).sort()).toEqual([901, 902, 903])
    usePlayer.getState().toggleShuffle()
    await settle()
    expect(usePlayer.getState().shuffle).toBe(false)
    expect(ids()).toEqual([1, 2, 3, 4, 5, 6])
  })

  it('Shuffle off again: a song removed before it was turned on stays out, and so does everything once Up next was cleared', async () => {
    await queue('mix')
    usePlayer.getState().dequeue(2)
    usePlayer.getState().toggleShuffle()
    await settle()
    usePlayer.getState().toggleShuffle()
    expect(ids()).toEqual([1, 2, 4, 5, 6])
    await queue('mix')
    usePlayer.getState().toggleShuffle()
    await settle()
    usePlayer.getState().clearNext()
    usePlayer.getState().toggleShuffle()
    expect(ids()).toEqual([1])
  })
})
