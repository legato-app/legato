import type { LibraryTrack } from '../../shared/api'

const SERVICES = ['youtube', 'apple', 'spotify'] as const

const indexes = new WeakMap<readonly LibraryTrack[], Map<string, LibraryTrack>>()

/** The library's songs by their id on each service, made once per library read. */
function indexOf(library: readonly LibraryTrack[]) {
  let index = indexes.get(library)
  if (!index) {
    index = new Map()
    for (const t of library)
      for (const service of SERVICES) {
        const key = `${service}:${t.ids[service]}`
        if (t.ids[service] && !index.has(key)) index.set(key, t)
      }
    indexes.set(library, index)
  }
  return index
}

/**
 * The library's row of a catalog song (a radio's, a search's), else the song itself. Same id on a service only: names never decide, a
 * live version, a remix or a cover is another song. shortcut: another upload of a song you have counts as another song.
 */
export function ownRow(t: LibraryTrack, library: readonly LibraryTrack[]): LibraryTrack {
  if (t.id > 0) return t
  const index = indexOf(library)
  for (const service of SERVICES) {
    const own = t.ids[service] && index.get(`${service}:${t.ids[service]}`)
    if (own) return own
  }
  return t
}
