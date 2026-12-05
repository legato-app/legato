import { playlistKey, type LibraryPlaylist, type LibraryTrack } from '../../shared/api'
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

/**
 * The kept keys as the library stands. An id saved by an older build becomes its playlist's key, or is forgotten. So is
 * a playlist made here that left: its key holds its id, which SQLite may give to the next one made, kept unasked.
 */
export function keptKeys(kept: string[], playlists: LibraryPlaylist[]): string[] {
  const keys = new Set(playlists.map(playlistKey))
  const byId = new Map(playlists.map((playlist) => [`id:${playlist.id}`, playlistKey(playlist)]))
  const now = kept.flatMap((key) => {
    if (key.startsWith('id:')) return byId.get(key) ?? []
    return key.startsWith('custom:') && !keys.has(key) ? [] : key
  })
  return [...new Set(now)]
}

/** The server items of everything kept, each once: the whole list Rust copies from. */
export function wantedItems(tracks: LibraryTrack[], orders: Record<number, number[]>, playlists: LibraryPlaylist[], keptPlaylists: string[], keptAlbums: KeptAlbum[]): string[] {
  const byId = new Map(tracks.map((track) => [track.id, track]))
  const ids = new Map(playlists.map((playlist) => [playlistKey(playlist), playlist.id]))
  const albums = new Set(keptAlbums.map(({ album, artist }) => albumKey(album, artist)))
  const kept = [...keptPlaylists.flatMap((key) => playlistSongsToKeep(byId, orders[ids.get(key) ?? -1])), ...(albums.size ? tracks.filter((track) => keepable(track) && albums.has(albumKeyOf(track) ?? '')) : [])]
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
