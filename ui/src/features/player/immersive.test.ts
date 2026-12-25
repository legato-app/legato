import { expect, it } from 'vitest'
import { contrast, mix } from '../../shared/theme/theme'
import { leastDim } from './immersive'

const dark = { ink: '#F2F2F2', bg: '#121212' }
const light = { ink: '#151515', bg: '#F6F6F4' }
const flat = (value: number, count = 20) => Array.from({ length: count }, () => [value, value, value, 255]).flat()

it('veils a cover as light or as dark as the text until it reads, no more', () => {
  for (const [value, colour, theme] of [[240, '#F0F0F0', dark], [16, '#101010', light]] as const) {
    const dim = leastDim(flat(value), theme)
    expect(contrast(theme.ink, mix(colour, theme.bg, dim / 100))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(theme.ink, mix(colour, theme.bg, (dim - 5) / 100))).toBeLessThan(4.5)
  }
})

it('leaves alone a cover the text already reads on, and a speck', () => {
  expect(leastDim(flat(16), dark)).toBe(0)
  expect(leastDim(flat(240), light)).toBe(0)
  expect(leastDim([...flat(16, 99), ...flat(240, 1)], dark)).toBe(0)
})
