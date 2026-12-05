import { trackArt } from '../../../shared/art'
import { Cover } from '../../../shared/ui/Cover'
import type { RecapCard } from '../recapCards'
import { enterAfter, PICTURE_MS } from './lights'
import { WALL } from './scenes'

/** The twelve months: each one's song as its cover, an empty place for a month without. A phone, or a scene box too
 *  small to read them, says the titles to screen readers only. */
export function MonthTiles({ tiles, secondText }: { tiles: NonNullable<RecapCard['tiles']>; secondText: string }) {
  const type = `clamp(8px, ${WALL.type}cqw, 13px)`
  return (
    <ul className="grid w-full grid-cols-4" style={{ columnGap: `${WALL.columnGap}cqw`, rowGap: `${WALL.rowGap}cqw` }}>
      {tiles.map((tile, month) => (
        <li key={month} className="recap-in flex min-w-0 flex-col" style={{ gap: `${WALL.gap}cqw`, ...enterAfter(PICTURE_MS + month * 30) }}>
          {tile.track ? <Cover title={tile.title ?? ''} art={trackArt(tile.track)} size={128} className="h-auto! w-full! aspect-square" eager /> : <span aria-hidden className="aspect-square w-full border border-current" style={{ borderWidth: `${WALL.line}cqw`, borderRadius: `${WALL.corner}cqw`, opacity: WALL.emptyOpacity }} />}
          <span className="font-mono leading-none uppercase" style={{ color: secondText, fontSize: type, height: `${WALL.label}cqw` }}>
            {tile.label}
          </span>
          {/* Kept when empty: every row of the wall is as tall. */}
          <span className="truncate leading-tight font-bold phone:sr-only @max-md:sr-only" style={{ fontSize: type, height: `${WALL.title}cqw` }}>
            {tile.title}
          </span>
        </li>
      ))}
    </ul>
  )
}
