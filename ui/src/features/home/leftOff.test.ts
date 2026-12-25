import { describe, expect, it } from 'vitest'
import type { LibraryPlaylist, LibraryTrack, Play } from '../../shared/api'
import { leftInSession, leftOff } from './leftOff'

const song = (id: number, durationMs = 200_000): LibraryTrack => ({ id, added: id, addedAt: null, title: `Song ${id}`, artist: 'Artist', album: null, durationMs, isrc: null, ids: { youtube: `video${id}` } })
const playlist = (id: number): LibraryPlaylist => ({ id, source: 'local', sourceId: `${id}`, name: `List ${id}`, trackCount: 3, custom: true, newestFirst: false, orderManual: false })
const book = song(9, 3_600_000)
const tracks = [1, 2, 3, 4, 5, 6].map((id) => song(id)).concat(book)
const lists: Record<number, number[]> = { 1: [1, 2, 3], 2: [4, 5, 6] }
const library = {
  tracks,
  playlists: [playlist(1), playlist(2)],
  songsOf: ({ id }: LibraryPlaylist) => lists[id].map((one) => tracks.find((track) => track.id === one)!),
  points: {},
  places: {},
  canPlay: () => true,
}
const heard = (trackId: number, startedAt: number, fromId?: number, listenedMs = 200_000): Play => ({ trackId, startedAt, listenedMs, completed: listenedMs >= 180_000, ...(fromId !== undefined && { fromKind: 'playlist', fromId }) })
const found = (...args: Parameters<typeof leftOff>) => {
  const left = leftOff(...args)
  return left && { list: left.playlistId, song: left.songs[left.at].id, ms: left.ms }
}

describe('what was left half-way, from the history', () => {
  it('is the last playlist left before its end, at the song it stopped at and the time heard of it', () => {
    expect(found([heard(4, 10, 2, 50_000), heard(1, 20, 1), heard(2, 30, 1, 70_000)], library, {})).toEqual({ list: 1, song: 2, ms: 70_000 })
  })

  it('is at the place its song was left, not the time heard of it: they differ after a seek', () => {
    const plays = [heard(2, 30, 1, 20_000)]
    expect(found(plays, { ...library, places: { '2:30': 150_000 } }, {})).toEqual({ list: 1, song: 2, ms: 150_000 })
    // Heard twice over by going back in it: still not at its end.
    expect(found([{ ...heard(2, 30, 1, 190_000), completed: false }], { ...library, places: { '2:30': 40_000 } }, {})).toEqual({ list: 1, song: 2, ms: 40_000 })
  })

  it('goes on with the next song when the last one was heard whole', () => {
    expect(found([heard(1, 20, 1), heard(2, 30, 1)], library, {})).toEqual({ list: 1, song: 3, ms: 0 })
  })

  it('is nothing with no history, nor for a playlist heard to its end, whatever was left of it before', () => {
    expect(leftOff([], library, {})).toBeNull()
    expect(leftOff([heard(1, 10, 1, 40_000), heard(3, 20, 1)], library, {})).toBeNull()
    // The one before it shows.
    expect(found([heard(5, 5, 2, 40_000), heard(3, 20, 1)], library, {})).toEqual({ list: 2, song: 5, ms: 40_000 })
  })

  it('is never the playlist in the player', () => {
    const plays = [heard(4, 10, 2, 50_000), heard(2, 30, 1, 70_000)]
    expect(found(plays, library, { playlistId: 1, songId: 2 })).toEqual({ list: 2, song: 4, ms: 50_000 })
    expect(leftOff([plays[1]], library, { playlistId: 1 })).toBeNull()
  })

  it('a song gone from the playlist, or the library: the one heard before it tells the place', () => {
    const plays = [heard(1, 10, 1), heard(4, 20, 1, 30_000), heard(77, 30, 1, 30_000)]
    expect(found(plays, library, {})).toEqual({ list: 1, song: 2, ms: 0 })
  })

  it('a playlist deleted since, and plays from other places, are passed over', () => {
    expect(leftOff([heard(1, 10, 8, 30_000), heard(2, 20, undefined, 30_000)], library, {})).toBeNull()
  })

  it('passes over what can’t play here, from its beginning', () => {
    expect(found([heard(1, 10, 1, 30_000)], { ...library, canPlay: ({ id }) => id !== 1 }, {})).toEqual({ list: 1, song: 2, ms: 0 })
    expect(leftOff([heard(1, 10, 1, 30_000)], { ...library, canPlay: () => false }, {})).toBeNull()
  })

  it('an audiobook, or any long song with a place kept, comes back alone at that place', () => {
    const points = { 't:9': { ms: 1_200_000, at: 1 } }
    const plays = [heard(4, 10, 2, 50_000), heard(9, 20, undefined, 90_000)]
    expect(found(plays, { ...library, points }, {})).toEqual({ list: undefined, song: 9, ms: 1_200_000 })
    // Finished (no place kept), or in the player: the playlist before it.
    expect(found(plays, library, {})?.list).toBe(2)
    expect(found(plays, { ...library, points }, { songId: 9 })?.list).toBe(2)
  })

  it('a long song of a playlist takes its kept place, not the time heard', () => {
    lists[1] = [1, 9, 3]
    expect(found([heard(9, 20, 1, 90_000)], { ...library, points: { 't:9': { ms: 1_200_000, at: 1 } } }, {})).toEqual({ list: 1, song: 9, ms: 1_200_000 })
    lists[1] = [1, 2, 3]
  })
})

describe('what was left half-way, from the saved session', () => {
  const queue = { list: [song(1), song(2), song(3)], index: 1, order: [2, 1, 0], shuffle: true, repeat: 'off' as const, positionMs: 60_000, from: 'List 1', fromKind: 'playlist' as const, fromId: 1 }

  it('is its queue in the order it plays, at its place', () => {
    const left = leftInSession(queue)!
    expect(left.songs.map(({ id }) => id)).toEqual([3, 2, 1])
    expect(left).toMatchObject({ at: 1, ms: 60_000, playlistId: 1, name: 'List 1', saved: queue })
    expect(leftInSession({ ...queue, order: [], fromKind: 'album', fromId: undefined })).toMatchObject({ at: 1, playlistId: undefined })
  })

  it('an order that no longer fits its songs is passed over', () => {
    expect(leftInSession({ ...queue, order: [1, 7, 0] })!.songs.map(({ id }) => id)).toEqual([1, 2, 3])
  })

  it('is nothing once its last song was heard', () => {
    expect(leftInSession({ ...queue, index: 0, positionMs: 199_000 })).toBeNull()
    expect(leftInSession({ ...queue, index: 0, positionMs: 20_000 })).not.toBeNull()
  })
})
