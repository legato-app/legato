import { describe, expect, it } from 'vitest'
import { historyRows } from './days'

// Local times: the grouping follows this device's days.
const at = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute).getTime()
const play = (ms: number, trackId = ms, completed = true) => ({ trackId, startedAt: ms / 1000, listenedMs: 1000, completed })

describe('history rows', () => {
  it('names today and yesterday, splits at local midnight, keeps each play’s place', () => {
    const plays = [play(at(26, 0, 1)), play(at(25, 23, 59)), play(at(25, 8)), play(at(20, 12))]
    expect(historyRows(plays, at(26, 9)).map((row) => (row.kind === 'day' ? (row.name ?? new Date(row.day).getDate()) : row.index))).toEqual(['today', 0, 'yesterday', 1, 2, 20, 3])
  })
  it('keeps one row for a song played several times in a row on a day', () => {
    const plays = [
      // Today: song 1 three times (one skipped), song 2 twice (both skipped), song 1 again.
      play(at(26, 8), 1, false),
      play(at(26, 7), 1),
      play(at(26, 6), 1),
      play(at(26, 5), 2, false),
      play(at(26, 4), 2, false),
      play(at(26, 3), 1),
      // Yesterday starts with the same song: a row of its own.
      play(at(25, 23), 1),
    ]
    const rows = historyRows(plays, at(26, 9)).flatMap((row) => (row.kind === 'play' ? [[row.index, row.play.trackId, row.count, row.skipped, row.play.startedAt]] : []))
    expect(rows).toEqual([
      [0, 1, 3, false, at(26, 8) / 1000],
      [1, 2, 2, true, at(26, 5) / 1000],
      [2, 1, 1, false, at(26, 3) / 1000],
      [3, 1, 1, false, at(25, 23) / 1000],
    ])
  })
  it('has nothing to show without plays', () => {
    expect(historyRows([], at(26, 9))).toEqual([])
  })
})
