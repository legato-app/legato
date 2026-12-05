import { trackArt } from '../../../shared/art'
import { Cover } from '../../../shared/ui/Cover'
import type { RecapCard } from '../recapCards'
import { enterAfter, PICTURE_MS } from './lights'

/** The twelve months: each one's song as its cover, an empty place for a month without. A phone, or a scene box too
 *  small to read them, says the titles to screen readers only. */
export function MonthTiles({ tiles, secondText }: { tiles: NonNullable<RecapCard['tiles']>; secondText: string }) {
  return (
    <ul className="grid w-full grid-cols-4 gap-x-2.5 gap-y-2">
      {tiles.map((tile, month) => (
        <li key={month} className="recap-in flex min-w-0 flex-col gap-1" style={enterAfter(PICTURE_MS + month * 30)}>
          {tile.track ? <Cover title={tile.title ?? ''} art={trackArt(tile.track)} size={128} className="h-auto! w-full! aspect-square" eager /> : <span aria-hidden className="aspect-square w-full rounded-cover border border-current opacity-25" />}
          <span className="font-mono text-[0.625rem] uppercase" style={{ color: secondText }}>
            {tile.label}
          </span>
          {tile.title && <span className="truncate text-xs font-bold phone:sr-only @max-md:sr-only">{tile.title}</span>}
        </li>
      ))}
    </ul>
  )
}
