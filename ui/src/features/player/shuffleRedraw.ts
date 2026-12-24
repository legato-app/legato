import type { LibraryTrack } from '../../shared/api'
import { queued } from './queue'
import { similarForQueue } from './radio'
import { comingOwn, redrawsOnShuffle, withoutUnplayedDraws } from './redrawPlan'
import { markPicks, onShuffleToggle, usePlayer } from './store'

/**
 * What the last redraw added, so that Shuffle off can take it out again: the queue's first song says it is still the same
 * queue. `gone`: the songs it replaced. `before` and `after`: the list without and with the songs drawn.
 */
let drawn: { head: LibraryTrack; fresh: Set<number>; gone: Set<number>; before: LibraryTrack[]; after: LibraryTrack[] } | null = null

/** The last ask and its answer: Shuffle toggled again and again at one song of one queue asks once (`searchpace`). */
let asked: { list: LibraryTrack[]; index: number; picks: Promise<LibraryTrack[]> } | null = null

/**
 * Shuffle just turned on in a queue that is not a list of its own: the songs still to come that the app chose are drawn
 * again, others than those shown (`similarForQueue` leaves out what the queue holds). The song playing, what was played
 * and what the user queued stay. One ask, no loop (`searchpace`): nothing new to be had (offline, a refusal) leaves the
 * reordered queue as it is.
 */
export async function redrawComing(more: (list: LibraryTrack[], index: number, max: number) => Promise<LibraryTrack[]> = similarForQueue): Promise<void> {
  const before = usePlayer.getState()
  if (!before.shuffle || !redrawsOnShuffle(before.fromKind) || before.now?.trackId === undefined) return
  const coming = comingOwn(before.order, before.index, before.added)
  if (!coming.length) return
  if (asked?.list !== before.list || asked.index !== before.index) asked = { list: before.list, index: before.index, picks: more(before.list, before.index, coming.length).catch(() => []) }
  const picks = await asked.picks
  const now = usePlayer.getState()
  // The queue changed while the answer came (another song, another list, Up next cleared or moved, Shuffle off): what was asked is of no use.
  if (!picks.length || now.index !== before.index || now.list !== before.list || now.order !== before.order || !now.shuffle) return
  const fresh = picks.map((_, k) => before.list.length + k)
  const gone = new Set(comingOwn(now.order, now.index, now.added))
  const kept = now.order.filter((i) => !gone.has(i))
  markPicks(picks.map((t) => t.id))
  const list = [...before.list, ...picks]
  usePlayer.setState({ list, order: queued(kept, now.index, fresh, false, now.added) })
  drawn = { head: list[0], fresh: new Set(fresh), gone, before: before.list, after: list }
}

/** Shuffle turned off: the songs drawn that have not played go out, the ones they replaced are back. */
export function restoreDrawn(before: { order: number[]; index: number }) {
  const now = usePlayer.getState()
  if (!drawn || now.list[0] !== drawn.head) return void (drawn = null)
  const { fresh, before: without, after } = drawn
  const order = withoutUnplayedDraws(now.order, before, fresh)
  // None of the drawn songs stays: the list from before is back (it does not grow), and with it the answer `asked` holds.
  usePlayer.setState(now.list === after && !order.some((i) => fresh.has(i)) ? { order, list: without } : { order })
  drawn = null
}

/** The songs replaced, as long as one drawn for them is still to come (Up next cleared: nothing to give back). */
function replaced(): readonly number[] {
  const { list, order, index } = usePlayer.getState()
  const waiting = drawn && list[0] === drawn.head && order.slice(order.indexOf(index) + 1).some((i) => drawn!.fresh.has(i))
  return waiting ? [...drawn!.gone] : []
}

onShuffleToggle((before) => (usePlayer.getState().shuffle ? void redrawComing() : restoreDrawn(before)), replaced)
