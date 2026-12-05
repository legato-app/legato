// The objects' one look, for the story's slides (CSS) and its cards (canvas): which each scene shows and where, in
// parts of a square scene box, and what they are made of. Pure.
import type { LibraryTrack } from '../../../shared/api'
import type { RecapCard, RecapScene } from '../recapCards'

/** Every plane leans the same way, and a square one is drawn narrower than it is tall. */
export const SKEW = 0.16
export const PLANE_MATRIX = `matrix(1, ${SKEW}, 0, 1, 0, 0)`
export const PLANE_RATIO = 0.82
/** What the lean adds above and under a plane (about its middle), and the edge's depth behind it, against its width. */
export const PLANE_LEAN = SKEW / 2
export const EDGE_DEPTH = 0.03
/** The display's edge also drops a little, against its height. */
export const EDGE_DROP = 0.015

/** The insides of the display and of the wall, in hundredths of the box's side (cqw): drawn from these very numbers. */
export const METER = { pad: 2.6, cells: 38, cellGap: 0.4, columnGap: 0.5, mark: 0.4, label: 3.6 }
export const EMBLEM_GAP = 0.6
export const WALL = { columnGap: 1.6, rowGap: 1.4, gap: 0.6, label: 2.8, title: 3.2, type: 2, line: 0.25, corner: 0.8, emptyOpacity: 0.25 }

/** A plane's edge, and a coin's gold one. */
export const PLANE_EDGE = '#0A0A0A'
export const COIN_EDGE = '#C89B4F'
/** The light across a plane: its angle in CSS degrees, its stops. */
export const SHEEN = {
  angle: 105,
  stops: [
    [0, 'rgb(255 255 255 / 0.22)'],
    [0.42, 'rgb(255 255 255 / 0)'],
    [0.65, 'rgb(0 0 0 / 0)'],
    [1, 'rgb(0 0 0 / 0.22)'],
  ] as const,
}
/** The display's black slab; the sheen shows less on it. */
export const SLAB = { face: '#0F0F0F', edge: '#000000', sheen: 0.4 }
/** An unlit cell of the display, on its black. */
export const CELL_OFF = '#262626'
/** A record: its black, the light sweeping round it, its grooves (their radii, in parts of the disc's width), and how
 *  far in from each side the label and the spindle's hole start. */
export const RECORD = {
  face: '#0B0B0B',
  shine: ['#0B0B0B', '#4A4A4A', '#0B0B0B', '#0B0B0B', '#3C3C3C', '#0B0B0B', '#0B0B0B'],
  groove: '#2E2E2E',
  grooves: [0.44, 0.39, 0.29],
  label: 0.31,
  spindle: 0.475,
}
/** The soft ellipse under the objects: inset from the box's sides, its height, its darkest. */
export const GROUND = { inset: 0.08, height: 0.07, shade: 'rgb(0 0 0 / 0.35)' }

/** A day's 24 hours stand in fewer cells than the other meters. */
export const meterRows = (card: RecapCard) => (card.scene === 'day' ? 5 : 8)

/** The covers a slide's objects show, in the order the scene table counts them. */
export function sceneCovers({ scene, cover, rows, tiles }: RecapCard): (LibraryTrack | undefined)[] {
  if (scene === 'opening' || scene === 'share') return (tiles ?? []).map((tile) => tile.track)
  if (scene === 'discoveries') return [cover, ...(rows ?? []).map((row) => row.track)]
  return [cover]
}

export type PartKind = 'sleeve' | 'record' | 'coin' | 'card' | 'display' | 'emblem' | 'wall' | 'note' | 'headphones'

export interface Part {
  kind: PartKind
  x: number
  y: number
  /** The height for a sleeve, a record, a coin or a card; the width for the others. */
  size: number
  /** Which of the slide's covers it shows (`sceneCovers`). */
  cover?: number
  /** A wall with its months only, no song's title under them (a card's). */
  bare?: boolean
  /** A standing card in the square shape, not the story's. */
  square?: boolean
}

/** Width against height, of what its content doesn't size. */
const SHAPE = { sleeve: PLANE_RATIO, record: PLANE_RATIO, coin: PLANE_RATIO, card: (PLANE_RATIO * 9) / 16, note: 115 / 136, headphones: 141 / 134 }

