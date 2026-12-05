import { hslHex } from '../../shared/hue'
import { contrast, luminance, mix } from '../../shared/theme/theme'
import { hue, vivid, type Rgb } from '../player/ambient'

/** A pool of light on the field: its colour and how much of it shows at its middle. */
export interface Pool {
  color: string
  alpha: number
}

/** A story slide's colours: the flat field, its two texts and the two pools of light on it. */
export interface RecapPalette {
  field: string
  text: string
  secondText: string
  pools: [Pool, Pool]
}

/** The most a speck of the grain (`assets/grain.png`, white or black) covers what is under it. */
export const GRAIN_ALPHA = 0.14
const INK = '#0F0F0F'

/** The hue a cover gives; a grey or missing one is blue-grey, as on the recap's cards. */
export function recapHue(rgb: Rgb | null): number {
  return !rgb || Math.max(...rgb) - Math.min(...rgb) < 20 ? 210 : Math.round(hue(rgb)[0])
}

/** What lights on the story's black display: the cover's vivid colour, the same blue-grey as the field without one. */
export const recapLight = (rgb: Rgb | null) => (rgb && vivid(rgb, true)) ?? hslHex(recapHue(rgb), 0.6, 0.62)

/** Are both texts at 4.5:1 or more wherever the pools fall, under the grain's lightest and darkest specks? */
function readable({ field, text, secondText, pools: [first, second] }: RecapPalette): boolean {
  const withFirst = mix(field, first.color, first.alpha)
  const lit = [field, withFirst, mix(field, second.color, second.alpha), mix(withFirst, second.color, second.alpha)]
  return lit.every((under) => [under, mix(under, '#FFFFFF', GRAIN_ALPHA), mix(under, '#000000', GRAIN_ALPHA)].every((back) => contrast(text, back) >= 4.5 && contrast(secondText, back) >= 4.5))
}

export function recapPalette(hueDegrees: number, dark: boolean): RecapPalette {
  // The neighbour 40° away: the darker of the two on dark, the brighter on light.
  const [neighbour] = [hueDegrees + 40, hueDegrees + 320].map((degrees) => degrees % 360).sort((a, b) => (luminance(hslHex(a, 0.9, 0.58)) - luminance(hslHex(b, 0.9, 0.58))) * (dark ? 1 : -1))
  // Light: 60 % lightness, raised until ink reads at 9:1 on it.
  let lightness = 0.6
  while (!dark && contrast(INK, hslHex(hueDegrees, 0.85, lightness)) < 9) lightness += 0.01
  const palette: RecapPalette = dark
    ? {
        field: hslHex(hueDegrees, 0.6, 0.12),
        text: '#FFFFFF',
        secondText: hslHex(hueDegrees, 0.6, 0.9),
        pools: [
          { color: hslHex(hueDegrees, 0.9, 0.55), alpha: 0.3 },
          { color: hslHex(neighbour, 0.9, 0.58), alpha: 0.3 },
        ],
      }
    : {
        field: hslHex(hueDegrees, 0.85, lightness),
        text: INK,
        secondText: hslHex(hueDegrees, 0.7, 0.13),
        pools: [
          { color: hslHex(hueDegrees, 1, Math.min(0.97, lightness + 0.15)), alpha: 0.85 },
          { color: hslHex(neighbour, 0.95, Math.min(0.97, lightness + 0.06)), alpha: 0.45 },
        ],
      }
  // Pools too strong for the texts give way, both alike.
  while (!readable(palette) && palette.pools[0].alpha > 0.01) for (const pool of palette.pools) pool.alpha *= 0.95
  return palette
}
