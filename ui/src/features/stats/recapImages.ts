import type { LibraryTrack } from '../../shared/api'
import { trackArt } from '../../shared/art'

/** A picture the canvas may read back (the art scheme answers with CORS), or null. */
export const picture = (src: string) =>
  new Promise<HTMLImageElement | null>((done) => {
    const image = new Image()
    image.crossOrigin = 'anonymous'
    image.onload = () => done(image)
    image.onerror = () => done(null)
    image.src = src
  })

/** A song's cover: the first of its pictures that loads. */
export async function cover(track: LibraryTrack | undefined): Promise<HTMLImageElement | null> {
  for (const src of track ? trackArt(track) : []) {
    const image = await picture(src)
    if (image) return image
  }
  return null
}

/** A picture filling its place (cut at the sides it overflows); a faint fill without one. */
export function paintCover(g: CanvasRenderingContext2D, image: HTMLImageElement | null, x: number, y: number, width: number, height: number, empty: string) {
  if (!image) {
    g.fillStyle = empty
    g.fillRect(x, y, width, height)
    return
  }
  // Placed bigger and clipped, no source rectangle: an SVG without a size of its own ignores one.
  const [natural, tall] = [image.naturalWidth || width, image.naturalHeight || height]
  const scale = Math.max(width / natural, height / tall)
  g.save()
  g.beginPath()
  g.rect(x, y, width, height)
  g.clip()
  g.drawImage(image, x + (width - natural * scale) / 2, y + (height - tall * scale) / 2, natural * scale, tall * scale)
  g.restore()
}
