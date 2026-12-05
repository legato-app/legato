import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DRAGGING_DELAY_S, expectedWait, LOOP_S, MARK_DELAY_S, markPace, rememberWait, SHORTEST_LOOP_S, waitFailed, withWait } from './loadTimes'

beforeEach(() => {
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) })
})
afterEach(() => vi.unstubAllGlobals())

describe('the usual length of a wait', () => {
  it('is the first one measured, then moves toward the newer ones', () => {
    expect(expectedWait('stats')).toBeUndefined()
    rememberWait('stats', 0, 2000)
    expect(expectedWait('stats')).toBe(2)
    rememberWait('stats', 0, 1000)
    expect(expectedWait('stats')).toBeCloseTo(1.7)
    for (let index = 0; index < 30; index++) rememberWait('stats', 0, 1000)
    expect(expectedWait('stats')).toBeCloseTo(1, 3)
  })

  it('does not count a wait that failed, by its kind or by none', () => {
    waitFailed('mixes', 150)
    rememberWait('mixes', 100, 200)
    expect(expectedWait('mixes')).toBeUndefined()
    waitFailed(undefined, 350)
    rememberWait('health', 300, 400)
    expect(expectedWait('health')).toBeUndefined()
    // An earlier failure says nothing of the next wait.
    rememberWait('mixes', 500, 1500)
    expect(expectedWait('mixes')).toBe(1)
  })

  it('keeps a hundred kinds, dropping those measured longest ago', () => {
    let times = {}
    for (let index = 0; index < 100; index++) times = withWait(times, `kind${index}`, 1)
    times = withWait(withWait(times, 'kind0', 1), 'one more', 1)
    expect(Object.keys(times)).toHaveLength(100)
    expect(times).toHaveProperty('kind0')
    expect(times).not.toHaveProperty('kind1')
  })
})

describe('the mark’s pace', () => {
  it('is the usual one without a measure', () => {
    expect(markPace(undefined)).toEqual({ delay: MARK_DELAY_S, loop: LOOP_S })
  })

  it('shows nothing for a quick wait, and the usual loop if it drags this once', () => {
    for (const quick of [0.1, 0.59]) expect(markPace(quick)).toEqual({ delay: DRAGGING_DELAY_S, loop: LOOP_S })
    expect(markPace(0.6).delay).toBe(MARK_DELAY_S)
  })

  it('is full as the content arrives, between its shortest and its usual', () => {
    expect(markPace(1.19).loop).toBeCloseTo(1.5)
    expect(markPace(0.6).loop).toBe(SHORTEST_LOOP_S)
    expect(markPace(9).loop).toBe(LOOP_S)
  })
})
