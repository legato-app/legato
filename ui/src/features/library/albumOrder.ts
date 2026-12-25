import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { api, type LibraryTrack } from '../../shared/api'
import { region } from '../../shared/format'
import { playWhenReady } from '../player/playWhenReady'
import { albumRows, type AlbumPage } from './albumPage'
import { primaryArtist } from './filter'

/** Where a song's file says it goes in its album. */
export interface Place {
  disc: number
  number: number
}
type Places = Map<number, Place>

const NOWHERE: Places = new Map()

/** A slow disk or a network share: past this the songs keep the library's order. Play is heard, and no row moves under the pointer later. */
const READ_WAIT_MS = 1000

const ownFiles = (tracks: LibraryTrack[]) => (tracks.length < 2 ? [] : tracks.filter((t) => t.ids.local))

/** Counts the edits of song info: a number alone changes nothing in the library's rows, the open album page reads again. */
export const useTagEdits = create(() => ({ edits: 0 }))

/** Read from the files when an album is opened or played: the library keeps no track number. */
async function placesOf(tracks: LibraryTrack[]): Promise<Places> {
  const own = ownFiles(tracks)
  if (!own.length) return NOWHERE
  try {
    const tags = await Promise.race([api.readTags(own.map((t) => t.id)), new Promise<null>((late) => setTimeout(() => late(null), READ_WAIT_MS))])
    if (!tags) return NOWHERE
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

/** The catalog's list if the album's page got it lately: nothing is asked of the network for a Play. */
const knownList = ([first, ...others]: LibraryTrack[]) =>
  first?.album && others.length ? api.albumInfo(primaryArtist(first.artist), first.album, [first, ...others].map((t) => t.id), region(), true).catch(() => null) : null

/** An album's songs as its page lists them. */
export async function inAlbumOrder(tracks: LibraryTrack[]) {
  const [places, info] = await Promise.all([placesOf(tracks), knownList(tracks)])
  const shown = byPlace(tracks, places)
  return info?.slots.length ? albumRows(info, shown).ordered : shown
}

export const playAlbum = (tracks: LibraryTrack[], play?: (tracks: LibraryTrack[]) => void) => void playWhenReady(inAlbumOrder(tracks), play)

/** The places of an album page's songs, read again when other songs are in it (not at each change of the library: the files
 *  are opened one by one). Undefined until first read: rows shown before would move. */
export function useAlbumPlaces(tracks: LibraryTrack[]): Places | undefined {
  const edits = useTagEdits((s) => s.edits)
  const key = ownFiles(tracks).map((t) => t.id).join()
  const [places, setPlaces] = useState(key ? undefined : NOWHERE)
  useEffect(() => {
    let live = true
    void placesOf(tracks).then((found) => live && setPlaces(found))
    return () => void (live = false)
  }, [key, edits]) // key = tracks
  return places
}
