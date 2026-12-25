/** Songs put in a playlist from outside it (dropped on the sidebar or a search result, its menu's Add to): where they go. */
import { useStore } from '../../app/store'
import { notifyError } from '../../app/notifyError'
import type { LibraryPlaylist } from '../../shared/api'
import { takesEdits } from '../sources/serverStore'
import { addsHere } from './addTo'

const app = () => useStore.getState()

/** An imported playlist the app writes to at its source: one of your YouTube Music ones when signed in, a Subsonic server's. */
export const writable = (p: LibraryPlaylist) => !p.custom && ((p.source === 'youtube' && app().status.youtube.connected) || takesEdits(p))

/** A playlist the user can edit: their own, or one written at its service. */
export const editable = (p: LibraryPlaylist) => p.custom || writable(p)

/** Songs dropped on a playlist (sidebar): yours, one written at its source, another imported one (kept here). False = can't take them. */
export function canDropOn(p: LibraryPlaylist): boolean {
  return p.custom || writable(p) || addsHere(p, writable)
}
export function dropOn(p: LibraryPlaylist, ids: number[]) {
  if (!canDropOn(p)) return
  const there = writable(p)
  // Loaded on the first drop: the sidebar draws at launch.
  void import('./edits').then((m) => (there ? m.addToYoutubePlaylist(p, ids) : m.addToPlaylist(p.id, ids))).catch(notifyError)
}
