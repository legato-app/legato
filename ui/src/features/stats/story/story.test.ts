import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { EMBLEMS } from './emblems'
import { cellDelay, litCells } from './lights'
import { Meter } from './Meter'

describe('recap story pictures', () => {
  it('lights no cell for nothing, one for the least bit, all for the most', () => {
    expect([litCells(0, 100, 8), litCells(0.01, 100, 8), litCells(50, 100, 8), litCells(100, 100, 8), litCells(0, 0, 8)]).toEqual([0, 1, 4, 8, 0])
  })

  it('lights the top column after every other', () => {
    const lastOfOthers = cellDelay(23, 7, 5, 24)
    expect(cellDelay(5, 0, 5, 24)).toBeGreaterThan(cellDelay(23, 0, 5, 24))
    expect(cellDelay(5, 7, 5, 24)).toBeGreaterThan(lastOfOthers)
  })

  it('has six emblems of 12 × 12 dots, each its own', () => {
    const emblems = Object.values(EMBLEMS)
    expect(emblems).toHaveLength(6)
    for (const emblem of emblems) {
      expect(emblem).toHaveLength(12)
      for (const row of emblem) expect(row).toMatch(/^[.#]{12}$/)
    }
    expect(new Set(emblems.map((emblem) => emblem.join(''))).size).toBe(6)
  })

  it('reads a meter as one sentence', () => {
    const meter = { values: [0, 90 * 60_000, 30 * 60_000], top: 1, topName: 'February', labels: ['J', 'F', 'M'] }
    const markup = renderToStaticMarkup(createElement(Meter, { meter, rows: 5, color: '#62D2F5' }))
    expect(markup).toContain('role="img" aria-label="Most listening: February, 1 h 30 min"')
    // 0, all five, and two of five lit, with the mark under the top column.
    expect(markup.split('recap-light')).toHaveLength(1 + 0 + 5 + 2 + 1)
  })
})
