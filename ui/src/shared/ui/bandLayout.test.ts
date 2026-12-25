import { expect, it } from 'vitest'
import { bandArtSize, bandTitleRoom } from './bandLayout'

const wide = { phone: false, low: false, short: false }

it('sizes the art after the window, a theme’s own size on a PC only', () => {
  expect(bandArtSize(wide)).toBe(184)
  expect(bandArtSize({ ...wide, low: true })).toBe(136)
  expect(bandArtSize({ ...wide, low: true }, 240)).toBe(240)
  expect(bandArtSize({ ...wide, phone: true }, 240)).toBe(112)
})

it('leaves the name less room as the window gets lower, one line on a low screen', () => {
  expect(bandTitleRoom(wide)).toBeGreaterThan(bandTitleRoom({ ...wide, low: true }))
  // A phone on its side is a low window too.
  expect(bandTitleRoom({ phone: false, low: true, short: true })).toBeLessThan(2 * 1.07 * 18)
})
