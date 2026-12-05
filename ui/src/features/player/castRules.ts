import type { CastStatus } from '../../shared/api'
import { nextIndex, type Repeat } from './queue'

/** The speaker is asked every second: this near the end of the song is its end. */
const NEAR_END_MS = 2000
/** Answers "stopped" before it ever played: it takes a moment to start, past this many it won't. */
const START_PATIENCE = 10

/** What the device has said of the song cast so far. */
export interface Heard {
  played: boolean
  positionMs: number | null
  durationMs: number | null
  /** "Stopped" answers before it ever played. */
  waited: number
}

export const NOTHING_HEARD: Heard = { played: false, positionMs: null, durationMs: null, waited: 0 }

/** One answer more: the song is still on, it ended by itself, or it was stopped over there (or never started). */
export function hear(before: Heard, status: CastStatus): [Heard, 'on' | 'ended' | 'stopped'] {
  if (status.state !== 'STOPPED' && status.state !== 'NO_MEDIA_PRESENT') {
    const heard = { ...before, played: before.played || status.state === 'PLAYING', positionMs: status.positionMs ?? before.positionMs, durationMs: status.durationMs ?? before.durationMs }
    return [heard, 'on']
  }
  if (!before.played) return [{ ...before, waited: before.waited + 1 }, before.waited + 1 < START_PATIENCE ? 'on' : 'stopped']
  // Many devices answer 0:00 once stopped: then the last place heard counts.
  const at = status.positionMs || before.positionMs
  const length = status.durationMs ?? before.durationMs
  return [before, at !== null && length !== null && length - at <= NEAR_END_MS ? 'ended' : 'stopped']
}

/** The song after the one cast, as the queue plays it (repeat one: itself), and whether it can be cast. Null: the end. */
export function afterCast(order: number[], index: number, repeat: Repeat, local: (index: number) => boolean, skip?: (index: number) => boolean): { index: number; local: boolean } | null {
  const next = nextIndex(order, index, 1, repeat, true, skip)
  return next === null ? null : { index: next, local: local(next) }
}
