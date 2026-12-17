import { create } from 'zustand'
import { useStore } from '../../app/store'
import { note, report } from '../../shared/diag'
import { tr } from '../../shared/i18n/i18n'
import { songKey } from './effects'
import { usePlayer } from './store'

/**
 * A–B loop for practising: from the Live Editor's panel (Lite, which has none: the player's menu) or the L key, the moment now becomes the loop's start (A) or end
 * (B); at B the song goes back to A, until the loop is cleared or another song starts. A playback aid only: never saved
 * with the song's edit, a version, a preset or a `.lmix`. Done from the position the player reports (a quarter of a
 * second late for a file, so B is reached a moment after it), no change to the engine.
 */
export const useLoop = create<{ song: string | null; a: number | null; b: number | null }>(() => ({ song: null, a: null, b: null }))

/** Shortest loop, ms: a click twice is no loop. */
const MIN = 1000

/** Where to jump back to when the position has reached the loop's end, else null. */
export const loopBack = (pos: number, a: number | null, b: number | null): number | null => (a !== null && b !== null && b - a >= MIN && pos >= b ? a : null)

const clock = (ms: number) => `${Math.floor(ms / 60_000)}:${String(Math.floor(ms / 1000) % 60).padStart(2, '0')}`

/** A point's time to the tenth, so a nudge shows. */
export const pointTime = (ms: number) => `${clock(ms)}.${Math.floor(ms / 100) % 10}`

/** A or B (`end`) moved by `by` ms, kept inside the song and a shortest loop away from the other one. */
export function nudged(a: number | null, b: number | null, end: boolean, by: number, durationMs: number): number | null {
  const point = end ? b : a
  if (point === null) return null
  const from = end && a !== null ? a + MIN : 0
  const to = !end && b !== null ? b - MIN : durationMs
  return Math.max(from, Math.min(to, point + by))
}

export function nudgeLoop(end: boolean, by: number) {
  const { now, durationMs } = usePlayer.getState()
  const { song, a, b } = useLoop.getState()
  if (!durationMs || song !== songKey(now)) return
  const point = nudged(a, b, end, by, durationMs)
  if (point !== null) useLoop.setState(end ? { b: point } : { a: point })
}

/** The loop's start (`end` false) or end (`end` true) at the moment now. */
export function markLoop(end: boolean) {
  const { now, positionMs } = usePlayer.getState()
  const song = songKey(now)
  if (!song) return
  const cur = useLoop.getState()
  // Another song's loop is gone.
  const [a, b] = cur.song === song ? [cur.a, cur.b] : [null, null]
  const ms = Math.round(positionMs)
  const next = end ? { a, b: ms } : { a: ms, b }
  if (next.a !== null && next.b !== null && next.b - next.a < MIN) return void useStore.getState().notify(tr('The loop’s end must come after its start.'), { kind: 'error' })
  useLoop.setState({ song, ...next })
  turnedBack = false
  if (next.a !== null && next.b !== null) report('info', 'playback', 'A–B loop set', `${pointTime(next.a)} to ${pointTime(next.b)}, ${usePlayer.getState().now?.via ?? 'nothing'}`)
  if (next.a !== null && next.b !== null) useStore.getState().notify(tr('Looping {a} to {b}', { a: clock(next.a), b: clock(next.b) }))
}

/** What one press of the loop key does: the first sets the start, the second the end, the third clears. */
export const loopPress = (a: number | null, b: number | null): 'start' | 'end' | 'clear' => (a === null ? 'start' : b === null ? 'end' : 'clear')

export function cycleLoop() {
  const { now } = usePlayer.getState()
  const { song, a, b } = useLoop.getState()
  // Another song's loop is none.
  const step = loopPress(song === songKey(now) ? a : null, song === songKey(now) ? b : null)
  if (step === 'clear') clearLoop()
  else markLoop(step === 'end')
}

export const clearLoop = () => useLoop.setState({ song: null, a: null, b: null })

// Dec 2026: a loop on a YouTube song played on past B, on a phone, where a local file's turned back. YouTube's embed
// tells its time about once a second, and less when Chromium throttles it (a phone): its reports alone may come late or
// not at all near B. The loop now runs on its own clock too, from the last report. The log says when it was set, turned
// back once, or left with its song.
let turnedBack = false

/** How far the loop's clock runs on past the last report, ms. */
const RUN_ON_MS = 5_000
/** After a seek back, a report still past B is the old time (YouTube answers late): not another seek this long, ms. */
const SEEK_SETTLE_MS = 1_500
/** The loop's clock looks this often while a loop is set and the song plays, ms. */
const LOOK_MS = 100

/** The position now, from the last report (`ms` at `at`) and the time since, `RUN_ON_MS` at most. */
export const loopClock = (ms: number, at: number, now: number) => ms + Math.min(RUN_ON_MS, Math.max(0, now - at))

/** Follows the player: the loop turns the song back at its end, and goes when the song changes. Returns cleanup. */
export function startLoop(): () => void {
  let report = { ms: usePlayer.getState().positionMs, at: performance.now() }
  let seekedAt = -Infinity
  const turnBack = (position: number) => {
    const loop = useLoop.getState()
    const back = loopBack(position, loop.a, loop.b)
    if (back === null || performance.now() - seekedAt < SEEK_SETTLE_MS) return
    if (!turnedBack) note('playback', 'A–B loop: back to its start')
    turnedBack = true
    seekedAt = performance.now()
    report = { ms: back, at: seekedAt }
    usePlayer.getState().seek(back)
  }
  const off = usePlayer.subscribe((s, before) => {
    if (s.positionMs !== before.positionMs) report = { ms: s.positionMs, at: performance.now() }
    const loop = useLoop.getState()
    if (loop.song === null) return
    if (songKey(s.now) !== loop.song) {
      if (loop.a !== null && loop.b !== null) note('playback', 'A–B loop: gone with its song')
      return clearLoop()
    }
    turnBack(s.positionMs)
  })
  const lookNow = () => {
    const s = usePlayer.getState()
    const loop = useLoop.getState()
    if (loop.song === null || !s.playing || s.bufferingId === s.playId || songKey(s.now) !== loop.song) return
    turnBack(loopClock(report.ms, report.at, performance.now()))
  }
  // Only while a whole loop is set: no timer the rest of the time.
  let look: ReturnType<typeof setInterval> | undefined
  const follow = ({ a, b }: { a: number | null; b: number | null }) => {
    clearInterval(look)
    look = a !== null && b !== null ? setInterval(lookNow, LOOK_MS) : undefined
  }
  follow(useLoop.getState())
  const offLoop = useLoop.subscribe(follow)
  return () => {
    off()
    offLoop()
    clearInterval(look)
  }
}
