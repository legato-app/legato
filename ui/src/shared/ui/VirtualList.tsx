import { useVirtualizer } from '@tanstack/react-virtual'
import { useEffect, useRef, type ReactNode } from 'react'
import { grownRow, useTextZoom } from '../textZoom'

/** Rows of one height, virtualized (Artists: thousands at 50k songs): `rowHeight` px, more with a text made larger from
 *  outside. `children` draws one row (role="listitem"). */
export function VirtualList<T>({ items, rowHeight, children, className = '' }: { items: T[]; rowHeight: number; children: (t: T, i: number) => ReactNode; className?: string }) {
  const box = useRef<HTMLDivElement>(null)
  const row = grownRow(rowHeight, useTextZoom())
  const v = useVirtualizer({ count: items.length, getScrollElement: () => box.current, estimateSize: () => row, overscan: 10 })
  useEffect(() => v.measure(), [row, v])
  return (
    <div ref={box} role="list" className={`min-h-0 flex-1 overflow-y-auto ${className}`}>
      <div className="relative" style={{ height: v.getTotalSize() }}>
        {v.getVirtualItems().map((r) => (
          <div key={r.key} className="absolute inset-x-0" style={{ top: r.start, height: row }}>
            {children(items[r.index], r.index)}
          </div>
        ))}
      </div>
    </div>
  )
}
