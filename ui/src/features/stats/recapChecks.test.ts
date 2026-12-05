import { describe, expect, it } from 'vitest'
import type { LibraryTrack, Play } from '../../shared/api'
import { addsUp } from './recapChecks'

const MINUTE = 60_000
const NOW = new Date(2026, 11, 5, 18).getTime()
const tracks: LibraryTrack[] = [1, 2, 3, 4].map((id) => ({ id, added: id, addedAt: null, title: `Song ${id}`, artist: 'Artist', album: null, durationMs: 4 * MINUTE, isrc: null, ids: { youtube: `y${id}` } }))
/** A whole song, started `minute` minutes into 1 November 2026. */
const play = (minute: number, trackId = 1, listenedMs = 4 * MINUTE): Play => ({ trackId, startedAt: new Date(2026, 10, 1).getTime() / 1000 + minute * 60, listenedMs, completed: true })
const check = (plays: Play[], otherDevices = 0) => addsUp(plays, tracks, otherDevices, NOW)

describe('what a real history can’t hold', () => {
  it('finds nothing in a clean one, an empty one, a song dragged to its end', () => {
    expect(check([])).toBe(true)
    expect(check([play(0), play(4, 2), play(8, 3), { ...play(12), listenedMs: 0 }])).toBe(true)
  })

  it('refuses a play in the future, five minutes of clock apart', () => {
    const at = (ahead: number): Play => ({ ...play(0), startedAt: (NOW + ahead) / 1000 })
    expect(check([at(4 * MINUTE)])).toBe(true)
    expect(check([at(6 * MINUTE)])).toBe(false)
  })

  it('refuses more songs at once than the devices and one to spare', () => {
    const together = (songs: number) => Array.from({ length: songs }, (_, index) => play(index / 10, 1 + (index % 4)))
    expect([check(together(2)), check(together(3))]).toEqual([true, false])
    expect([check(together(3), 1), check(together(4), 1)]).toEqual([true, false])
  })

  it('lets a clock set back once pass: the hour is then listened twice', () => {
    const hour = Array.from({ length: 15 }, (_, index) => play(index * 4, 1 + (index % 4)))
    expect(check([...hour, ...hour.map((again) => ({ ...again, startedAt: again.startedAt + 90 }))])).toBe(true)
  })

  it('counts a song played at four times the speed for a quarter of its time', () => {
    expect(check(Array.from({ length: 20 }, (_, index) => play(index, 1 + (index % 4))))).toBe(true)
  })

  it('refuses a day of more than 24 hours for each device it could be', () => {
    // Five hours each, of a song of unknown length, two hours apart: never two at once.
    const long = (count: number) => Array.from({ length: count }, (_, index) => play(index * 120, 9, 300 * MINUTE))
    expect(check(long(9))).toBe(true)
    expect(check(long(10))).toBe(false)
    expect(check(long(10), 1)).toBe(true)
  })

  it('refuses a play far longer than its song, replays allowed, and an unknown length passes', () => {
    expect(check([play(0, 1, 40 * MINUTE)])).toBe(true)
    expect(check([play(0, 1, 41 * MINUTE)])).toBe(false)
    expect(check([play(0, 9, 41 * MINUTE)])).toBe(true)
  })

  it('refuses a play of no time that never finished, or of less than none', () => {
    expect(check([{ ...play(0), listenedMs: 0, completed: false }])).toBe(false)
    expect(check([{ ...play(0), listenedMs: -1 }])).toBe(false)
  })

  it('refuses more than three different songs started in the same second', () => {
    const same = (songs: number) => Array.from({ length: songs }, (_, index) => play(0, index + 1))
    expect(check(same(3), 4)).toBe(true)
    expect(check(same(4), 4)).toBe(false)
  })
})
