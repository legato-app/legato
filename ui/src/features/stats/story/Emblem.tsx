import type { Personality } from '../recap'
import { EMBLEMS } from './emblems'
import { enterAfter, PICTURE_MS } from './lights'
import { glow } from './Meter'
import { CELL_OFF, EMBLEM_GAP } from './scenes'

/** The personality drawn in dots on the display. Its name is the slide's title: nothing to read here. */
export function Emblem({ personality, color }: { personality: Personality; color: string }) {
  return (
    // A picture: never flipped with a right-to-left language.
    <div aria-hidden dir="ltr" className="grid w-full grid-cols-12" style={{ gap: `${EMBLEM_GAP}cqw` }}>
      {EMBLEMS[personality].flatMap((line, row) =>
        [...line].map((dot, column) => (
          <span key={`${row}-${column}`} className="aspect-square rounded-full" style={{ background: CELL_OFF }}>
            {dot === '#' && <span className="recap-light block size-full rounded-full" style={{ ...glow(color), ...enterAfter(PICTURE_MS + row * 15) }} />}
          </span>
        )),
      )}
    </div>
  )
}
