import { useEffect, useState } from 'react'
import { boxOf, sourceRect } from '../../shared/artfit'
import { pixels } from '../../shared/coverColors'
import { contrast, hexOf, mix, type Palette } from '../../shared/theme/theme'

// Canvas width; the window is ~6× wider, so 1 canvas px of blur ≈ 6 screen px.
const SIZE = 320
const SCREEN = 1920
const cache = new Map<string, string>()

/**
 * Cover blurred once on a canvas, returned as an image to stretch full screen. A live CSS blur on a full-window layer
 * costs a lot every repaint; a pre-blurred image costs nothing after. blur = screen px (Settings › Advanced). Drawn past
 * the edges so the blur has no transparent rim. Needs CORS (art scheme sends it).
 */
export function blurredBackdrop(src: string, blur: number): Promise<string> {
  const key = `${blur}|${src}`
  const hit = cache.get(key)
  if (hit) return Promise.resolve(hit)
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.decoding = 'async'
    img.onload = () => {
      const c = document.createElement('canvas')
      c.width = c.height = SIZE
      const ctx = c.getContext('2d')
      if (!ctx) return reject(new Error('No 2D canvas'))
      ctx.filter = `blur(${(blur * SIZE) / SCREEN}px) saturate(1.5)`
      const pad = blur ? SIZE * 0.12 : 0
      // Video frames: the picture only, not its black bars.
      ctx.drawImage(img, ...sourceRect(img, boxOf(img, src)), -pad, -pad, SIZE + 2 * pad, SIZE + 2 * pad)
      const url = c.toDataURL('image/jpeg', 0.92)
      if (cache.size > 40) cache.delete(cache.keys().next().value!)
      cache.set(key, url)
      resolve(url)
    }
    img.onerror = () => reject(new Error('Cover not readable'))
    img.src = src
  })
}

/** Backdrop image for the current cover; keeps the last one until the next is ready (no flash between songs). */
export function useBackdrop(src: string | undefined, blur: number): string | undefined {
  const [url, setUrl] = useState<string>()
  useEffect(() => {
    if (!src) return
    let live = true
    blurredBackdrop(src, blur).then((u) => live && setUrl(u), () => {})
    return () => {
      live = false
    }
  }, [src, blur])
  return src ? url : undefined
}

/** Now Playing's chips, lines and the empty part of its bars are the text's own ink, see-through: the theme's greys are lost
 *  on a cover, blurred or as a tint (the owner, 2026-12-25: "trop de trucs qu'on voit pas"). In percent of ink. */
const CHIP = 14
/** The bars' empty part: as far from the filled one as from the cover, whichever cover. Less is lost, more looks filled. */
const EMPTY = 42
const see = (percent: number) => `color-mix(in srgb, var(--ink) ${percent}%, transparent)`

/** Over the backdrop the quieter inks don't read either: every text takes the full one, its size and weight tell it apart. */
export const ON_BACKDROP: Record<string, string> = { '--raised': see(CHIP), '--track': see(EMPTY), '--ink-2': 'var(--ink)', '--ink-3': 'var(--ink)' }
/** On the flat tint, or none: the quietest ink alone, for a chip is lighter than the theme's own. */
export const ON_TINT: Record<string, string> = { '--raised': see(10), '--track': see(EMPTY), '--ink-3': 'var(--ink-2)' }

/** The lines, over either: as strong as the theme draws its own when that is more (High contrast). */
export function seenLines({ ink, bg, line, lineSoft }: Pick<Palette, 'ink' | 'bg' | 'line' | 'lineSoft'>): Record<string, string> {
  const atLeast = (percent: number, own: string) => {
    while (percent < 100 && contrast(mix(bg, ink, percent / 100), bg) < contrast(own, bg)) percent++
    return see(percent)
  }
  return { '--line-soft': atLeast(20, lineSoft), '--line': atLeast(32, line) }
}

/** The least veil (percent of the theme's background) over these pixels (RGBA) that keeps its text at 4.5:1 on a chip, a few
 *  specks aside. */
export function leastDim(rgba: ArrayLike<number>, { ink, bg }: Pick<Palette, 'ink' | 'bg'>): number {
  const colours: string[] = []
  for (let i = 0; i < rgba.length; i += 4) colours.push(hexOf([rgba[i], rgba[i + 1], rgba[i + 2]]))
  let dim = 0
  while (dim < 100 && colours.filter((colour) => contrast(ink, mix(mix(colour, bg, dim / 100), ink, CHIP / 100)) < 4.5).length > colours.length * 0.05) dim += 5
  return dim
}

/** The user's dimming, or more on a cover as light (or as dark) as the theme's text. */
export function useReadableDim(url: string | undefined, dim: number, { ink, bg }: Pick<Palette, 'ink' | 'bg'>): number {
  const [least, setLeast] = useState(0)
  useEffect(() => {
    if (!url) return
    let live = true
    void pixels(url, 12).then((rgba) => live && setLeast(rgba ? leastDim(rgba, { ink, bg }) : 0))
    return () => {
      live = false
    }
  }, [url, ink, bg])
  return url ? Math.max(dim, least) : dim
}
