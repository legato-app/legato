// How a recap card is laid out, in the picture's own pixels (Figma › "Recap story v2", the two card shapes). Pure.
import { wrapText } from '../share/shareCard'
import type { RecapRow } from './recapCards'
import { titlePixels } from './recapPoster'

export type CardShape = 'story' | 'square'

/** A recap picture: a phone's story, 9:16, or a square. */
export const PICTURE: Record<CardShape, { width: number; height: number }> = { story: { width: 1080, height: 1920 }, square: { width: 1080, height: 1080 } }

export const CARD_SIZES = {
  story: {
    pad: 96,
    span: 28,
    /** Where the kicker starts. */
    copyTop: 204,
    kicker: 34,
    gap: 30,
    titleCap: 256,
    /** The cap of a title set in three lines (the hour). */
    longTitleCap: 200,
    sub: 42,
    copyWidth: 888,
    listWidth: 888,
    row: 128,
    /** A row of the profile card: five artists and three playlists stand on it. */
    profileRow: 100,
    /** The room the profile card keeps for its sleeves between its words and its rows. */
    profileObjects: 200,
    rowCover: 88,
    rowGap: 31,
    rowName: 36,
    rowLine: 30,
    rowValue: 28,
    figure: 66,
    figureLabel: 33,
    figureGap: 84,
    logo: 62,
    brand: 38,
    note: 24,
    footGap: 48,
    pools: [900, 760],
    /** The most rows of one list, the profile card's apart. */
    rows: 3,
    /** The profile's two lists: one under the other, or side by side. */
    listColumns: 1,
  },
  square: {
    pad: 72,
    span: 23,
    copyTop: 142,
    kicker: 26,
    gap: 22,
    titleCap: 190,
    longTitleCap: 130,
    sub: 30,
    // The right half is the objects'.
    copyWidth: 540,
    listWidth: 540,
    row: 116,
    profileRow: 88,
    // Its sleeves stand beside the words.
    profileObjects: 0,
    rowCover: 80,
    rowGap: 24,
    rowName: 30,
    rowLine: 26,
    rowValue: 22,
    figure: 52,
    figureLabel: 26,
    figureGap: 66,
    logo: 48,
    brand: 30,
    note: 20,
    footGap: 36,
    pools: [640, 540],
    rows: 3,
    listColumns: 2,
  },
}

/** A poster title never reads smaller than this, against the line under it. */
const TITLE_FLOOR = 1.8
const MOST_TITLE_LINES = 4

/**
 * The poster title's size and how many lines it may take: its usual lines at the size of the rule; a name so long that
 * this would read like body text takes more lines instead.
 */
export function titleFit(title: string, cap: number, width: number, usual: number, sub: number) {
  const floor = sub * TITLE_FLOOR
  let lines = usual
  while (lines < MOST_TITLE_LINES && titlePixels(title, cap, width, lines) < floor) lines++
  return { size: Math.max(floor, titlePixels(title, cap, width, lines)), lines, floor }
}

/**
 * A card set for its reading side. Every place is reckoned left to right; right to left, it is mirrored across `width`
 * as it is drawn. Words and pictures themselves are never flipped.
 */
export function mirrored(rtl: boolean, width: number) {
  return {
    rtl,
    /** Where a text anchored at `x` (by its start or its end) is anchored. */
    point: (x: number) => (rtl ? width - x : x),
    /** Where the left side of a thing `own` wide standing at `x` goes. */
    left: (x: number, own: number) => (rtl ? width - x - own : x),
  }
}
export type Mirror = ReturnType<typeof mirrored>

/** Where the mark stands, left to right: the logo, then the name ("Legato" in its bold type is under 3.5 em). */
export function markBox(shape: CardShape) {
  const { pad, logo, brand } = CARD_SIZES[shape]
  const bottom = PICTURE[shape].height - pad
  return { left: pad, top: bottom - logo, right: pad + logo * 1.4 + brand * 3.5, bottom }
}

/** What a card's rows and figures take at its foot: where they start, how far right they reach. */
export interface Foot {
  top: number
  right: number
}

/**
 * Where a card's objects may stand, out of its words: on a story between the line under the title and the foot, on a
 * square beside the words, down to the frame or, when the foot reaches that far, down to the foot. Never past the
 * frame: a cover, a column or a month cut off would read as a fault.
 */
export function sceneRoom(shape: CardShape, copyBottom: number, foot: Foot, side: Mirror) {
  const { pad, gap, copyWidth } = CARD_SIZES[shape]
  const { width, height } = PICTURE[shape]
  // Reckoned left to right, then set on the card's reading side.
  const set = (x: number, y: number, own: number, tall: number) => ({ x: side.left(x, own), y, width: own, height: Math.max(0, tall) })
  if (shape === 'story') return set(pad, copyBottom + gap, width - 2 * pad, foot.top - copyBottom - 2 * gap)
  const x = pad + copyWidth + gap
  const bottom = foot.right > x ? foot.top - gap : height - pad
  // Objects stand closer to the frame than words do.
  return set(x, pad, width - pad / 3 - x, bottom - pad)
}

/** How many rows of `rowHeight` stand between `top` and `bottom`: no row is ever cut. */
export const rowsThatFit = (top: number, bottom: number, rowHeight: number, most: number) => Math.max(0, Math.min(most, Math.floor((bottom - top) / rowHeight)))

/** The profile's rows are two lists, the ranked artists and the playlists; every other card's are one. */
export const rowLists = (rows: RecapRow[]) => [rows.filter((row) => row.rank), rows.filter((row) => !row.rank)].filter((list) => list.length)

/** What lists of these lengths take in height: side by side, the longest; one under the other, all of them. */
export const rowsHeight = (lengths: number[], sideBySide: boolean, rowHeight: number) => rowHeight * (sideBySide ? Math.max(0, ...lengths) : lengths.reduce((sum, length) => sum + length, 0))

/** How many rows of each list are drawn between `top` and `bottom`. One under the other, the first list is served first. */
export function rowsShown(lengths: number[], sideBySide: boolean, top: number, bottom: number, rowHeight: number, most: number): number[] {
  let free = bottom
  return lengths.map((length) => {
    const shown = rowsThatFit(top, sideBySide ? bottom : free, rowHeight, Math.min(most, length))
    free -= shown * rowHeight
    return shown
  })
}

/**
 * Text in at most `most` lines of `width`, the lines as even as they go (a canvas has no `text-wrap: balance`). A
 * no-break space holds its two sides together.
 */
export function balancedLines(text: string, width: number, most: number, measure: (s: string) => number): string[] {
  const lines = wrapText(text, width, most, measure)
  // Narrowed while the words stand in as many lines, never under the widest word.
  let narrow = Math.max(...text.split(' ').map(measure))
  let wide = width
  if (lines.length < 2 || narrow >= wide) return lines
  while (wide - narrow > 1) {
    const middle = (narrow + wide) / 2
    if (wrapText(text, middle, most + 1, measure).length > lines.length) narrow = middle
    else wide = middle
  }
  return wrapText(text, wide, most, measure)
}
