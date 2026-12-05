import { tr } from '../../../shared/i18n/i18n'
import type { RecapCard } from '../recapCards'
import { hours } from '../stats'
import { cellDelay, enterAfter, litCells } from './lights'
import { METER } from './scenes'

/** An unlit cell of the display, on its black. */
export const CELL_OFF = '#262626'

/** The glow of a lit cell: static. */
export const glow = (color: string) => ({ background: color, boxShadow: `0 0 8px color-mix(in srgb, ${color} 55%, transparent)` })

/** Columns of LED cells, the tallest in white with a mark under it. Read as one sentence. */
export function Meter({ meter, rows, color }: { meter: NonNullable<RecapCard['meter']>; rows: number; color: string }) {
  const { values, top, labels, topName } = meter
  const most = values[top]
  // Sizes in cqw: the whole meter follows the box it stands in (scenes.ts).
  const cell = `${(METER.cells - (rows - 1) * METER.cellGap) / rows}cqw`
  const rowGap = `${METER.cellGap}cqw`
  return (
    <div role="img" aria-label={tr('Most listening: {when}, {time}', { when: topName, time: hours(most) })} className="flex w-full gap-[0.5cqw]">
      {values.map((value, column) => {
        const lit = litCells(value, most, rows)
        const own = column === top ? '#FFFFFF' : color
        return (
          <div key={column} className="flex min-w-0 flex-1 flex-col" style={{ gap: rowGap }}>
            <div className="flex flex-col-reverse" style={{ gap: rowGap }}>
              {Array.from({ length: rows }, (_, row) => (
                <span key={row} className="rounded-[2px]" style={{ height: cell, background: CELL_OFF }}>
                  {row < lit && <span className="recap-light block h-full rounded-[2px]" style={{ ...glow(own), ...enterAfter(cellDelay(column, row, top, values.length)) }} />}
                </span>
              ))}
            </div>
            <span style={{ height: `${METER.mark}cqw` }}>{column === top && <span className="recap-light block h-full bg-white" style={enterAfter(cellDelay(column, rows, top, values.length))} />}</span>
            {/* A label may be wider than its column: it spills evenly over both sides. */}
            <span className={`flex items-center justify-center font-mono text-[clamp(7px,2.4cqw,13px)] leading-none whitespace-nowrap ${column === top ? 'font-bold text-white' : 'text-white/60'}`} style={{ height: `${METER.label}cqw` }}>
              {labels[column]}
            </span>
          </div>
        )
      })}
    </div>
  )
}
