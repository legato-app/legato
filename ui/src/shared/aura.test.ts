import { describe, expect, it } from 'vitest'
import { auraOf, mixedColours } from './aura'
import type { Rgb } from './coverColors'

const navy: Rgb = [20, 40, 110]
const sun: Rgb = [240, 190, 70]
const teal: Rgb = [40, 130, 140]
const rose: Rgb = [200, 60, 110]
const grey: Rgb = [128, 128, 130]

describe('playlist aura', () => {
  it('takes its colours from the name when there are none, the same each time', () => {
    const aura = auraOf([], 'Night drive')
    expect(aura.stops).toHaveLength(2)
    expect(auraOf([], 'Night drive')).toEqual(aura)
    expect(auraOf([], 'Morning run').stops).not.toEqual(aura.stops)
  })

  it('leaves grey colours out', () => {
    expect(auraOf([grey, [0, 0, 0], [255, 255, 255]], 'Mix')).toEqual(auraOf([], 'Mix'))
  })

  it('sets a darker shade beside a single colour', () => {
    const { stops } = auraOf([teal], 'Mix')
    expect(stops[0]).toBe('#28828C')
    expect(stops).toHaveLength(2)
    expect(stops[1]).not.toBe(stops[0])
  })

  it('keeps three colours of four, near twins counted once', () => {
    expect(auraOf([navy, [22, 42, 112], sun, teal, rose], 'Mix').stops).toEqual(['#14286E', '#F0BE46', '#28828C'])
  })

  it('writes in the ink that reads over the middle colour', () => {
    expect(auraOf([teal, navy], 'Mix').ink).toBe('light')
    expect(auraOf([teal, sun], 'Mix').ink).toBe('dark')
  })

  it("lists every cover's main colour before any second one", () => {
    expect(mixedColours([[navy, rose], [], [sun], [teal]])).toEqual([navy, sun, teal, rose])
  })
})
