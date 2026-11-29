import type { Rgb } from './coverColors'
import { isColourful, standsApart } from './coverPalette'
import { hslHex, hueOf } from './hue'
import { contrast, hexOf, mix } from './theme/theme'

/** The two colours a name over an aura is written in. */
export const AURA_INK = { light: '#FFFFFF', dark: '#111111' }

/** A gradient's 2 or 3 colours (the second in the middle) and the ink that reads best over it. */
export interface Aura {
  stops: string[]
  ink: keyof typeof AURA_INK
}

/** Several covers' colours in one list: each cover's main colour first, then their second ones, and so on. */
export function mixedColours(covers: Rgb[][]): Rgb[] {
  const longest = Math.max(0, ...covers.map((colours) => colours.length))
  return Array.from({ length: longest }, (_, rank) => covers.flatMap((colours) => colours.slice(rank, rank + 1))).flat()
}

/** The aura of a playlist from its covers' colours; with no colourful one, from its name's own hue. */
export function auraOf(colours: Rgb[], name: string): Aura {
  const picked: Rgb[] = []
  for (const colour of colours) {
    if (picked.length < 3 && isColourful(...colour) && picked.every((other) => standsApart(other, colour))) picked.push(colour)
  }
  const hue = hueOf(name)
  const stops = picked.length ? picked.map(hexOf) : [hslHex(hue, 0.55, 0.46), hslHex((hue + 40) % 360, 0.55, 0.34)]
  // One colour alone: its own darker shade beside it.
  if (stops.length === 1) stops.push(mix(stops[0], AURA_INK.dark, 0.35))
  const ink = contrast(AURA_INK.light, stops[1]) >= contrast(AURA_INK.dark, stops[1]) ? 'light' : 'dark'
  return { stops, ink }
}
