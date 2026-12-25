import { openPlaylist, useStore } from '../../app/store'
import { api, type LibraryPlaylist, type PlaylistEdit } from '../../shared/api'
import { tr, trn } from '../../shared/i18n/i18n'
import { notifyError } from '../../app/notifyError'
import { rowsHolding, type PlaylistRow } from './holding'

// Playlist edits with a toast each: added (Open), already there (Add anyway), removed (Undo).
const app = () => useStore.getState()
const nameOf = (id: number) => app().playlists.find((p) => p.id === id)?.name ?? tr('the playlist')
const titleOf = (id: number) => app().tracks.find((t) => t.id === id)?.title ?? tr('Song')
// Made here: an imported one takes a song once, at its newest end, and never a reorder.
const custom = (id: number) => !!app().playlists.find((p) => p.id === id)?.custom

/** "“Song”" for one, "3 songs" for more. */
export function songs(ids: number[]) {
  return ids.length === 1 ? tr('“{title}”', { title: titleOf(ids[0]) }) : trn(ids.length, '{n} song', '{n} songs')
}

/** True when it went through. A library read failing after it is said, and takes nothing back: its toast still offers Undo. */
async function edit(e: PlaylistEdit) {
  try {
    await api.editPlaylist(e)
  } catch (error) {
    notifyError(error)
    // Refused for a list that changed meanwhile: the one on screen follows, so the next try finds its rows.
    await app().refreshChanged().catch(() => {})
    return false
  }
  await app().refreshChanged().catch(notifyError)
  return true
}

const saidRemoved = (id: number, trackIds: number[], undo: PlaylistEdit) =>
  app().notify(tr('Removed from {name}: {songs}', { name: nameOf(id), songs: songs(trackIds) }), { kind: 'removed', action: { label: tr('Undo'), run: () => void edit(undo) } })

/** Add to one of your playlists. Already there: nothing added, toast offers to add them twice. */
export async function addToPlaylist(id: number, trackIds: number[], force = false) {
  if (!trackIds.length) return
  const have = new Set(app().orders[id] ?? [])
  const fresh = force ? trackIds : trackIds.filter((t) => !have.has(t))
  const name = nameOf(id)
  if (!fresh.length) {
    app().notify(trackIds.length === 1 ? tr('Already in {name}', { name }) : tr('All already in {name}', { name }), { kind: 'info', action: custom(id) ? { label: tr('Add anyway'), run: () => void addToPlaylist(id, trackIds, true) } : undefined })
    return
  }
  if (!(await edit({ type: 'add', id, trackIds: fresh }))) return
  const skipped = trackIds.length - fresh.length
  app().notify(tr('Added to {name}: {songs}', { name, songs: songs(fresh) }) + (skipped ? ` · ${trn(skipped, '{n} already there', '{n} already there')}` : ''), { action: { label: tr('Open'), run: () => openPlaylist(id) } })
}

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

/** Every occurrence of a song out of one of your playlists (or added here to an imported one); Undo puts each back where it was. */
export async function removeTrackFromPlaylist(id: number, trackId: number) {
  const rows = rowsHolding(app().orders[id] ?? [], [trackId])
  if (!(await edit({ type: 'removeTrack', id, trackId }))) return
  // An imported one takes it back at its newest end.
  saidRemoved(id, [trackId], custom(id) ? { type: 'putBack', id, rows } : { type: 'add', id, trackIds: [trackId] })
}

/** Rows out of one of your playlists, as the user saw them: one edit, one toast, Undo puts each back in its place. True once they are out. */
export async function removeRows(id: number, picked: PlaylistRow[]): Promise<boolean> {
  const rows = picked.toSorted(([a], [b]) => a - b)
  if (!rows.length || !(await edit({ type: 'removeMany', id, rows }))) return false
  saidRemoved(id, rows.map(([, trackId]) => trackId), { type: 'putBack', id, rows })
  return true
}

/**
 * The user's word on music or not, above the app's guess (null = the guess again); the lists follow. Hidden as not
 * music: Undo in the toast.
 */
/** The user's word that a song a source marked explicit isn't: the filter shows it from now on. Undo marks it again. */
export async function markNotExplicit(ids: number[], ok: boolean) {
  try {
    await api.setExplicit(ids, ok)
    await app().refreshChanged()
  } catch (e) {
    return notifyError(e)
  }
  if (ok) app().notify(tr('{songs} no longer marked explicit', { songs: songs(ids) }), { action: { label: tr('Undo'), run: () => void markNotExplicit(ids, false) } })
}

export async function markMusic(ids: number[], music: boolean | null) {
  try {
    await api.setMusic(ids, music)
    await app().refreshChanged()
  } catch (e) {
    return notifyError(e)
  }
  if (music === false) app().notify(tr('{songs} hidden: not music', { songs: songs(ids) }), { action: { label: tr('Undo'), run: () => void markMusic(ids, null) } })
  else if (music) app().notify(tr('{songs} back with your music', { songs: songs(ids) }))
}
