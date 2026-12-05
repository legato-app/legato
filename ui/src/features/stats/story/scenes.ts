// Which objects each slide shows and where, in parts of a square scene box. Pure.
import type { RecapScene } from '../recapCards'

/** Every plane leans the same way, and a square one is drawn narrower than it is tall. */
export const PLANE_MATRIX = 'matrix(1, 0.16, 0, 1, 0, 0)'
export const PLANE_RATIO = 0.82
/** What the lean adds above and under a plane, and the edge's depth behind it, against its width. */
export const PLANE_LEAN = 0.08
export const EDGE_DEPTH = 0.03
/** The display's edge also drops a little, against its height. */
export const EDGE_DROP = 0.015

/** The insides of the display and of the wall, in hundredths of the box's side (cqw): drawn from these very numbers. */
export const METER = { pad: 2.6, cells: 38, cellGap: 0.4, mark: 0.4, label: 3.6 }
export const WALL = { columnGap: 1.6, rowGap: 1.4, gap: 0.6, label: 2.8, title: 3.2 }

export type PartKind = 'sleeve' | 'record' | 'coin' | 'card' | 'display' | 'emblem' | 'wall' | 'note' | 'headphones'

export interface Part {
  kind: PartKind
  x: number
  y: number
  /** The height for a sleeve, a record, a coin or a card; the width for the others. */
  size: number
  /** Which of the slide's covers it shows (`sceneCovers`). */
  cover?: number
}

/** Width against height, of what its content doesn't size. */
const SHAPE = { sleeve: PLANE_RATIO, record: PLANE_RATIO, coin: PLANE_RATIO, card: (PLANE_RATIO * 9) / 16, note: 115 / 136, headphones: 141 / 134 }

/** A meter's slab is as high whatever its width: columns, the mark and the label under them, the padding. */
const METER_HEIGHT = (2 * METER.pad + METER.cells + 2 * METER.cellGap + METER.mark + METER.label) / 100

/** Three rows of four square covers, a month and a title under each. */
function wallHeight(width: number): number {
  const tile = (width * 100 - 3 * WALL.columnGap) / 4
  return (3 * (tile + 2 * WALL.gap + WALL.label + WALL.title) + 2 * WALL.rowGap) / 100
}

/** A part's place and size, in parts of the box's side. */
export function partBox({ kind, x, y, size }: Part): { x: number; y: number; width: number; height: number } {
  switch (kind) {
    case 'sleeve':
    case 'record':
    case 'coin':
    case 'card':
      return { x, y, width: size * SHAPE[kind], height: size }
    case 'display':
      return { x, y, width: size, height: METER_HEIGHT }
    // A square of dots with the same padding all round.
    case 'emblem':
      return { x, y, width: size, height: size }
    case 'wall':
      return { x, y, width: size, height: wallHeight(size) }
    case 'note':
    case 'headphones':
      return { x, y, width: size, height: size / SHAPE[kind] }
  }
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
    { kind: 'emblem', x: 0.08, y: 0.18, size: 0.62 },
    { kind: 'headphones', x: 0.02, y: 0.66, size: 0.32 },
  ],
  share: [
    { kind: 'card', x: 0.25, y: 0.06, size: 0.86 },
    { kind: 'note', x: 0.68, y: 0.02, size: 0.2 },
  ],
}
