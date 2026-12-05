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
  /** The last answer: it was playing, and when its place was said (ms). */
  playing: boolean
  heardAt: number
  /** "Stopped" answers before it ever played. */
  waited: number
}

export const NOTHING_HEARD: Heard = { played: false, positionMs: null, durationMs: null, playing: false, heardAt: 0, waited: 0 }

/** One answer more: the song is still on, it ended by itself, or it was stopped over there (or never started). */
export function hear(before: Heard, status: CastStatus, now: number): [Heard, 'on' | 'ended' | 'stopped'] {
  if (status.state !== 'STOPPED' && status.state !== 'NO_MEDIA_PRESENT') {
    const playing = status.state === 'PLAYING'
    const heard = { ...before, played: before.played || playing, playing, positionMs: status.positionMs ?? before.positionMs, durationMs: status.durationMs ?? before.durationMs, heardAt: status.positionMs === null ? before.heardAt : now }
    return [heard, 'on']
  }
  if (!before.played) return [{ ...before, waited: before.waited + 1 }, before.waited + 1 < START_PATIENCE ? 'on' : 'stopped']
  // Many devices answer 0:00 once stopped: then the last place heard counts, and the time it went on playing since (a
  // second between questions, whole seconds, a slow device).
  const since = before.playing ? now - before.heardAt : 0
  const at = status.positionMs || (before.positionMs === null ? null : before.positionMs + since)
  const length = status.durationMs ?? before.durationMs
  return [before, at !== null && length !== null && length - at <= NEAR_END_MS ? 'ended' : 'stopped']
}

/** The song after the one cast, as the queue plays it (repeat one: itself), and whether it can be cast. Null: the end. */
export function afterCast(order: number[], index: number, repeat: Repeat, castable: (index: number) => boolean, skip?: (index: number) => boolean): { index: number; castable: boolean } | null {
  const next = nextIndex(order, index, 1, repeat, true, skip)
  return next === null ? null : { index: next, castable: castable(next) }
}
