import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { api, type LibraryTrack } from '../../shared/api'
import { playWhenReady } from '../player/playWhenReady'
import type { AlbumPage } from './albumPage'

/** Where a song's file says it goes in its album. */
export interface Place {
  disc: number
  number: number
}
type Places = Map<number, Place>

const NOWHERE: Places = new Map()

/** Counts the edits of song info: a number alone changes nothing in the library's rows, the open album page reads again. */
export const useTagEdits = create(() => ({ edits: 0 }))

/** Read from the files when an album is opened or played: the library keeps no track number. */
async function placesOf(tracks: LibraryTrack[]): Promise<Places> {
  const own = tracks.filter((t) => t.ids.local)
  if (tracks.length < 2 || !own.length) return NOWHERE
  try {
    const tags = await api.readTags(own.map((t) => t.id))
    return new Map(own.flatMap((t, i) => (tags[i].track ? [[t.id, { disc: tags[i].disc ?? 1, number: tags[i].track }] as const] : [])))
  } catch {
    // The library's own order.
    return NOWHERE
  }
}

/** An album's songs by disc then track number, those without one after, as they were. */
export function byPlace(tracks: LibraryTrack[], places: Places): LibraryTrack[] {
  if (!places.size) return tracks
  const last = { disc: Infinity, number: Infinity }
  const at = (t: LibraryTrack) => places.get(t.id) ?? last
  // `||`: Infinity - Infinity is NaN, the order kept.
  return [...tracks].sort((a, b) => at(a).disc - at(b).disc || at(a).number - at(b).number || 0)
}

/** The page's rows when every song has its number; else null, a plain list. */
export function placedRows(ordered: LibraryTrack[], places: Places): AlbumPage | null {
  const rows = ordered.flatMap((mine) => {
    const place = places.get(mine.id)
    return place ? [{ ...place, mine }] : []
  })
  if (!rows.length || rows.length < ordered.length) return null
  return { rows, extras: [], ordered, discs: new Set(rows.map((r) => r.disc)).size }
}

export const inAlbumOrder = async (tracks: LibraryTrack[]) => byPlace(tracks, await placesOf(tracks))

export const playAlbum = (tracks: LibraryTrack[], play?: (tracks: LibraryTrack[]) => void) => void playWhenReady(inAlbumOrder(tracks), play)

/** The places of an album page's songs, read again when they change. */
export function useAlbumPlaces(tracks: LibraryTrack[]): Places {
  const edits = useTagEdits((s) => s.edits)
  const [places, setPlaces] = useState(NOWHERE)
  useEffect(() => {
    let live = true
    void placesOf(tracks).then((found) => live && setPlaces(found))
    return () => void (live = false)
  }, [tracks, edits])
  return places
}
