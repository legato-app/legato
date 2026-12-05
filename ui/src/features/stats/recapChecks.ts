// Dec 2026: what no real history can hold, never what is only unusual. Nothing here proves a history is real: it only
// catches an edit that left it impossible (the story's last card and the shared picture say that much, no more).
import type { LibraryTrack, Play } from '../../shared/api'

/** Clocks differ between synced devices: a play this far ahead of now still stands. */
const AHEAD_MS = 5 * 60_000
/** A song restarted, rewound or looped (A–B) counts the same seconds again: its length says little below this many. */
const REPLAYS = 10
/** The fastest a song plays (effects.ts `rates`): a listen took at least its time divided by this. */
const TOP_SPEED = 4
/** Different songs that may start in one second (several devices, a sync). */
const SAME_SECOND = 3
const DAY_MS = 24 * 3_600_000

/** The most listens running at one moment, each for the shortest time on the clock it can have taken. */
function mostAtOnce(plays: Play[]): number {
  const starts = plays.map((play) => play.startedAt * 1000).sort((a, b) => a - b)
  const ends = plays.map((play) => play.startedAt * 1000 + play.listenedMs / TOP_SPEED).sort((a, b) => a - b)
  let most = 0
  for (let started = 0, ended = 0; started < starts.length; started++) {
    while (ended < ends.length && ends[ended] <= starts[started]) ended++
    most = Math.max(most, started + 1 - ended)
  }
  return most
}

/** False when `plays` holds something impossible. `otherDevices`: those Sync Mode knows beside this one. */
export function addsUp(plays: Play[], tracks: LibraryTrack[], otherDevices: number, now = Date.now()): boolean {
  // This device, the others, and one to spare: a clock set back once makes two sessions overlap.
  const atOnce = otherDevices + 2
  const lengths = new Map(tracks.map((track) => [track.id, track.durationMs]))
  const days = new Map<string, number>()
  const seconds = new Map<number, Set<number>>()
  for (const { trackId, startedAt, listenedMs, completed } of plays) {
    if (startedAt * 1000 > now + AHEAD_MS) return false
    // A finished song can have nothing heard: dragged to its end.
    if (listenedMs < 0 || (!listenedMs && !completed)) return false
    const length = lengths.get(trackId)
    if (length && listenedMs > length * REPLAYS + 30_000) return false
    const day = new Date(startedAt * 1000).toDateString()
    days.set(day, (days.get(day) ?? 0) + listenedMs)
    seconds.set(startedAt, (seconds.get(startedAt) ?? new Set()).add(trackId))
  }
  return [...days.values()].every((ms) => ms <= DAY_MS * atOnce) && [...seconds.values()].every((songs) => songs.size <= SAME_SECOND) && mostAtOnce(plays) <= atOnce
}
