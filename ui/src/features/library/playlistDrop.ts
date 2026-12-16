/** Songs put in a playlist from outside it (dropped on the sidebar or a search result, its menu's Add to): where they go. */
import { useStore } from '../../app/store'
import { notifyError } from '../../app/notifyError'
import { api, type LibraryPlaylist } from '../../shared/api'
import { tr, trn } from '../../shared/i18n/i18n'
import { takesEdits } from '../sources/servers'
import { addsHere } from './addTo'
import { addToPlaylist, songs } from './edits'

const app = () => useStore.getState()

/** Adds songs to one of your YouTube Music playlists or your Subsonic server's (there too), with a toast saying what went in. */
export async function addToYoutubePlaylist(p: LibraryPlaylist, ids: number[]) {
  if (!ids.length) return
  try {
    const server = p.source === 'server'
    const r = await (server ? api.serverPlaylistAdd(p.id, ids) : api.addToYoutube(p.id, ids))
    await app().refreshChanged()
    const also = [r.already > 0 && trn(r.already, '{n} already there', '{n} already there'), r.noYoutube > 0 && (server ? trn(r.noYoutube, '{n} not on that server', '{n} not on that server') : trn(r.noYoutube, '{n} with no YouTube version', '{n} with no YouTube version'))].filter(Boolean).join(' · ')
    const open = { label: tr('Open'), run: () => app().go({ name: 'playlist', id: p.id }) }
    const what = { name: p.name, songs: r.added === ids.length ? songs(ids) : trn(r.added, '{n} song', '{n} songs') }
    const added = server ? tr('Added to {name} on your music server: {songs}', what) : tr('Added to {name} on YouTube Music: {songs}', what)
    if (r.added) app().notify(added + (also ? ` · ${also}` : ''), { action: open })
    else if (r.already) app().notify(ids.length === 1 ? tr('Already in {name}', { name: p.name }) : tr('All already in {name}', { name: p.name }), { kind: 'info', action: open })
    else app().notify(server ? tr('Nothing added to {name}: not on that server', { name: p.name }) : tr('Nothing added to {name}: no YouTube version', { name: p.name }), { kind: 'info' })
  } catch (e) {
    notifyError(e)
  }
}

/** An imported playlist the app writes to at its source: one of your YouTube Music ones when signed in, a Subsonic server's. */
export const writable = (p: LibraryPlaylist) => !p.custom && ((p.source === 'youtube' && app().status.youtube.connected) || takesEdits(p))

/** A playlist the user can edit: their own, or one written at its service. */
export const editable = (p: LibraryPlaylist) => p.custom || writable(p)

/** Songs dropped on a playlist (sidebar): yours, one written at its source, another imported one (kept here). False = can't take them. */
export function canDropOn(p: LibraryPlaylist): boolean {
  return p.custom || writable(p) || addsHere(p, writable)
}
export function dropOn(p: LibraryPlaylist, ids: number[]) {
  if (writable(p)) return void addToYoutubePlaylist(p, ids)
  if (canDropOn(p)) void addToPlaylist(p.id, ids)
}
