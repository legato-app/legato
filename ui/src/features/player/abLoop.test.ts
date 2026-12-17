import { expect, it } from 'vitest'
import { loopBack, loopClock, loopPress, nudged, pointTime } from './abLoop'

it('turns the song back to the loop start once its end is reached', () => {
  expect(loopBack(29_000, 10_000, 30_000)).toBeNull()
  expect(loopBack(30_000, 10_000, 30_000)).toBe(10_000)
  expect(loopBack(31_500, 10_000, 30_000)).toBe(10_000)
})

it('does nothing for half a loop, a too short one or a missing start', () => {
  expect(loopBack(50_000, 10_000, null)).toBeNull()
  expect(loopBack(50_000, null, 30_000)).toBeNull()
  expect(loopBack(50_000, 10_000, 10_500)).toBeNull()
})

it('goes start, end, clear on three presses of the loop key', () => {
  expect(loopPress(null, null)).toBe('start')
  expect(loopPress(5_000, null)).toBe('end')
  expect(loopPress(5_000, 20_000)).toBe('clear')
})

it('nudges a point inside the song, never closer to the other than the shortest loop', () => {
  expect(nudged(10_000, 30_000, false, -500, 60_000)).toBe(9_500)
  expect(nudged(200, null, false, -500, 60_000)).toBe(0)
  expect(nudged(29_000, 30_000, false, 500, 60_000)).toBe(29_000)
  expect(nudged(10_000, 11_200, true, -500, 60_000)).toBe(11_000)
  expect(nudged(10_000, 59_800, true, 500, 60_000)).toBe(60_000)
  expect(nudged(10_000, null, true, 500, 60_000)).toBeNull()
  expect(pointTime(62_549)).toBe('1:02.5')
})

it('runs the loop’s own clock from the last report, a few seconds at most', () => {
  expect(loopClock(10_000, 1_000, 1_800)).toBe(10_800)
  expect(loopClock(10_000, 1_000, 60_000)).toBe(15_000)
  expect(loopClock(10_000, 1_000, 900)).toBe(10_000)
})
