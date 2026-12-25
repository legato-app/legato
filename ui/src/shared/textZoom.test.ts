import { expect, it } from 'vitest'
import { TEXT_SCALES } from './theme/theme'
import { grownRow, numberColumn, textZoom } from './textZoom'

it('leaves heights alone at every text size the app offers, and grows them with a larger text from outside', () => {
  for (const scale of Object.values(TEXT_SCALES)) expect(textZoom(16 * scale, scale)).toBeCloseTo(1, 10)
  // Twice the browser's 16 px, over the app's usual size.
  expect(textZoom(32, TEXT_SCALES.normal)).toBeCloseTo(32 / 17.28, 10)
  // Smaller, or not known yet: never shrunk.
  expect(textZoom(12, 1)).toBe(1)
  expect(textZoom(0, 1)).toBe(1)
})

it('grows a list row enough for its lines, and leaves it alone at the app’s own sizes', () => {
  // [row, its lines at the usual text size], in px: Up next's songs and headings, the sidebar, Artists, the column
  // browser, the songs kept offline.
  const lists = [[60, 39], [36, 28], [64, 38], [57, 40], [28, 21], [44, 22]]
  for (const [row, lines] of lists) {
    expect(grownRow(row, 1)).toBe(row)
    for (const zoom of [1.25, 1.3, 1.5, 2]) expect(grownRow(row, zoom)).toBeGreaterThanOrEqual(lines * zoom)
  }
})

it('gives a list’s numbers the room of the longest one, the phone’s text at 200 % included', () => {
  expect(numberColumn(15, 24, 1)).toBe(24)
  expect(numberColumn(9, 24, 2)).toBe(24)
  // Roboto's digits: 0.5615 em wide.
  for (const [last, digits] of [[15, 2], [240, 3], [12_000, 5]]) expect(numberColumn(last, 24, 2)).toBeGreaterThanOrEqual(digits * 0.5615 * 13 * 1.17 * 2)
})
