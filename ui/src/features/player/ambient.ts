import { useEffect, useState } from 'react'
import { coverColors, pixels, type Rgb } from '../../shared/coverColors'
import { hslHex } from '../../shared/hue'
import { contrast, trackOf, type Theme } from '../../shared/theme/theme'
import type { Palette } from '../../shared/theme/theme'

export type { Rgb }

/** Average color of an image, colorful pixels weighted up (plain average is mud). */
export async function averageColor(src: string): Promise<Rgb | null> {
  const d = await pixels(src, 12)
  if (!d) return null
  const sum = [0, 0, 0, 0]
  for (let i = 0; i < d.length; i += 4) {
    const [r, g, b] = [d[i], d[i + 1], d[i + 2]]
    const w = 0.05 + (Math.max(r, g, b) - Math.min(r, g, b)) / 255
    sum[0] += r * w
    sum[1] += g * w
    sum[2] += b * w
    sum[3] += w
  }
  return [sum[0] / sum[3], sum[1] / sum[3], sum[2] / sum[3]]
}

/** Hue (degrees) and saturation (0–1) of a colour. */
export function hue(rgb: Rgb): [number, number] {
  const [r, g, b] = rgb.map((v) => v / 255)
  const max = Math.max(r, g, b)
  const min = Math.min(r, g, b)
  const l = (max + min) / 2
  const d = max - min
  if (!d) return [0, 0]
  const s = d / (1 - Math.abs(2 * l - 1))
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4
  return [(h * 60 + 360) % 360, s]
}

/** The cover's hue, vivid, at least 3:1 on the theme's background (the visualizer's "Cover's color"); null for a grey cover. */
export function vivid(rgb: Rgb, dark: boolean): string | null {
  if ((Math.max(...rgb) - Math.min(...rgb)) / 255 < 0.08) return null
  const [h, s] = hue(rgb)
  const sat = Math.min(0.8, Math.max(0.5, s))
  const back = dark ? '#121212' : '#FFFFFF'
  let l = dark ? 0.62 : 0.45
  while (contrast(hslHex(h, sat, l), back) < 3 && l > 0.05 && l < 0.95) l += dark ? 0.02 : -0.02
  return hslHex(h, sat, l)
}

/** Surfaces tinted by the cover, flat, in the theme's brightness family. Text colors stay the theme's. */
export function tintPalette(rgb: Rgb, theme: Pick<Theme, 'dark' | 'ink3'>): Omit<Palette, 'ink' | 'ink2' | 'ink3' | 'ink4' | 'accent' | 'onAccent'> {
  const [h, s] = hue(rgb)
  const sat = Math.min(s, theme.dark ? 0.45 : 0.35)
  const at = (l: number) => hslHex(h, sat, Math.min(1, Math.max(0, l)))
  // Bright hues (green, yellow) read lighter: push bg away from text until muted text keeps AA on it, its panels and
  // its cards.
  const o = theme.dark ? 1 : -1
  let l = theme.dark ? 0.11 : 0.94
  const worst = (l: number) => Math.min(contrast(theme.ink3, at(l)), contrast(theme.ink3, at(l + 0.03 * o)), contrast(theme.ink3, at(l + 0.07 * o)))
  while (worst(l) < 4.5 && l > 0.02 && l < 0.99) l -= 0.01 * o
  return { bg: at(l), panel: at(l + 0.03 * o), raised: at(l + 0.07 * o), recess: at(l - 0.03 * o), line: at(l + 0.12 * o), lineSoft: at(l + 0.06 * o), ledOff: at(l + 0.16 * o) }
}

const kebab = (k: string) => k.replace(/[A-Z0-9]/g, (c) => `-${c.toLowerCase()}`)

/** The tint as CSS variables, the bars' empty part worked out again on it. */
export const tintVars = (rgb: Rgb, theme: Pick<Theme, 'dark' | 'ink' | 'ink3'>): Record<string, string> => {
  const tint = tintPalette(rgb, theme)
  return { ...Object.fromEntries(Object.entries(tint).map(([k, v]) => [`--${kebab(k)}`, v])), '--track': trackOf({ ...tint, ink: theme.ink }) }
}

/** The cover's own colour, vivid (null: grey, unread or none): the light behind Now Playing's cover (theme.ts coverGlow). */
export function useCoverHue(src: string | undefined, dark: boolean): string | null {
  const [got, setGot] = useState<{ src: string; rgb: Rgb | null }>()
  useEffect(() => {
    if (!src) return
    let live = true
    // The most present colour, not the average: a teal and yellow cover would glow green.
    void coverColors(src).then((all) => live && setGot({ src, rgb: all?.[0] ?? null }))
    return () => {
      live = false
    }
  }, [src])
  const rgb = got && got.src === src ? got.rgb : null
  return rgb && vivid(rgb, dark)
}

/** CSS variables for a subtree tinted by `src` (null = theme colors). */
export function useAmbient(src: string | undefined, theme: Pick<Theme, 'dark' | 'ink' | 'ink3'>): Record<string, string> | undefined {
  const [got, setGot] = useState<{ src: string; rgb: Rgb | null }>()
  useEffect(() => {
    if (!src) return
    let live = true
    void averageColor(src).then((rgb) => live && setGot({ src, rgb }))
    return () => {
      live = false
    }
  }, [src])
  const rgb = got && got.src === src ? got.rgb : null
  return rgb ? tintVars(rgb, theme) : undefined
}
