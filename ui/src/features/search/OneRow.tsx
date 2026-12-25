import { useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { usePhone } from '../../shared/phone'

/** Enough to swipe through: Show all has the rest. */
const SWIPED = 20

/** Cards on one row: as many as fit at `width` px or more, none cut; the phone swipes through more. `render` draws an `li`. */
export function OneRow<T>({ items, width, render, label }: { items: T[]; width: number; render: (item: T) => ReactNode; label: string }) {
  const box = useRef<HTMLUListElement>(null)
  const [columns, setColumns] = useState(0)
  const phone = usePhone()
  useLayoutEffect(() => {
    const el = box.current!
    const measure = () => setColumns(Math.max(2, Math.floor(el.clientWidth / width)))
    const sizes = new ResizeObserver(measure)
    measure()
    sizes.observe(el)
    return () => sizes.disconnect()
  }, [width])
  return (
    // The cards' padding is the gap: covers line up with the title.
    <ul ref={box} aria-label={label} style={phone ? { gridAutoColumns: width } : { gridTemplateColumns: `repeat(${columns || 1}, minmax(0, 1fr))` }} className={`-mx-3 -mt-2 grid ${phone ? 'no-scrollbar grid-flow-col overflow-x-auto' : ''}`}>
      {(phone ? items.slice(0, SWIPED) : items.slice(0, columns)).map(render)}
    </ul>
  )
}
