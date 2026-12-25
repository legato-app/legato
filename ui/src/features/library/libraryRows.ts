import { useStore } from '../../app/store'
import { api, type LibraryTrack } from '../../shared/api'
import { isRemote } from '../player/store'
import { isStation } from '../radio/station'
import { ownRow } from './ownRow'

/** The library ids of these songs, a recommendation added to the library first: a playlist holds library rows. A radio station is no song: left out. */
export async function libraryRows(tracks: LibraryTrack[]): Promise<number[]> {
  const library = useStore.getState().tracks
  const own = tracks.filter((t) => !isStation(t)).map((t) => ownRow(t, library))
  const ids: number[] = []
  try {
    for (const t of own) ids.push(isRemote(t) ? await api.addTrack(t) : t.id)
  } finally {
    // Stopped halfway: the songs already in show.
    if (own.some(isRemote)) await useStore.getState().refreshChanged()
  }
  return ids
}
