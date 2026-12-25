import { useStore } from '../../app/store'
import { api, type LibraryTrack } from '../../shared/api'
import { isRemote } from '../player/store'
import { isStation } from '../radio/station'

const CATALOGS = ['youtube', 'apple', 'spotify'] as const

/** Each recommendation as its library row once added (same YouTube, Apple or Spotify id), else the song itself. */
export function ownRows(tracks: LibraryTrack[]): LibraryTrack[] {
  if (!tracks.some(isRemote)) return tracks
  const rows = new Map<string, LibraryTrack>()
  for (const row of useStore.getState().tracks)
    for (const catalog of CATALOGS) {
      const key = `${catalog}:${row.ids[catalog]}`
      if (row.ids[catalog] && !rows.has(key)) rows.set(key, row)
    }
  return tracks.map((t) => (isRemote(t) && CATALOGS.map((catalog) => rows.get(`${catalog}:${t.ids[catalog]}`)).find(Boolean)) || t)
}

/** The library ids of these songs, a recommendation added to the library first: a playlist holds library rows. A radio station is no song: left out. */
export async function libraryRows(tracks: LibraryTrack[]): Promise<number[]> {
  const own = ownRows(tracks.filter((t) => !isStation(t)))
  const ids: number[] = []
  try {
    for (const t of own) ids.push(isRemote(t) ? await api.addTrack(t) : t.id)
  } finally {
    // Stopped halfway: the songs already in show.
    if (own.some(isRemote)) await useStore.getState().refreshChanged()
  }
  return ids
}
