// The story's objects: flat planes leaning one way, made of CSS. No filter, no blend, no canvas.
import { useCallback, useState, type ReactNode } from 'react'
import { trackArt } from '../../../shared/art'
import type { LibraryTrack } from '../../../shared/api'
import { Cover } from '../../../shared/ui/Cover'
import { Logo } from '../../../shared/ui/Logo'
import { COIN_EDGE, EDGE_DEPTH, EDGE_DROP, GROUND, METER, PLANE_EDGE, PLANE_MATRIX, RECORD, SHEEN, SLAB } from './scenes'

const SHINE = `linear-gradient(${SHEEN.angle}deg, ${SHEEN.stops.map(([at, color]) => `${color} ${at * 100}%`).join(', ')})`

/** A leaning plane: a darker copy just behind is its edge, a gradient on top its sheen. Fills its box. */
function Plane({ edge = PLANE_EDGE, shape = 'rounded-[3%]', children }: { edge?: string; shape?: string; children: ReactNode }) {
  return (
    <div className="relative size-full" style={{ transform: PLANE_MATRIX }}>
      <span className={`absolute inset-0 ${shape}`} style={{ background: edge, translate: `${-EDGE_DEPTH * 100}%` }} />
      <div className={`absolute inset-0 overflow-hidden ${shape}`}>{children}</div>
      <span className={`absolute inset-0 ${shape}`} style={{ background: SHINE }} />
    </div>
  )
}

/**
 * A song's cover filling its place, asked at the size that place has (a big plane on a fine screen gets the whole
 * picture). shortcut: measured as it appears, each slide anew; a window resized mid-slide waits for the next one.
 */
function Art({ track }: { track?: LibraryTrack }) {
  const [side, setSide] = useState(0)
  // The layout size: the plane's lean is a transform.
  const measure = useCallback((place: HTMLDivElement | null) => {
    if (place) setSide(Math.max(place.offsetWidth, place.offsetHeight))
  }, [])
  return (
    <div ref={measure} className="size-full">
      {side > 0 && <Cover title={track?.album ?? track?.title ?? ''} art={track ? trackArt(track) : []} size={side} className="size-full! rounded-none! border-0!" eager />}
    </div>
  )
}

export const Sleeve = ({ track }: { track?: LibraryTrack }) => (
  <Plane>
    <Art track={track} />
  </Plane>
)

/** A black disc, its grooves, and in the middle a label: a colour, or the song's own cover for a single. */
export function Record({ label, track }: { label: string; track?: LibraryTrack }) {
  return (
    <Plane shape="rounded-[50%]">
      <div className="size-full" style={{ background: `repeating-radial-gradient(circle closest-side, #161616 0 5%, ${RECORD.face} 5.5% 6%)` }} />
      <span className="absolute overflow-hidden rounded-[50%]" style={{ inset: `${RECORD.label * 100}%`, background: label }}>
        {track && <Art track={track} />}
      </span>
      <span className="absolute rounded-[50%]" style={{ inset: `${RECORD.spindle * 100}%`, background: RECORD.face }} />
    </Plane>
  )
}

/** An artist struck as a coin: their cover, round, on a gold edge. */
export const Coin = ({ track }: { track?: LibraryTrack }) => (
  <Plane shape="rounded-[50%]" edge={COIN_EDGE}>
    <Art track={track} />
  </Plane>
)

/** The LED display as a thing: a black slab holding the meter or the emblem. */
export function DisplaySlab({ children }: { children: ReactNode }) {
  const corner = `${METER.pad}cqw`
  return (
    <div className="relative" style={{ transform: PLANE_MATRIX }}>
      <span className="absolute inset-0" style={{ borderRadius: corner, background: SLAB.edge, translate: `${-EDGE_DEPTH * 100}% ${EDGE_DROP * 100}%` }} />
      <div className="relative" style={{ borderRadius: corner, background: SLAB.face, padding: `${METER.pad}cqw` }}>
        {children}
      </div>
      <span className="absolute inset-0" style={{ borderRadius: corner, background: SHINE, opacity: SLAB.sheen }} />
    </div>
  )
}

/** The twelve months' covers hung as one wall. */
export const MonthWall = ({ children }: { children: ReactNode }) => <div style={{ transform: PLANE_MATRIX }}>{children}</div>

/** The card to share, standing. shortcut: its cover and the mark only, until the cards are drawn (plan slices 7 to 9). */
export const CardPlane = ({ track }: { track?: LibraryTrack }) => (
  <Plane>
    <div className="flex size-full flex-col bg-[#0F0F0F]">
      <div className="aspect-square w-full">
        <Art track={track} />
      </div>
      <span data-brand="" className="m-auto flex items-center gap-[0.4em] text-[4.5cqw] font-bold text-white [&>svg]:size-[1.4em]">
        <Logo />
        Legato
      </span>
    </div>
  </Plane>
)

/** The soft ellipse the objects stand over. */
export const GroundShadow = () => <span className="absolute bottom-0" style={{ insetInline: `${GROUND.inset * 100}%`, height: `${GROUND.height * 100}%`, background: `radial-gradient(closest-side, ${GROUND.shade}, transparent)` }} />
