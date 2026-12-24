import type { FromKind } from './fromLabel'

/**
 * Turning Shuffle on draws the songs still to come again when the queue is not a list of its own: a radio, a mix, an
 * artist walk, the Auto-DJ, a search or anything else with no place. A playlist, an album, an artist's songs and Songs (the
 * whole library) keep theirs, only reordered (docs/recommendation.md › Shuffle).
 */
export const redrawsOnShuffle = (kind: FromKind | undefined): boolean => kind === undefined || kind === 'radio' || kind === 'mix' || kind === 'walk' || kind === 'dj'

/** How many songs at most are drawn again at once. */
export const REDRAW_MAX = 30

/** The list indexes still to come that the app chose: after the current one, not queued by the user (`mine`), at most `max`. */
export function comingOwn(order: number[], index: number, mine: readonly number[], max = REDRAW_MAX): number[] {
  const at = order.indexOf(index)
  const own = new Set(mine)
  return at < 0 ? [] : order.slice(at + 1).filter((i) => !own.has(i)).slice(0, max)
}

/**
 * Shuffle turned off again after a redraw: the songs drawn that have not played yet go out of the order (the ones they
 * replaced are back, in list order, as the plain order has all of them). What was played, the song playing and what the
 * user queued are never touched. `before` is the order from before the toggle: what came up to the current song in it was played.
 */
export function withoutUnplayedDraws(order: number[], before: { order: number[]; index: number }, drawn: ReadonlySet<number>): number[] {
  const played = new Set(before.order.slice(0, before.order.indexOf(before.index) + 1))
  return order.filter((i) => !drawn.has(i) || played.has(i))
}
