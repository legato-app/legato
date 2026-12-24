import { describe, expect, it } from 'vitest'
import type { LibraryTrack } from '../../shared/api'
import { usePlayer } from './store'

const song = (id: number): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: 'Artist', album: null, durationMs: null, isrc: null, ids: { youtube: `video${id}` } })

describe('a relaunch, an update', () => {
  it('keeps the songs removed from Up next out, and rebuilds an order that does not fit its list', () => {
    const list = [song(7), song(8), song(9), song(10)]
    const back = (order: number[], index = 0) => {
      usePlayer.getState().resume({ list, index, order, added: [3], shuffle: false, repeat: 'off', positionMs: 0, paused: true })
      return usePlayer.getState()
    }
    // Two songs removed, one the user had queued: as saved, whichever version saved it.
    expect(back([0, 3])).toMatchObject({ order: [0, 3], added: [3] })
    // Everything after the current one cleared.
    expect(back([0, 1], 1).order).toEqual([0, 1])
    for (const junk of [[], [0, 4], [0, 1, 1], [1, 2]]) expect(back(junk)).toMatchObject({ order: [0, 1, 2, 3], added: [] })
  })
})

describe('Shuffle on, then off', () => {
  it('leaves the songs removed from Up next out both times', () => {
    usePlayer.setState({ shuffle: false, repeat: 'off' })
    usePlayer.getState().playTracks([song(1), song(2), song(3), song(4)], 0)
    usePlayer.getState().dequeue(1)
    usePlayer.getState().toggleShuffle()
    expect([...usePlayer.getState().order].sort()).toEqual([0, 2, 3])
    usePlayer.getState().toggleShuffle()
    expect(usePlayer.getState().order).toEqual([0, 2, 3])
  })
})

describe('several songs removed at once', () => {
  it('go in one change of the queue, the song that plays stays', () => {
    usePlayer.setState({ shuffle: false, repeat: 'off' })
    usePlayer.getState().playTracks([song(1), song(2), song(3), song(4)], 1)
    let changes = 0
    const off = usePlayer.subscribe((s, prev) => void (s.order !== prev.order && changes++))
    usePlayer.getState().dequeue([0, 1, 3])
    off()
    expect(usePlayer.getState().order).toEqual([1, 2])
    expect(changes).toBe(1)
  })
})
