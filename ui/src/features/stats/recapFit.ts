// A slide that is taller than its room never scrolls, never meets the header or the hint: it shrinks into it, down to a
// floor that keeps its words readable. Under the floor its pieces give way first.
import { useLayoutEffect, type RefObject } from 'react'

export const FIT_FLOOR = 0.75

/** How much `content` px must shrink to stand in `room` px: 1 when it already does. */
export const fitScale = (room: number, content: number) => (content > room && content > 0 ? room / content : 1)

/** Makes the pieces give way, in the order given, until the rest stands at the floor or above; then its scale. */
export function giveWay(room: number, height: () => number, cuts: (() => void)[]): number {
  for (const cut of cuts) {
    if (fitScale(room, height()) >= FIT_FLOOR) break
    cut()
  }
  return fitScale(room, height())
}

/**
 * The pieces that may give way carry `data-gives`: 1 first (the rows), then 2 (the picture), then 3 (the figures);
 * among equals the last first. Each says in its own classes what `data-gone` does to it: words leave the eye only
 * (`sr-only`), a screen reader keeps them.
 */
const givingPieces = (column: HTMLElement) =>
  [...column.querySelectorAll<HTMLElement>('[data-gives]')].reverse().sort((one, other) => Number(one.dataset.gives) - Number(other.dataset.gives))

/** Keeps `content` fitted (scaled from its top) to what `box` holds. `slide`: a new one is measured afresh. */
export function useFitHeight(box: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, slide: string) {
  useLayoutEffect(() => {
    const room = box.current
    const column = content.current
    if (!room || !column) return
    const fit = () => {
      const pieces = givingPieces(column)
      pieces.forEach((piece) => piece.removeAttribute('data-gone'))
      const cuts = pieces.map((piece) => () => piece.setAttribute('data-gone', ''))
      // offsetHeight ignores the scale: measuring after scaling gives the same answer.
      column.style.scale = String(giveWay(room.clientHeight, () => column.offsetHeight, cuts))
    }
    const watch = new ResizeObserver(fit)
    watch.observe(room)
    watch.observe(column)
    fit()
    return () => watch.disconnect()
  }, [box, content, slide])
}
