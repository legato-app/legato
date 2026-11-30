/** The history page's rows: each day's name, then its songs played, one row for a song several times in a row. */
import type { Play } from '../../shared/api'

export type HistoryRow =
  /** `day`: that day's local midnight (ms). */
  | { kind: 'day'; day: number; name: 'today' | 'yesterday' | null }
  | PlayRow

export type PlayRow = {
  kind: 'play'
  /** The newest of the row's plays. */
  play: Play
  /** Plays of the song in a row that day. */
  count: number
  /** Every one of them skipped. */
  skipped: boolean
  /** Its place among the play rows: where playing from it starts. */
  index: number
}

const midnight = (ms: number) => new Date(ms).setHours(0, 0, 0, 0)

/** `plays` newest first → rows, grouped by the day they started on, in this device's time. */
export function historyRows(plays: Play[], now: number): HistoryRow[] {
  const today = midnight(now)
  // Through a date, not minus 24 h: a clock change makes a day 23 or 25 hours.
  const yesterday = midnight(today - 1)
  const rows: HistoryRow[] = []
  let day: number | null = null
  let last: PlayRow | null = null
  let index = 0
  for (const play of plays) {
    const of = midnight(play.startedAt * 1000)
    if (of !== day) {
      day = of
      last = null
      rows.push({ kind: 'day', day, name: day === today ? 'today' : day === yesterday ? 'yesterday' : null })
    }
    if (last?.play.trackId === play.trackId) {
      last.count++
      last.skipped &&= !play.completed
      continue
    }
    last = { kind: 'play', play, count: 1, skipped: !play.completed, index: index++ }
    rows.push(last)
  }
  return rows
}
