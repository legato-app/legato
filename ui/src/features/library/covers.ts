import type { LibraryTrack } from '../../shared/api'
import { trackArt } from '../../shared/art'
import type { PlaylistCover } from '../../shared/theme/theme'
import { sortTracks } from './filter'

/**
 * How a playlist's cover is drawn: its first song's when nothing was picked. `source` (the service's logo, offered until
 * 2026-11-29) reads the same, and stays as saved: nothing is rewritten, and an older version still knows it.
 */
export function shownMode(pick: PlaylistCover | undefined): Exclude<PlaylistCover['mode'], 'source'> {
  return !pick || pick.mode === 'source' ? 'first' : pick.mode
}

/** What tells two songs' pictures apart. A local file's own cover has no address saved: its album stands for it, else
 *  the song itself. */
const coverKey = (song: LibraryTrack) => song.art || (song.album ? `local:${song.artist}|${song.album}` : `id:${song.id}`)

/** First `n` songs with artwork, each picture once, in the playlist's order or a library sort. */
export function coverTracks(ids: number[] | undefined, byId: Map<number, LibraryTrack>, order: PlaylistCover['order'], n: number): LibraryTrack[] {
  const list = (ids ?? []).flatMap((id) => byId.get(id) ?? [])
  const sorted = order === 'playlist' ? list : sortTracks(list, order)
  const out: LibraryTrack[] = []
  for (const t of sorted) {
    if (out.length === n) break
    if (trackArt(t).length && !out.some((x) => coverKey(x) === coverKey(t))) out.push(t)
  }
  return out
}

