import type { ListRef } from '../../shared/api'

export const isAlbum = (list: ListRef) => list.type === 'browse' && list.id.startsWith('MPRE')

/** A list's own page on music.youtube.com. */
export function listUrl(list: ListRef) {
  if (list.type === 'radio') return list.videoId ? `https://music.youtube.com/watch?v=${list.videoId}&list=${list.playlistId}` : `https://music.youtube.com/playlist?list=${list.playlistId}`
  return list.id.startsWith('VL') ? `https://music.youtube.com/playlist?list=${list.id.slice(2)}` : `https://music.youtube.com/browse/${list.id}`
}
