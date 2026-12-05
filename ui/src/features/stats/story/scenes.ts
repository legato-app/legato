// Which objects each slide shows and where, in parts of a square scene box. Pure.
import type { RecapScene } from '../recapCards'

/** Every plane leans the same way, and a square one is drawn narrower than it is tall. */
export const PLANE_MATRIX = 'matrix(1, 0.16, 0, 1, 0, 0)'
export const PLANE_RATIO = 0.82
/** What the lean adds above and under a plane, and the edge's depth behind it, against its width. */
export const PLANE_LEAN = 0.08
export const EDGE_DEPTH = 0.03

export type PartKind = 'sleeve' | 'record' | 'coin' | 'card' | 'display' | 'wall' | 'note' | 'headphones'

export interface Part {
  kind: PartKind
  x: number
  y: number
  /** The height for a sleeve, a record, a coin or a card; the width for the others. */
  size: number
  /** Which of the slide's covers it shows (`sceneCovers`). */
  cover?: number
}

/** Width against height; the display's and the wall's are the most their content takes. */
const SHAPE: Record<PartKind, number> = { sleeve: PLANE_RATIO, record: PLANE_RATIO, coin: PLANE_RATIO, card: (PLANE_RATIO * 9) / 16, display: 1.5, wall: 0.86, note: 115 / 136, headphones: 141 / 134 }
const BY_HEIGHT: PartKind[] = ['sleeve', 'record', 'coin', 'card']

/** A part's place and size, in parts of the box's side. */
export function partBox({ kind, x, y, size }: Part): { x: number; y: number; width: number; height: number } {
  const width = BY_HEIGHT.includes(kind) ? size * SHAPE[kind] : size
  return { x, y, width, height: BY_HEIGHT.includes(kind) ? size : size / SHAPE[kind] }
}

/** Back to front. */
export const SCENES: Record<RecapScene, Part[]> = {
  opening: [
    { kind: 'sleeve', x: 0.04, y: 0.1, size: 0.6, cover: 2 },
    { kind: 'sleeve', x: 0.13, y: 0.14, size: 0.62, cover: 1 },
    { kind: 'record', x: 0.52, y: 0.3, size: 0.56 },
    { kind: 'sleeve', x: 0.22, y: 0.18, size: 0.66, cover: 0 },
    { kind: 'note', x: 0.66, y: 0.04, size: 0.18 },
    { kind: 'headphones', x: 0.03, y: 0.62, size: 0.3 },
  ],
  time: [
    { kind: 'display', x: 0.03, y: 0.24, size: 0.92 },
    { kind: 'note', x: 0.74, y: 0.02, size: 0.2 },
  ],
  day: [
    { kind: 'record', x: 0.55, y: 0.05, size: 0.5 },
    { kind: 'display', x: 0.03, y: 0.3, size: 0.92 },
  ],
  artist: [
    { kind: 'record', x: 0.42, y: 0.2, size: 0.64 },
    { kind: 'coin', x: 0.06, y: 0.12, size: 0.76 },
    { kind: 'note', x: 0.72, y: 0.03, size: 0.19 },
  ],
  songs: [
    { kind: 'sleeve', x: 0.08, y: 0.07, size: 0.7, cover: 0 },
    { kind: 'record', x: 0.34, y: 0.18, size: 0.74, cover: 0 },
    { kind: 'headphones', x: 0.02, y: 0.6, size: 0.33 },
  ],
  album: [
    { kind: 'record', x: 0.4, y: 0.2, size: 0.66 },
    { kind: 'sleeve', x: 0.07, y: 0.12, size: 0.76, cover: 0 },
    { kind: 'note', x: 0.64, y: 0.03, size: 0.18 },
  ],
  months: [{ kind: 'wall', x: 0.12, y: 0.07, size: 0.74 }],
  clock: [
    { kind: 'display', x: 0.03, y: 0.3, size: 0.92 },
    { kind: 'headphones', x: 0.62, y: 0.02, size: 0.34 },
  ],
  discoveries: [
    { kind: 'coin', x: 0.6, y: 0.07, size: 0.4, cover: 1 },
    { kind: 'coin', x: 0.66, y: 0.56, size: 0.36, cover: 2 },
    { kind: 'coin', x: 0.07, y: 0.2, size: 0.68, cover: 0 },
    { kind: 'note', x: 0.42, y: 0.01, size: 0.16 },
  ],
  personality: [
    { kind: 'record', x: 0.52, y: 0.05, size: 0.55 },
    { kind: 'display', x: 0.08, y: 0.18, size: 0.62 },
    { kind: 'headphones', x: 0.02, y: 0.66, size: 0.32 },
  ],
  share: [
    { kind: 'card', x: 0.25, y: 0.06, size: 0.86 },
    { kind: 'note', x: 0.68, y: 0.02, size: 0.2 },
  ],
}
