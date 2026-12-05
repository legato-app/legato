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
