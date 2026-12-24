// Which own playlists hold a song: the player's menus check them (a click takes the song out) and name the one the queue plays from.
type Own = { id: number; name: string; custom: boolean }

export const holds = (orders: Record<number, number[]>, playlistId: number, trackId: number) => !!orders[playlistId]?.includes(trackId)

/** The own playlist the queue plays from (its name is all the queue keeps) when it still holds the song. */
export function playingFrom<P extends Own>(playlists: P[], orders: Record<number, number[]>, from: string | undefined, trackId: number): P | undefined {
  // shortcut: matched by name, two own playlists with one name give the first; the checks in "Add to playlist" still cover both.
  return from ? playlists.find((p) => p.custom && p.name === from && holds(orders, p.id, trackId)) : undefined
}

/**
 * How "Remove from this playlist" takes a song out of the playlist whose page it is shown on: by its row when the list
 * is in the playlist's own order, else by the song (sorted, searched or with hidden songs the rows don't match). An
 * imported playlist only gives up the songs added to it here. Undefined: not offered.
 */
export function removalHere(playlist: { custom: boolean; added?: number[] } | undefined, trackId: number, row?: number): { row: number } | 'song' | undefined {
  if (!playlist) return undefined
  if (playlist.custom) return row === undefined ? 'song' : { row }
  return playlist.added?.includes(trackId) ? 'song' : undefined
}

/** A playlist's row and the song seen in it: Rust removes it only if that song is still there. */
export type PlaylistRow = [position: number, trackId: number]

/** The rows of a playlist holding any of these songs (every copy of a song added twice). */
export const rowsHolding = (order: number[], trackIds: number[]) => order.flatMap((id, position): PlaylistRow[] => (trackIds.includes(id) ? [[position, id]] : []))
