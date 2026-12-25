import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { LibraryTrack } from '../../shared/api'

const made = vi.hoisted(() => vi.fn())
const [groupArtists, groupAlbums] = vi.hoisted(() => [vi.fn(() => []), vi.fn(() => [])])
vi.mock('./match', () => ({ formOf: made }))
vi.mock('../library/filter', () => ({ groupArtists, groupAlbums }))

const songs = (from: number, n: number) => Array.from({ length: n }, (_, i) => ({ id: from + i })) as LibraryTrack[]

describe('a library searched as you type', () => {
  // Each song takes 1 ms.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
    vi.resetModules()
    let ms = 0
    vi.stubGlobal('performance', { now: () => ms })
    made.mockReset().mockImplementation(() => ms++)
  })
  afterEach(() => {
    made.mockReset()
    vi.unstubAllGlobals()
    vi.useRealTimers()
  })

  it('waits for the pause between two letters, then is made ready a bit at a time', async () => {
    const { whenReady } = await import('./prepare')
    const [library, ready] = [songs(0, 5000), vi.fn()]
    const cancel = whenReady(library, ready)
    vi.advanceTimersByTime(9)
    expect(made).not.toHaveBeenCalled()
    vi.advanceTimersToNextTimer()
    expect(made).toHaveBeenCalledTimes(50)
    // Another letter: what was made stays made.
    cancel()
    whenReady(library, ready)
    vi.runAllTimers()
    expect([made.mock.calls.length, ready.mock.calls.length]).toEqual([5000, 1])
  })

  it('makes its artists and albums once, whoever asks', async () => {
    const { groupsOf, whenReady } = await import('./prepare')
    const library = songs(0, 10)
    groupArtists.mockClear()
    whenReady(library, () => {})
    vi.runAllTimers()
    expect(groupsOf(library).artists).toBe(groupsOf(library).artists)
    expect(groupArtists).toHaveBeenCalledTimes(1)
  })
})
