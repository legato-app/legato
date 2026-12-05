// How long each kind of wait usually lasts on this device, so the loading mark can pace itself (ui/LoadingMark.tsx).
// Kinds are kinds of page ("stats", "code:search"), never anything of the user's. This device only: never synced.
import { isObject, readStored, writeStored } from './stored'

/** The mark's own pace, the one to tune by eye (the owner: lively): one whole loop, one wave sliding by. */
export const LOOP_S = 2.2
export const WAVE_S = 0.9
/** The shortest loop a quick page gets. */
export const SHORTEST_LOOP_S = 1
/** A wait expected under this shows no mark (it would show its bottom edge and vanish), unless it drags this once. */
export const TOO_QUICK_S = 0.6
/** The mark waits this long before showing; the second one when the wait is expected to be too quick for it. */
export const MARK_DELAY_S = 0.2
export const DRAGGING_DELAY_S = 1
/** Where in the loop the fill is complete (`loading-level` in styles.css). */
const FULL_AT = 0.66

const KEY = 'legato.loadTimes'
const MOST_KINDS = 100
/** Seconds by kind, the one measured last at the end. */
export type LoadTimes = Record<string, number>

const load = () => readStored<LoadTimes>(KEY, {}, isObject)

/** A running average: the newest wait counts for 0.3. Past the cap, the kinds measured longest ago go. */
export function withWait(times: LoadTimes, kind: string, seconds: number): LoadTimes {
  const { [kind]: before, ...others } = times
  const next = { ...others, [kind]: typeof before === 'number' ? before * 0.7 + seconds * 0.3 : seconds }
  return Object.fromEntries(Object.entries(next).slice(-MOST_KINDS))
}

export function expectedWait(kind: string): number | undefined {
  const seconds = load()[kind]
  return typeof seconds === 'number' ? seconds : undefined
}

/** The mark's pace for a wait expected to last `expected` seconds: when it shows, and its loop, full as the content
 * arrives. Expected quick: only after a second, at the usual loop. */
export function markPace(expected: number | undefined): { delay: number; loop: number } {
  if (expected === undefined) return { delay: MARK_DELAY_S, loop: LOOP_S }
  if (expected < TOO_QUICK_S) return { delay: DRAGGING_DELAY_S, loop: LOOP_S }
  return { delay: MARK_DELAY_S, loop: Math.min(LOOP_S, Math.max(SHORTEST_LOOP_S, (expected - MARK_DELAY_S) / FULL_AT)) }
}

/** When each kind last failed (`performance.now()`); `ANY`: a failure that names none. */
const failures = new Map<string, number>()
const ANY = '*'

/** What was waited for failed: a wait running now says nothing of how long a load lasts. */
export const waitFailed = (kind: string = ANY, at = performance.now()) => void failures.set(kind, at)

/** A wait of `kind` ran from `since` to `until` (`performance.now()`) and its content came. */
export function rememberWait(kind: string, since: number, until: number) {
  if ([kind, ANY].some((failed) => (failures.get(failed) ?? -1) >= since)) return
  writeStored(KEY, withWait(load(), kind, (until - since) / 1000))
}
