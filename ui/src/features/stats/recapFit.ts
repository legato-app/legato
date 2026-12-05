// A slide that is taller than its room shrinks into it: it never scrolls, never meets the header or the keys hint.
import { useLayoutEffect, type RefObject } from 'react'

/** How much `content` px must shrink to stand in `room` px: 1 when it already does. */
export const fitScale = (room: number, content: number) => (content > room && content > 0 ? room / content : 1)

/** Keeps `content` scaled (from its top) to what `box` holds. `slide`: a new one is measured afresh. */
export function useFitHeight(box: RefObject<HTMLElement | null>, content: RefObject<HTMLElement | null>, slide: string) {
  useLayoutEffect(() => {
    const room = box.current
    const column = content.current
    if (!room || !column) return
    // offsetHeight ignores the scale: measuring after scaling gives the same answer.
    const fit = () => (column.style.scale = String(fitScale(room.clientHeight, column.offsetHeight)))
    const watch = new ResizeObserver(fit)
    watch.observe(room)
    watch.observe(column)
    fit()
    return () => watch.disconnect()
  }, [box, content, slide])
}
