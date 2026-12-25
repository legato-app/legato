import { api, type Shelf } from '../../shared/api'
import { NEW_ALBUMS } from '../ytm/words'

/** What the last ask gave: `nothing`, an Explore that came empty; `failed`, no answer, or one without the new albums. */
let last: 'albums' | 'nothing' | 'failed' | undefined

/** The last ask gave no albums: the next one may not either. */
export const cameEmpty = () => last === 'nothing' || last === 'failed'

/** YouTube Music's new albums, for someone signed out; null when there are none to show. An Explore that came empty isn't
 *  asked for again by Home until the app reopens. */
export async function newAlbums(): Promise<Shelf | null> {
  if (last === 'nothing') return null
  try {
    const { shelves } = await api.ytmExplore()
    const albums = shelves.find(({ more }) => more?.id === NEW_ALBUMS) ?? null
    last = albums ? 'albums' : shelves.length ? 'failed' : 'nothing'
    return albums
  } catch (error) {
    last = 'failed'
    throw error
  }
}
