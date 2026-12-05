import type { LibraryTrack } from '../../shared/api'
import { albumKey, albumKeyOf } from '../library/filter'
import type { KeptAlbum } from '../../shared/theme/theme'

/** A song that can be copied here: one of a music server, with no file on this device. */
export const keepable = (track: LibraryTrack) => !!track.ids.server && !track.ids.local

/** A playlist's songs that can be copied, from its track ids. */
export const playlistSongsToKeep = (byId: Map<number, LibraryTrack>, order: number[] = []) => order.flatMap((id) => byId.get(id) ?? []).filter(keepable)

/** An album's songs that can be copied: matched by name, as the album page does (the library keeps no album id). */
export function albumSongsToKeep(tracks: LibraryTrack[], { album, artist }: KeptAlbum) {
  const key = albumKey(album, artist)
  return tracks.filter((track) => keepable(track) && albumKeyOf(track) === key)
}

/** The server items of everything kept, each once: the whole list Rust copies from. */
export function wantedItems(tracks: LibraryTrack[], orders: Record<number, number[]>, keptPlaylists: number[], keptAlbums: KeptAlbum[]): string[] {
  const byId = new Map(tracks.map((track) => [track.id, track]))
  const albums = new Set(keptAlbums.map(({ album, artist }) => albumKey(album, artist)))
  const kept = [...keptPlaylists.flatMap((id) => playlistSongsToKeep(byId, orders[id])), ...(albums.size ? tracks.filter((track) => keepable(track) && albums.has(albumKeyOf(track) ?? '')) : [])]
  return [...new Set(kept.map((track) => track.ids.server!))]
}

/**
 * The one sender of the kept list. Nothing before the settings and the library are read: an empty list then would
 * delete every copy. Only a list or a mobile data choice that changed goes; one that failed to go is sent again at the
 * next change.
 */
export function offlineSender(deps: { loaded: () => boolean; wanted: () => string[]; mobileData: () => boolean; send: (items: string[], mobileData: boolean) => Promise<unknown> }) {
  let sent: string | null = null
  let lane: Promise<unknown> = Promise.resolve()
  return () => {
    const next = lane.then(async () => {
      if (!deps.loaded()) return
      const items = deps.wanted()
      const mobileData = deps.mobileData()
      const list = [mobileData, ...items].join('\n')
      if (list === sent) return
      await deps.send(items, mobileData)
      sent = list
    })
    lane = next.catch(() => {})
    return next
  }
}
