import type { LibraryTrack } from '../../shared/api'
import { queued } from './queue'
import { similarForQueue } from './radio'
import { comingOwn, redrawsOnShuffle, withoutUnplayedDraws } from './redrawPlan'
import { markPicks, onShuffleToggle, usePlayer } from './store'

/** What the last redraw added, so that Shuffle off can take it out again: the queue's first song says it is still the same queue. */
let drawn: { head: LibraryTrack; fresh: Set<number> } | null = null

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
  const picks = await more(before.list, before.index, coming.length).catch(() => [] as LibraryTrack[])
  const now = usePlayer.getState()
  // The queue changed while the answer came (another song, another list, Shuffle off): what was asked is of no use.
  if (!picks.length || now.index !== before.index || now.list !== before.list || !now.shuffle) return
  const fresh = picks.map((_, k) => before.list.length + k)
  const gone = new Set(coming)
  const kept = now.order.filter((i) => !gone.has(i))
  markPicks(picks.map((t) => t.id))
  const list = [...before.list, ...picks]
  usePlayer.setState({ list, order: queued(kept, now.index, fresh, false, now.added) })
  drawn = { head: list[0], fresh: new Set(fresh) }
}

/** Shuffle turned off: the songs drawn that have not played go out, the ones they replaced are back. */
export function restoreDrawn(before: { order: number[]; index: number }) {
  const now = usePlayer.getState()
  if (!drawn || now.list[0] !== drawn.head) return void (drawn = null)
  usePlayer.setState({ order: withoutUnplayedDraws(now.order, before, drawn.fresh) })
  drawn = null
}

onShuffleToggle((before) => (usePlayer.getState().shuffle ? void redrawComing() : restoreDrawn(before)))
