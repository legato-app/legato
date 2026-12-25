import { expect, it } from 'vitest'
import { contrast, mix, PRESETS } from '../../shared/theme/theme'
import { leastDim, ON_BACKDROP, ON_TINT, seenLines } from './immersive'

const dark = { ink: '#F2F2F2', bg: '#121212' }
const light = { ink: '#151515', bg: '#F6F6F4' }
const flat = (value: number, count = 20) => Array.from({ length: count }, () => [value, value, value, 255]).flat()

// A chip on the backdrop: 14 % of the text's own ink (`ON_BACKDROP`).
const chip = (under: string, theme: { ink: string }) => mix(under, theme.ink, 0.14)

it('veils a cover as light or as dark as the text until it reads on a chip, no more', () => {
  for (const [value, colour, theme] of [[240, '#F0F0F0', dark], [16, '#101010', light]] as const) {
    const dim = leastDim(flat(value), theme)
    expect(contrast(theme.ink, chip(mix(colour, theme.bg, dim / 100), theme))).toBeGreaterThanOrEqual(4.5)
    expect(contrast(theme.ink, chip(mix(colour, theme.bg, (dim - 5) / 100), theme))).toBeLessThan(4.5)
  }
})

it('leaves alone a cover the text already reads on, and a speck', () => {
  expect(leastDim(flat(16), dark)).toBe(0)
  expect(leastDim(flat(240), light)).toBe(0)
  expect(leastDim([...flat(16, 99), ...flat(240, 1)], dark)).toBe(0)
})

it('draws chips, lines and empty bars from the text\'s ink, never the theme\'s greys', () => {
  const inkShare = /^color-mix\(in srgb, var\(--ink\) (\d+)%, transparent\)$/
  for (const colours of [ON_BACKDROP, ON_TINT]) expect(colours['--raised']).toMatch(inkShare)
  // A bar's empty part on covers from light to dark: apart from the cover, and from the filled part too.
  for (const [id, covers] of [['modern', ['#FFFFFF', '#FFDB7A', '#7698A6']], ['modern-dark', ['#000000', '#141033', '#6E5310', '#4B4B4B']]] as const) {
    const { ink } = PRESETS.find((theme) => theme.id === id)!
    for (const cover of covers)
      for (const colours of [ON_BACKDROP, ON_TINT]) {
        const empty = mix(cover, ink, Number(inkShare.exec(colours['--track'])?.[1]) / 100)
        expect(Math.min(contrast(empty, cover), contrast(empty, ink)), `${id} on ${cover}`).toBeGreaterThan(2.1)
      }
  }
  // Never fainter than the theme draws them on its other pages: High contrast's are far over the usual share.
  for (const theme of PRESETS) {
    const lines = seenLines(theme)
    for (const [name, own] of [['--line', theme.line], ['--line-soft', theme.lineSoft]]) {
      const share = Number(inkShare.exec(lines[name])?.[1]) / 100
      expect(contrast(mix(theme.bg, theme.ink, share), theme.bg), `${theme.id} ${name}`).toBeGreaterThanOrEqual(contrast(own, theme.bg))
    }
  }
  expect(seenLines(PRESETS[0])).toEqual({ '--line-soft': 'color-mix(in srgb, var(--ink) 20%, transparent)', '--line': 'color-mix(in srgb, var(--ink) 32%, transparent)' })
})
