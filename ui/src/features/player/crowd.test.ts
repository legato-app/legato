import { describe, expect, it, vi } from 'vitest'
import type { LibraryTrack } from '../../shared/api'
import { crowdOf, fansOf, inPlayOrder, keptSeeds, mergeRadios, seedsOf } from './crowd'

const song = (n: number, video = `v${n}`): LibraryTrack => ({ id: -n, added: 0, addedAt: null, title: `S${n}`, artist: `A${n}`, album: null, durationMs: 1, isrc: null, ids: { youtube: video } })
const videosOf = (songs: LibraryTrack[]) => songs.map((t) => t.ids.youtube)

describe('seeds', () => {
  it('the last 3 distinct YouTube songs of the queue up to the playing one, latest first', () => {
    const q = [song(1), song(2), song(3, 'v1'), song(4), song(5), song(6)]
    expect(seedsOf(q, 4, 3).map((t) => t.ids.youtube)).toEqual(['v5', 'v4', 'v1'])
    expect(seedsOf([song(1)], 0, 3)).toHaveLength(1)
    expect(seedsOf([], 0, 3)).toEqual([])
    const local = { ...song(9), ids: { local: '/a.mp3' } }
    expect(seedsOf([local, song(1)], 1, 3).map((t) => t.ids.youtube)).toEqual(['v1'])
  })
})

describe('what was skipped early asks for nothing', () => {
  const q = [song(1), song(2), song(3), song(4), song(5)]
  const skipping = (...ids: number[]) => (t: LibraryTrack) => ids.includes(-t.id)
  it('the last 3 kept songs are the seeds, whatever was skipped after them', () => {
    expect(videosOf(keptSeeds(q, 4, 3, skipping(4, 5)))).toEqual(['v3', 'v2', 'v1'])
    expect(videosOf(keptSeeds(q, 4, 3, skipping()))).toEqual(['v5', 'v4', 'v3'])
  })
  it('all of them skipped: the last ones, as before', () => expect(videosOf(keptSeeds(q, 4, 3, () => true))).toEqual(['v5', 'v4', 'v3']))
})

describe('the queue as it was heard', () => {
  const list = [song(1), song(2), song(3), song(4)]
  it('Shuffle: its own order, the playing song last, a song taken out kept at the end', () => {
    const { queue, at } = inPlayOrder(list, [2, 0, 3], 3)
    expect(videosOf(queue)).toEqual(['v3', 'v1', 'v4', 'v2'])
    expect(at).toBe(2)
  })
})

describe('merged radios', () => {
  it('a song in several radios gets a vote each and its best place', () => {
    const merged = mergeRadios([[song(1), song(2), song(3)], [song(9), song(3), song(1)], [song(3)]])
    const by = (v: string) => merged.find((c) => c.track.ids.youtube === v)
    expect(by('v3')).toMatchObject({ votes: 3, rank: 0 })
    expect(by('v1')).toMatchObject({ votes: 2, rank: 0 })
    expect(by('v2')).toMatchObject({ votes: 1, rank: 1 })
    expect(by('v9')).toMatchObject({ votes: 1, rank: 0 })
    expect(merged).toHaveLength(4)
  })
  it('the same radios in another order give the same songs with the same votes', () => {
    const a = [song(1), song(2)]
    const b = [song(2), song(3)]
    const key = (r: LibraryTrack[][]) => mergeRadios(r).map((c) => [c.track.ids.youtube, c.votes, c.rank]).sort()
    expect(key([a, b])).toEqual(key([b, a]))
  })
})

describe('asking the radios', () => {
  it('one request per seed, in order, merged', async () => {
    const ask = vi.fn(async (v: string) => [song(v === 'v1' ? 10 : 11), song(12)])
    const got = await crowdOf(['v1', 'v2'], ask)
    expect(ask.mock.calls.map((c) => c[0])).toEqual(['v1', 'v2'])
    expect(got.find((c) => c.track.id === -12)?.votes).toBe(2)
  })
  it('a refusal ends the crowd for this pick: nothing from it, no further request', async () => {
    const ask = vi.fn().mockResolvedValueOnce([song(1)]).mockRejectedValueOnce(new Error('Too Many Requests')).mockResolvedValue([song(2)])
    expect(await crowdOf(['a', 'b', 'c'], ask)).toEqual([])
    expect(ask).toHaveBeenCalledTimes(2)
    const first = vi.fn().mockRejectedValue(new Error('Sorry'))
    expect(await crowdOf(['a', 'b', 'c'], first)).toEqual([])
    expect(first).toHaveBeenCalledTimes(1)
  })
})

describe('fans might also like', () => {
  const top = (n: number) => Array.from({ length: 8 }, (_, i) => song(n * 10 + i))
  it('the top songs of the first 2 related artists, 5 each, placed after the radios’ best', async () => {
    const ask = vi.fn(async (name: string) => top(name === 'Justice' ? 1 : name === 'Air' ? 2 : 3))
    const got = await fansOf(['Justice', 'Air', 'Moby'], ask)
    expect(ask.mock.calls.map((c) => c[0])).toEqual(['Justice', 'Air'])
    expect(got).toHaveLength(10)
    expect(got.every((c) => c.votes === 1 && (c.rank ?? 0) >= 5)).toBe(true)
    expect(got.slice(0, 5).map((c) => c.track.id)).toEqual([-10, -11, -12, -13, -14])
  })
  it('no related artist: no request; a refusal: nothing and no further request', async () => {
    const none = vi.fn()
    expect(await fansOf([], none)).toEqual([])
    expect(none).not.toHaveBeenCalled()
    const ask = vi.fn().mockRejectedValue(new Error('Too Many Requests'))
    expect(await fansOf(['A', 'B'], ask)).toEqual([])
    expect(ask).toHaveBeenCalledTimes(1)
  })
})
