import { boxOf, sourceRect } from './artfit'
import { paletteOf } from './coverPalette'

export type Rgb = [number, number, number]

/** An image's pixels (RGBA) drawn `size` px square; null when it can't be read. Needs CORS: the art scheme sends it. */
export function pixels(src: string, size: number): Promise<Uint8ClampedArray | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onerror = () => resolve(null)
    img.onload = () => {
      try {
        const c = document.createElement('canvas')
        c.width = c.height = size
        // Read back at once: a canvas on the graphics card stalls the page while its pixels are copied.
        const ctx = c.getContext('2d', { willReadFrequently: true })!
        // Video frames: black bars would darken the colours.
        ctx.drawImage(img, ...sourceRect(img, boxOf(img, src)), 0, 0, size, size)
        resolve(ctx.getImageData(0, 0, size, size).data)
      } catch {
        resolve(null)
      }
    }
    img.src = src
  })
}

/** An image's colours, the most present first (coverPalette.ts); null when it can't be read, none when it's grey. */
export async function coverColors(src: string): Promise<Rgb[] | null> {
  const d = await pixels(src, 24)
  return d && paletteOf(d)
}

// How many pictures' colours are remembered, the oldest forgotten first.
const REMEMBERED = 500
const remembered = new Map<string, Rgb[]>()

/** coverColors kept in memory by image address. A picture that couldn't be read is tried again next time. */
export const rememberedColors = {
  get: (src: string) => remembered.get(src),
  async read(src: string): Promise<Rgb[] | null> {
    const colours = remembered.get(src) ?? (await coverColors(src))
    if (colours) {
      remembered.set(src, colours)
      if (remembered.size > REMEMBERED) remembered.delete(remembered.keys().next().value!)
    }
    return colours
  },
}
