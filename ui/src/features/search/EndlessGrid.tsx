import { useVirtualizer } from '@tanstack/react-virtual'
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'

const ROW_HEIGHT = 56

/** Columns of cards at least `width` wide; two at least, on the narrowest phone too. */
const columnsOf = (room: number, width: number) => Math.max(2, Math.floor(room / width))

/**
 * Results inside the page's own scroll box (`scroller`), whatever stands above them: only the rows in view are drawn.
 * `cardWidth`: a grid of cards; without it, one song a row, about `ROW_HEIGHT` tall. `render` draws an `li`.
 */
export function EndlessGrid<T>({ scroller, items, cardWidth, render }: { scroller: HTMLElement; items: T[]; cardWidth?: number; render: (item: T) => ReactNode }) {
  const box = useRef<HTMLUListElement>(null)
  const [{ width, top }, setPlace] = useState({ width: 0, top: 0 })
  useLayoutEffect(() => {
    const el = box.current!
    const measure = () => {
      const top = Math.round(el.getBoundingClientRect().top - scroller.getBoundingClientRect().top + scroller.scrollTop)
      setPlace((last) => (last.width === el.clientWidth && last.top === top ? last : { width: el.clientWidth, top }))
    }
    // The page's content too: what stands above may grow.
    const sizes = new ResizeObserver(measure)
    sizes.observe(el)
    sizes.observe(scroller.firstElementChild!)
    return () => sizes.disconnect()
  }, [scroller])
  const columns = cardWidth ? columnsOf(width, cardWidth) : 1
  const rows = useVirtualizer({ count: Math.ceil(items.length / columns), getScrollElement: () => scroller, estimateSize: () => (cardWidth ? width / columns + 84 : ROW_HEIGHT), overscan: cardWidth ? 2 : 8, scrollMargin: top })
  return (
    // One list for a screen reader, not one a row.
    <ul ref={box} className="relative" style={{ height: rows.getTotalSize() }}>
      {width > 0 &&
        rows.getVirtualItems().map((row) => (
          <div key={`${row.key}-${columns}`} data-index={row.index} ref={rows.measureElement} className="absolute inset-x-0 grid" style={{ top: row.start - top, gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
            {items.slice(row.index * columns, (row.index + 1) * columns).map(render)}
          </div>
        ))}
    </ul>
  )
}