/** A meter's slab is as high whatever its width: columns, the mark and the label under them, the padding. */
const METER_HEIGHT = (2 * METER.pad + METER.cells + 2 * METER.cellGap + METER.mark + METER.label) / 100

/** One row of the wall: the cover, its month and, unless the wall is bare, its song's title. */
export const wallRow = (tile: number, bare = false) => tile + WALL.gap + WALL.label + (bare ? 0 : WALL.gap + WALL.title)

/** Three rows of four square covers. */
function wallHeight(width: number, bare?: boolean): number {
  const tile = (width * 100 - 3 * WALL.columnGap) / 4
  return (3 * wallRow(tile, bare) + 2 * WALL.rowGap) / 100
}

/** A part's place and size, in parts of the box's side. */
export function partBox({ kind, x, y, size, bare, square }: Part): { x: number; y: number; width: number; height: number } {
  switch (kind) {
    case 'sleeve':
    case 'record':
    case 'coin':
    case 'card':
      return { x, y, width: size * (square ? PLANE_RATIO : SHAPE[kind]), height: size }
    case 'display':
      return { x, y, width: size, height: METER_HEIGHT }
    // A square of dots with the same padding all round.
    case 'emblem':
      return { x, y, width: size, height: size }
    case 'wall':
      return { x, y, width: size, height: wallHeight(size, bare) }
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
    // By the card's top corner.
    { kind: 'note', x: 0.56, y: 0.01, size: 0.2 },
  ],
}

/** The end slide's scene: the picked card standing in its shape, the note by its corner. */
export const shareParts = (square: boolean): Part[] => (square ? SCENES.share.map((part) => (part.kind === 'card' ? { ...part, x: 0.2, y: 0.2, size: 0.66, square } : { ...part, y: 0.1 })) : SCENES.share)

/** The profile card's sleeves, record and note (the share slide shows that card itself): a low, wide group, for the
 *  band its two lists leave. */
const PROFILE: Part[] = [
  { kind: 'sleeve', x: 0.02, y: 0.13, size: 0.74, cover: 2 },
  { kind: 'sleeve', x: 0.12, y: 0.15, size: 0.74, cover: 1 },
  { kind: 'record', x: 0.62, y: 0.23, size: 0.64 },
  { kind: 'sleeve', x: 0.24, y: 0.17, size: 0.74, cover: 0 },
  { kind: 'note', x: 0.82, y: 0.03, size: 0.18 },
]

/** A card's objects: the slide's, but its wall is bare and the profile has its own. */
export const CARD_PARTS: Record<RecapScene, Part[]> = {
  ...SCENES,
  months: SCENES.months.map((part) => ({ ...part, bare: true })),
  share: PROFILE,
}

/** The soft ellipse lies under every scene but a bare wall, which fills its room. */
export const hasGround = (parts: Part[]) => !parts.some((part) => part.bare)

/** What a part really covers, in parts of the box: a plane with its lean and edge, the display with its drop. */
export function drawnBounds(part: Part) {
  const { x, y, width, height } = partBox(part)
  const flat = part.kind === 'note' || part.kind === 'headphones'
  const lean = flat ? 0 : width * PLANE_LEAN
  const edge = flat ? 0 : width * EDGE_DEPTH
  const drop = part.kind === 'display' || part.kind === 'emblem' ? height * EDGE_DROP : 0
  return { left: x - edge, top: y - lean, right: x + width, bottom: y + height + lean + drop }
}

export interface Room {
  x: number
  y: number
  width: number
  height: number
}

/** The scene box that puts what the scene covers, its ground included, as big as it goes in the middle of `room`. */
export function boxInRoom(parts: Part[], room: Room): { x: number; y: number; side: number } {
  const ground = { left: GROUND.inset, top: 1 - GROUND.height, right: 1 - GROUND.inset, bottom: 1 }
  const all = [...(hasGround(parts) ? [ground] : []), ...parts.map(drawnBounds)]
  const left = Math.min(...all.map((bounds) => bounds.left))
  const top = Math.min(...all.map((bounds) => bounds.top))
  const width = Math.max(...all.map((bounds) => bounds.right)) - left
  const height = Math.max(...all.map((bounds) => bounds.bottom)) - top
  const side = Math.min(room.width / width, room.height / height)
  return { x: room.x + (room.width - width * side) / 2 - left * side, y: room.y + (room.height - height * side) / 2 - top * side, side }
}
