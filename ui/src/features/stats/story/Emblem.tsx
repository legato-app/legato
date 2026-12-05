import type { Personality } from '../recap'
import { EMBLEMS } from './emblems'
import { enterAfter, PICTURE_MS } from './lights'
import { CELL_OFF, glow } from './Meter'

/** The personality drawn in dots on the display. Its name is the slide's title: nothing to read here. */
export function Emblem({ personality, color }: { personality: Personality; color: string }) {
  return (
    <div aria-hidden className="grid w-44 grid-cols-12 gap-[3px] phone:w-40">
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
