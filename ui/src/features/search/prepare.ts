import type { LibraryTrack } from '../../shared/api'
import { groupAlbums, groupArtists } from '../library/filter'
import { formOf } from './match'

const once = <Made>(make: (tracks: LibraryTrack[]) => Made) => {
  const made = new WeakMap<LibraryTrack[], Made>()
  return (tracks: LibraryTrack[]) => {
    if (!made.has(tracks)) made.set(tracks, make(tracks))
    return made.get(tracks)!
  }
}
const artistsOf = once(groupArtists)
const albumsOf = once(groupAlbums)
/** A library's artists and albums, made once for the search field and the Search page. */
export const groupsOf = (tracks: LibraryTrack[]) => ({ artists: artistsOf(tracks), albums: albumsOf(tracks) })

// Songs between two looks at the clock.
const STEP = 50
/** How far each library is ready: its songs' forms, then its artists, then its albums. */
const reached = new WeakMap<LibraryTrack[], number>()

/** Makes what a search reads of a library, a step at a time while there is `time`. True once it is all made. */
export function prepare(tracks: LibraryTrack[], time: () => boolean): boolean {
  const steps = [artistsOf, albumsOf]
  const end = tracks.length + steps.length
  let at = reached.get(tracks) ?? 0
  do {
    if (at < tracks.length) {
      for (const track of tracks.slice(at, at + STEP)) formOf(track)
      at = Math.min(at + STEP, tracks.length)
    } else if (at < end) steps[at++ - tracks.length](tracks)
  } while (at < end && time())
  reached.set(tracks, at)
  return at === end
}

/** Songs that add a ms to the pause waited for, and the work done between two letters, ms. */
const SONGS_PER_MS = 500
const TURN = 8

/** Calls back once typing pauses and `tracks` can be searched at once: a large library never holds up the next letter. Returns cancel. */
export function whenReady(tracks: LibraryTrack[], ready: () => void): () => void {
  const turn = () => {
    const end = performance.now() + TURN
    if (prepare(tracks, () => performance.now() < end)) ready()
    else timer = setTimeout(turn)
  }
  let timer = setTimeout(turn, tracks.length / SONGS_PER_MS)
  return () => clearTimeout(timer)
}
