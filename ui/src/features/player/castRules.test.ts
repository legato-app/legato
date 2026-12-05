import { describe, expect, it } from 'vitest'
import type { CastStatus } from '../../shared/api'
import { afterCast, hear, NOTHING_HEARD } from './castRules'

const said = (state: string, positionMs: number | null = null, durationMs: number | null = null): CastStatus => ({ state, positionMs, durationMs, volume: null })

/** The verdict on the last of a row of answers. */
const verdict = (...answers: CastStatus[]) => {
  let heard = NOTHING_HEARD
  let turn = 'on'
  for (const answer of answers) [heard, turn] = hear(heard, answer, 0)
  return turn
}

describe('has the song cast ended', () => {
  it('has when it played, then stopped near its end', () => {
    expect(verdict(said('PLAYING', 178_500, 180_000), said('STOPPED', 179_000, 180_000))).toBe('ended')
    // Stopped and back to 0:00, or saying nothing more.
    expect(verdict(said('PLAYING', 179_000, 180_000), said('STOPPED', 0, null))).toBe('ended')
    expect(verdict(said('PLAYING', 179_000, 180_000), said('NO_MEDIA_PRESENT'))).toBe('ended')
  })

  it('was stopped over there when it was not near the end, or says no place', () => {
    expect(verdict(said('PLAYING', 60_000, 180_000), said('STOPPED', 0, 180_000))).toBe('stopped')
    expect(verdict(said('PLAYING'), said('STOPPED'))).toBe('stopped')
  })

  it('counts the time it played on since the last place was said', () => {
    const [heard] = hear(NOTHING_HEARD, said('PLAYING', 177_400, 180_000), 10_000)
    expect(hear(heard, said('STOPPED', 0, 180_000), 11_300)[1]).toBe('ended')
    expect(hear(heard, said('STOPPED', 0, 180_000), 10_000)[1]).toBe('stopped')
    // Paused: it went nowhere since.
    const [paused] = hear(NOTHING_HEARD, said('PLAYING', 100_000, 180_000), 0)
    const [still] = hear(paused, said('PAUSED_PLAYBACK', 100_000, 180_000), 1_000)
    expect(hear(still, said('STOPPED', 0, 180_000), 90_000)[1]).toBe('stopped')
  })

  it('is on while it starts, plays or waits, for a while only before it ever plays', () => {
    expect(verdict(said('STOPPED', 0, 180_000), said('TRANSITIONING'), said('PLAYING', 1_000, 180_000))).toBe('on')
    expect(verdict(said('PLAYING', 179_000, 180_000), said('PAUSED_PLAYBACK', 179_000, 180_000))).toBe('on')
    expect(verdict(...Array.from({ length: 9 }, () => said('STOPPED')))).toBe('on')
    expect(verdict(...Array.from({ length: 10 }, () => said('STOPPED')))).toBe('stopped')
  })
})

describe('what comes after the song cast', () => {
  const yours = (index: number) => index !== 2

  it('is the next in play order, and says whether it can be cast', () => {
    expect(afterCast([0, 1, 2], 0, 'off', yours)).toEqual({ index: 1, castable: true })
    expect(afterCast([0, 1, 2], 1, 'off', yours)).toEqual({ index: 2, castable: false })
    expect(afterCast([1, 0], 1, 'off', yours)).toEqual({ index: 0, castable: true })
  })

  it('follows the repeat setting and stops at the end', () => {
    expect(afterCast([0, 1, 2], 2, 'off', yours)).toBeNull()
    expect(afterCast([0, 1, 2], 2, 'all', yours)).toEqual({ index: 0, castable: true })
    expect(afterCast([0, 1, 2], 1, 'one', yours)).toEqual({ index: 1, castable: true })
  })
})
