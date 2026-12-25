import type { View } from '../../app/store'
import type { Play } from '../../shared/api'
import { isAlbum } from '../ytm/lists'

/** What a queue was started from: the page's kind, for the icon beside its name in Now Playing's "From …". */
export const FROM_KINDS = ['playlist', 'album', 'artist', 'songs', 'radio', 'mix', 'walk', 'dj'] as const
export type FromKind = (typeof FROM_KINDS)[number]
export const FROM_PLAYLIST = FROM_KINDS[0]

/** The page a queue is played from: its name, its kind, and the playlist id (its own small cover). Undefined on a page that is no list. Pure: `view` and `playlists` come from the stores. */
export function contextOf(view: View, playlists: { id: number; name: string }[], words: { songs: string }): { from: string; kind: FromKind; id?: number } | undefined {
  if (view.name === 'playlist') {
    const name = playlists.find((p) => p.id === view.id)?.name
    return name ? { from: name, kind: 'playlist', id: view.id } : undefined
  }
  if (view.name === 'album') return { from: view.album, kind: 'album' }
  if (view.name === 'ytmList') return { from: view.title, kind: isAlbum(view.list) ? 'album' : 'playlist' }
  if (view.name === 'artist') return { from: view.artist, kind: 'artist' }
  if (view.name === 'songs') return { from: words.songs, kind: 'songs' }
  return undefined
}

/** `playTracks`' start for a playlist played from elsewhere than its page: the player and the history know which one it is. */
export const fromPlaylist = (p: { id: number; name: string }) => ({ source: { from: p.name, fromKind: FROM_PLAYLIST, fromId: p.id } })

/** What a play keeps of where its queue was started. */
export type PlaySource = Pick<Play, 'fromKind' | 'fromId' | 'fromName'>

/** The kinds a play keeps a name for: the others are named when shown. */
const NAMED: readonly FromKind[] = ['album', 'artist', 'mix', 'radio']

/** The queue's source as a play keeps it: its kind; a playlist by its id (it may be renamed), an album, an artist, a mix or a radio by name. */
export function playSource(kind: FromKind | undefined, name: string | undefined, id: number | undefined): PlaySource {
  if (!kind) return {}
  if (kind === 'playlist') return { fromKind: kind, fromId: id }
  return NAMED.includes(kind) ? { fromKind: kind, fromName: name } : { fromKind: kind }
}

/**
 * A kept play's "From …": a playlist's name as it is now (a deleted one's as it was), an album's, artist's, mix's or
 * radio's as it was. Undefined when unknown, or for a kind with nothing to name (an artist walk).
 */
export function playContext(play: PlaySource, playlists: { id: number; name: string }[], words: { songs: string; dj: string }): { from: string; kind: FromKind; id?: number } | undefined {
  const kind = FROM_KINDS.find((known) => known === play.fromKind)
  if (!kind) return undefined
  // Without an id: a deleted playlist, named like the others below.
  if (kind === 'playlist' && play.fromId !== undefined) return contextOf({ name: 'playlist', id: play.fromId }, playlists, words)
  if (kind === 'songs') return contextOf({ name: 'songs' }, playlists, words)
  const from = kind === 'dj' ? words.dj : play.fromName
  return from ? { from, kind } : undefined
}

/** The accessible name of the whole label. */
export const fromAria = (from: string, name: string) => `${from} ${name}`
