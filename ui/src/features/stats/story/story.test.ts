import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import type { RecapScene } from '../recapCards'
import { Emblem } from './Emblem'
import { EMBLEMS } from './emblems'
import { cellDelay, litCells } from './lights'
import { Meter } from './Meter'
import { drawnBounds, partBox, PLANE_RATIO, SCENES, shareParts } from './scenes'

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

  it('has a scene for every slide, its objects inside the scene box', () => {
    const slides: RecapScene[] = ['opening', 'time', 'day', 'artist', 'songs', 'album', 'months', 'clock', 'discoveries', 'personality', 'share']
    expect(Object.keys(SCENES).sort()).toEqual([...slides].sort())
    // The box stands beside or under the words (flex): an object inside it never meets them. A plane's lean and edge count.
    const outside: string[] = []
    // The end slide's card stands square when the square shape is picked.
    const card = partBox(shareParts(true)[0])
    expect(card.width / card.height).toBeCloseTo(PLANE_RATIO)
    for (const [scene, parts] of [...Object.entries(SCENES), ['share square', shareParts(true)] as const]) {
      expect(parts.length).toBeGreaterThan(0)
      for (const part of parts) {
        const { left, top, right, bottom } = drawnBounds(part)
        if (left < 0 || right > 1 || top < 0 || bottom > 1) outside.push(`${scene} ${part.kind} ${left.toFixed(2)},${top.toFixed(2)} ${right.toFixed(2)},${bottom.toFixed(2)}`)
      }
    }
    expect(outside).toEqual([])
  })

  it('never flips an emblem right to left', () => {
    expect(renderToStaticMarkup(createElement(Emblem, { personality: 'explorer', color: '#abcdef' }))).toContain('dir="ltr"')
  })

  it('reads a meter as one sentence', () => {
    const meter = { values: [0, 90 * 60_000, 30 * 60_000], top: 1, topName: 'February', labels: ['J', 'F', 'M'] }
    const markup = renderToStaticMarkup(createElement(Meter, { meter, rows: 5, color: '#62D2F5' }))
    expect(markup).toContain('role="img" aria-label="Most listening: February, 1 h 30 min"')
    // 0, all five, and two of five lit, with the mark under the top column.
    expect(markup.split('recap-light')).toHaveLength(1 + 0 + 5 + 2 + 1)
  })
})
