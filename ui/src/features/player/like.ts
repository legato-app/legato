import { useMemo } from 'react'
import { useStore } from '../../app/store'
import { api, type LibraryPlaylist, type LibraryTrack } from '../../shared/api'
import { LIKED as NAME, ownLiked, youtubeLiked } from '../library/likedMusic'
import { tr } from '../../shared/i18n/i18n'
import { isRemote, usePlayer } from './store'
import { notifyError } from '../../app/notifyError'

// Like button (user's request 2026-10-26): song into the library and Liked Music. Signed in to YouTube Music = the
// account's own Liked Music (a real like there); else, or no YouTube version, a playlist of yours by that name.
// Both lists as Rust has them (raw): pages show yours folded into the account's.
const app = () => useStore.getState()

/** Library row id of a song; a recommendation once added shows up by its video. */
function libraryId(t: LibraryTrack, tracks: LibraryTrack[]) {
  if (!isRemote(t)) return t.id
  return t.ids.youtube ? tracks.find((x) => x.ids.youtube === t.ids.youtube)?.id : undefined
}

/** Liked Music playlists holding the song. */
function holding(t: LibraryTrack) {
  const { raw: { playlists, orders }, tracks } = app()
  const id = libraryId(t, tracks)
  if (id === undefined) return []
  return [youtubeLiked(playlists), ownLiked(playlists)].filter((p): p is LibraryPlaylist => !!p && !!orders[p.id]?.includes(id))
}

/** The song is in a Liked Music list. */
export const isLiked = (t: LibraryTrack) => holding(t).length > 0

export function useLiked(t: LibraryTrack | undefined) {
  // Re-run on library or playlist changes.
  useStore((s) => s.raw)
  useStore((s) => s.tracks)
  return !!t && holding(t).length > 0
}

/** Library ids in Liked Music, for long lists (one lookup per row). */
export function useLikedIds(): Set<number> {
  const { playlists, orders } = useStore((s) => s.raw)
  return useMemo(() => new Set([youtubeLiked(playlists), ownLiked(playlists)].flatMap((p) => (p ? (orders[p.id] ?? []) : []))), [playlists, orders])
}

/** Whether a song is among `ids` (library ids); a recommendation by its library row's video, as `libraryId`. */
export function likedAmong(ids: Set<number>, tracks: LibraryTrack[]): (t: LibraryTrack) => boolean {
  const videos = new Set(tracks.flatMap((t) => (ids.has(t.id) && t.ids.youtube ? [t.ids.youtube] : [])))
  return (t) => (isRemote(t) ? !!t.ids.youtube && videos.has(t.ids.youtube) : ids.has(t.id))
}

/** The same, for a long list's rows. */
export function useIsLiked() {
  const ids = useLikedIds()
  const tracks = useStore((s) => s.tracks)
  return useMemo(() => likedAmong(ids, tracks), [ids, tracks])
}

/** Thumbs down: ranked lower in mixes (Undo = back to normal), and on to the next song. */
export function lessLikeThis(t: LibraryTrack) {
  api
    .setTrackPref(t.id, 'less')
    .then(() => app().notify(tr('Less of this in your mixes'), { action: { label: tr('Undo'), run: () => void api.setTrackPref(t.id, null).catch(notifyError) } }), notifyError)
  usePlayer.getState().step(1)
}

/** Your music server's song: liked = starred there too (Settings › Accounts' direction decides, in Rust). */
function starOnServer(t: LibraryTrack, on: boolean) {
  const id = t.ids.server ?? app().tracks.find((x) => x.id === t.id)?.ids.server
  if (id && !id.startsWith('radio:')) api.serverStar(id, on).catch(notifyError)
}

// Songs whose like is on its way: a second tap meanwhile would undo or double it.
const running = new Set<number>()

export async function toggleLike(t: LibraryTrack) {
  if (running.has(t.id)) return
  running.add(t.id)
  try {
    const held = holding(t)
    if (held.length) {
      const id = libraryId(t, app().tracks)!
      for (const p of held) {
        if (p.custom) await app().editPlaylist({ type: 'removeTrack', id: p.id, trackId: id })
        else await api.removeFromPlaylist(p.id, id)
      }
      await app().refreshChanged()
      starOnServer(t, false)
      return
    }
    const id = libraryId(t, app().tracks) ?? (await api.addTrack(t))
    await app().refreshChanged()
    // Account set not to take changes (Settings › Accounts › Sync): your own list, no error.
    const sends = await api.syncDirections().then((d) => !['pull', 'off'].includes(d['youtube:0'] ?? 'both'), () => true)
    const yt = sends && app().status.youtube.connected && t.ids.youtube ? youtubeLiked(app().raw.playlists) : undefined
    // Refused by YouTube Music (signed out): kept in your own list, liked there at the next sync (sync_all).
    let refused: unknown = null
    if (yt)
      await api.addToYoutube(yt.id, [id]).catch((e: unknown) => {
        refused = e
      })
    if (!yt || refused) {
      const own = ownLiked(app().raw.playlists)?.id ?? (await app().editPlaylist({ type: 'create', name: NAME }))
      if (own === null) return
      await app().editPlaylist({ type: 'add', id: own, trackIds: [id] })
    }
    await app().refreshChanged()
    starOnServer(t, true)
    app().notify(tr('Added to {name}: {songs}', { name: NAME, songs: tr('“{title}”', { title: t.title }) }))
    if (refused) notifyError(refused)
  } catch (e) {
    notifyError(e)
  } finally {
    running.delete(t.id)
  }
}
