import { tr } from '../../../shared/i18n/i18n'
import type { RecapCard } from '../recapCards'
import { hours } from '../stats'
import { cellDelay, enterAfter, litCells } from './lights'

/** An unlit cell of the display, on its black. */
export const CELL_OFF = '#262626'

/** The glow of a lit cell: static. */
export const glow = (color: string) => ({ background: color, boxShadow: `0 0 8px color-mix(in srgb, ${color} 55%, transparent)` })

/** Columns of LED cells, the tallest in white with a mark under it. Read as one sentence. */
export function Meter({ meter, rows, color }: { meter: NonNullable<RecapCard['meter']>; rows: number; color: string }) {
  const { values, top, labels, topName } = meter
  const most = values[top]
  return (
    <div role="img" aria-label={tr('Most listening: {when}, {time}', { when: topName, time: hours(most) })} className="flex w-full gap-[3px]">
      {values.map((value, column) => {
        const lit = litCells(value, most, rows)
        const own = column === top ? '#FFFFFF' : color
        return (
          <div key={column} className="flex min-w-0 flex-1 flex-col gap-0.5">
            <div className="flex flex-col-reverse gap-0.5">
              {Array.from({ length: rows }, (_, row) => (
                <span key={row} className="h-[var(--cell,0.625rem)] rounded-[2px]" style={{ background: CELL_OFF }}>
                  {row < lit && <span className="recap-light block h-full rounded-[2px]" style={{ ...glow(own), ...enterAfter(cellDelay(column, row, top, values.length)) }} />}
                </span>
              ))}
            </div>
            <span className="h-0.5">{column === top && <span className="recap-light block h-full bg-white" style={enterAfter(cellDelay(column, rows, top, values.length))} />}</span>
            {/* A label may be wider than its column: it spills evenly over both sides. */}
            <span className={`flex h-3.5 justify-center font-mono text-[0.625rem] whitespace-nowrap ${column === top ? 'font-bold text-white' : 'text-white/60'}`}>{labels[column]}</span>
          </div>
        )
      })}
    </div>
  )
}
