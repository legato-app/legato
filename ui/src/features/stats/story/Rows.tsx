import { trackArt } from '../../../shared/art'
import { Cover } from '../../../shared/ui/Cover'
import type { RecapRow } from '../recapCards'
import { enterAfter, PICTURE_MS } from './lights'

/** What follows the first: rank, cover (a disc for an artist), title and line under it, a value at the end. */
export function Rows({ rows, secondText }: { rows: RecapRow[]; secondText: string }) {
  return (
    <ul className="flex w-full max-w-md flex-col gap-2">
      {rows.map((row, at) => (
        <li key={`${at} ${row.title}`} className="recap-in flex items-center gap-3 data-gone:sr-only" data-gives="1" style={enterAfter(PICTURE_MS + at * 30)}>
          {row.rank && (
            <span className="w-4 shrink-0 text-center font-mono text-xs tabular-nums" style={{ color: secondText }}>
              {row.rank}
            </span>
          )}
          <Cover title={row.title} art={row.track ? trackArt(row.track) : []} size={36} className={row.round ? 'rounded-full!' : ''} eager />
          <span className="flex min-w-0 flex-1 flex-col">
            <span className="truncate text-[0.9375rem] font-bold">{row.title}</span>
            {row.sub && (
              <span className="truncate text-xs" style={{ color: secondText }}>
                {row.sub}
              </span>
            )}
          </span>
          {row.value && (
            <span className="shrink-0 font-mono text-xs tabular-nums" style={{ color: secondText }}>
              {row.value}
            </span>
          )}
        </li>
      ))}
    </ul>
  )
}
