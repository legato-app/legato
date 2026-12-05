// How a recap card is laid out, in the picture's own pixels (Figma › "Recap story v2", the two card shapes). Pure.
import { wrapText } from '../share/shareCard'
import type { RecapRow } from './recapCards'
import { titlePixels } from './recapPoster'

export type CardShape = 'story' | 'square'

export const CARD_SIZES = {
  story: {
    pad: 96,
    span: 28,
    /** Where the kicker starts. */
    copyTop: 204,
    kicker: 34,
    gap: 30,
    titleCap: 256,
    sub: 42,
    copyWidth: 888,
    listWidth: 888,
    row: 128,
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
    footGap: 48,
    pools: [900, 760],
    /** The most rows of one list. */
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
    sub: 30,
    // The right half is the objects'.
    copyWidth: 540,
    listWidth: 540,
    row: 116,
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

/** How many rows of `rowHeight` stand between `top` and `bottom`: no row is ever cut. */
export const rowsThatFit = (top: number, bottom: number, rowHeight: number, most: number) => Math.max(0, Math.min(most, Math.floor((bottom - top) / rowHeight)))

/** The profile's rows are two lists, the ranked artists and the playlists; every other card's are one. */
export const rowLists = (rows: RecapRow[]) => [rows.filter((row) => row.rank), rows.filter((row) => !row.rank)].filter((list) => list.length)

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
