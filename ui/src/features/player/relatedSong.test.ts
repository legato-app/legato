import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { SETTLE_MS, whenSettled } from './relatedSong'

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

const song = { video: 'paper', asked: undefined, playing: true, seen: true }

it('skipping through songs asks nothing; the one that stays is asked once', () => {
  const ask = vi.fn()
  for (const video of ['paper', 'low', 'tide']) {
    const skip = whenSettled({ ...song, video }, ask)
    vi.advanceTimersByTime(SETTLE_MS - 1)
    skip!()
  }
  expect(ask).not.toHaveBeenCalled()
  whenSettled({ ...song, video: 'stays' }, ask)
  vi.advanceTimersByTime(SETTLE_MS)
  expect(ask.mock.calls).toEqual([['stays']])
})

it('asks nothing paused, out of sight, without a YouTube version, or for the song already shown', () => {
  const ask = vi.fn()
  for (const change of [{ playing: false }, { seen: false }, { video: undefined }, { asked: 'paper' }]) expect(whenSettled({ ...song, ...change }, ask)).toBeUndefined()
  vi.advanceTimersByTime(SETTLE_MS * 2)
  expect(ask).not.toHaveBeenCalled()
})
