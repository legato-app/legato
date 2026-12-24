import { RESUME_STORE, type Points } from './resumePoints'
import { BOOK_SPEED_STORE, type Speeds } from '../books/speed'
import { isObject, readStored, writeStored } from '../../shared/stored'

/** The songs folded into another, (old id, kept id), as the library says them (`Library::merged_ids`): each pair already ends at the song that is kept now. */
export type Merged = readonly (readonly [number, number])[]

/**
 * The map with what is kept for `t:<old id>` moved to `t:<kept id>` (a file linked to its song, two songs merged: the
 * old id is gone from the library). The kept song's own entry stays unless `older` says it is the older of the two.
 * Null when nothing moved.
 */
export function followMerged<Value>(map: Record<string, Value>, merged: Merged, older: (kept: Value, moved: Value) => boolean): Record<string, Value> | null {
  let out: Record<string, Value> | null = null
  for (const [from, to] of merged) {
    const source = `t:${from}`
    if (!(source in map) || from === to) continue
    out ??= { ...map }
    const target = `t:${to}`
    if (!(target in out) || older(out[target], out[source])) out[target] = out[source]
    delete out[source]
  }
  return out
}

// Songs folded into another since the app started or before, as the library said last: a queue still names the old ids.
const kept = new Map<number, number>()
/** The library id of a song now: the one it was folded into, else its own. */
export const keptId = (id: number) => kept.get(id) ?? id

/** The resume points and the books' speeds follow the songs that were merged, once: a point is the newer of the two, a speed the kept song's own first. */
export function followMergedSongs(merged: Merged) {
  if (!merged.length) return
  for (const [from, to] of merged) kept.set(from, to)
  const points = followMerged(readStored<Points>(RESUME_STORE, {}, isObject), merged, (kept, moved) => moved.at > kept.at)
  if (points) writeStored(RESUME_STORE, points)
  const speeds = followMerged(readStored<Speeds>(BOOK_SPEED_STORE, {}, isObject), merged, () => false)
  if (speeds) writeStored(BOOK_SPEED_STORE, speeds)
}

/**
 * Drops what is kept for songs removed from the library: the library gives the last removed song's id to the next one
 * added, which would start where the other was left, at its speed.
 * shortcut: only removals by hand, songs a sync or a rescan takes out keep their entries.
 */
export function forgetSongs(ids: readonly number[]) {
  for (const store of [RESUME_STORE, BOOK_SPEED_STORE]) {
    const map = readStored<Record<string, unknown>>(store, {}, isObject)
    const gone = ids.map((id) => `t:${id}`).filter((key) => key in map)
    if (!gone.length) continue
    for (const key of gone) delete map[key]
    writeStored(store, map)
  }
}
