// The story's objects: flat planes leaning one way, made of CSS. No filter, no blend, no canvas.
import { useCallback, useState, type ReactNode } from 'react'
import { trackArt } from '../../../shared/art'
import type { LibraryTrack } from '../../../shared/api'
import { Cover } from '../../../shared/ui/Cover'
import { Logo } from '../../../shared/ui/Logo'
import { EDGE_DEPTH, EDGE_DROP, METER, PLANE_MATRIX } from './scenes'

const SHEEN = 'linear-gradient(105deg, rgb(255 255 255 / 0.22), transparent 42%, transparent 65%, rgb(0 0 0 / 0.22))'
const GOLD = '#C89B4F'

/** A leaning plane: a darker copy just behind is its edge, a gradient on top its sheen. Fills its box. */
function Plane({ edge = '#0A0A0A', shape = 'rounded-[3%]', children }: { edge?: string; shape?: string; children: ReactNode }) {
  return (
    <div className="relative size-full" style={{ transform: PLANE_MATRIX }}>
      <span className={`absolute inset-0 ${shape}`} style={{ background: edge, translate: `${-EDGE_DEPTH * 100}%` }} />
      <div className={`absolute inset-0 overflow-hidden ${shape}`}>{children}</div>
      <span className={`absolute inset-0 ${shape}`} style={{ background: SHEEN }} />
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
    <Plane shape="rounded-full">
      <div className="size-full" style={{ background: 'repeating-radial-gradient(circle closest-side, #161616 0 5%, #0B0B0B 5.5% 6%)' }} />
      <span className="absolute inset-[31%] overflow-hidden rounded-full" style={{ background: label }}>
        {track && <Art track={track} />}
      </span>
      <span className="absolute inset-[47.5%] rounded-full bg-[#0B0B0B]" />
    </Plane>
  )
}

/** An artist struck as a coin: their cover, round, on a gold edge. */
export const Coin = ({ track }: { track?: LibraryTrack }) => (
  <Plane shape="rounded-full" edge={GOLD}>
    <Art track={track} />
  </Plane>
)

/** The LED display as a thing: a black slab holding the meter or the emblem. */
export function DisplaySlab({ children }: { children: ReactNode }) {
  return (
    <div className="relative" style={{ transform: PLANE_MATRIX }}>
      <span className="absolute inset-0 rounded-[2.6cqw] bg-black" style={{ translate: `${-EDGE_DEPTH * 100}% ${EDGE_DROP * 100}%` }} />
      <div className="relative rounded-[2.6cqw] bg-[#0F0F0F]" style={{ padding: `${METER.pad}cqw` }}>
        {children}
      </div>
      <span className="absolute inset-0 rounded-[2.6cqw]" style={{ background: SHEEN, opacity: 0.4 }} />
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
export const GroundShadow = () => <span className="absolute inset-x-[8%] bottom-0 h-[7%]" style={{ background: 'radial-gradient(closest-side, rgb(0 0 0 / 0.35), transparent)' }} />
