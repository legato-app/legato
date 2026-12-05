import { trackArt } from '../../../shared/art'
import { Cover } from '../../../shared/ui/Cover'
import type { RecapCard } from '../recapCards'
import { enterAfter, PICTURE_MS } from './lights'

/** The twelve months: each one's song as its cover, an empty place for a month without. The phone says the title to
 *  screen readers only. */
export function MonthTiles({ tiles, size, secondText }: { tiles: NonNullable<RecapCard['tiles']>; size: number; secondText: string }) {
  return (
    <ul className="flex w-full flex-wrap gap-x-2.5 gap-y-3">
      {tiles.map((tile, month) => (
        <li key={month} className="recap-in flex flex-col gap-1" style={{ width: size, ...enterAfter(PICTURE_MS + month * 30) }}>
          {tile.track ? <Cover title={tile.title ?? ''} art={trackArt(tile.track)} size={size} eager /> : <span aria-hidden className="rounded-cover border border-current opacity-25" style={{ width: size, height: size }} />}
          <span className="font-mono text-[0.625rem] uppercase" style={{ color: secondText }}>
            {tile.label}
          </span>
          {tile.title && <span className="truncate text-xs font-bold phone:sr-only">{tile.title}</span>}
        </li>
      ))}
    </ul>
  )
}
