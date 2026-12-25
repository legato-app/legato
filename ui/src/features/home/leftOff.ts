import type { LibraryPlaylist, LibraryTrack, Play } from '../../shared/api'
import { progress } from '../books/books'
import { FROM_PLAYLIST } from '../player/fromLabel'
import { placeKey } from '../player/listens'
import { fitsList } from '../player/queue'
import type { Points } from '../player/resumePoints'
import type { usePlayer } from '../player/store'

type SavedQueue = Parameters<ReturnType<typeof usePlayer.getState>['resume']>[0]

/** What was left half-way: the songs of its list in the order they play, the one it stopped at and the place in it. */
export interface LeftOff {
  songs: LibraryTrack[]
  at: number
  ms: number
  playlistId?: number
  /** Its list's name when it isn't a playlist of the library. None: a song on its own (an audiobook, a long set). */
  name?: string
  /** The saved session itself: it plays back whole, its order and what was queued included. */
  saved?: SavedQueue
}

/** What the player holds, or is about to: the bar at the foot of the window is there for that one. */
export interface Loaded {
  playlistId?: number
  songId?: number
}

interface Library {
  tracks: LibraryTrack[]
  playlists: LibraryPlaylist[]
  /** A playlist's songs as its page plays them. */
  songsOf: (playlist: LibraryPlaylist) => LibraryTrack[]
  points: Points
  /** Where unfinished plays stopped (listens.ts `loadPlaces`). */
  places: Record<string, number>
  canPlay: (track: LibraryTrack) => boolean
}

/** Heard to the end, or near enough that a play of it counts as complete (listens.ts). */
const heardWhole = (ms: number, track: LibraryTrack) => !!track.durationMs && ms >= 0.9 * track.durationMs

/**
 * The last list left before its end, from the play history: a playlist, at the song it stopped at (the next one when that
 * song was heard whole), or a long song on its own with a place kept (`resumeLong.ts`). A song gone from the playlist: the
 * one heard before it tells the place. Null: nothing was left half-way.
 */
export function leftOff(plays: Play[], { tracks, playlists, songsOf, points, places, canPlay }: Library, loaded: Loaded): LeftOff | null {
  const byId = new Map(tracks.map((track) => [track.id, track]))
  const seen = new Set([loaded.playlistId])
  for (const play of [...plays].sort((a, b) => b.startedAt - a.startedAt)) {
    const track = byId.get(play.trackId)
    if (!track) continue
    const playlist = play.fromKind === FROM_PLAYLIST ? playlists.find((one) => one.id === play.fromId) : undefined
    if (!playlist) {
      const place = progress(points, track)
      if (place && track.id !== loaded.songId && canPlay(track)) return { songs: [track], at: 0, ms: place.ms }
      continue
    }
    if (seen.has(playlist.id)) continue
    const songs = songsOf(playlist)
    const stopped = songs.findIndex((song) => song.id === track.id)
    if (stopped < 0) continue
    // Its latest play decides: a playlist heard to its end isn't one to pick up at an older place.
    seen.add(playlist.id)
    // A play from before places were kept: the time heard of it.
    const stoppedMs = places[placeKey(play)] ?? play.listenedMs
    const whole = play.completed || heardWhole(stoppedMs, track)
    const at = songs.findIndex((song, i) => i >= (whole ? stopped + 1 : stopped) && canPlay(song))
    if (at < 0) continue
    const ms = at !== stopped || whole ? 0 : (progress(points, track)?.ms ?? stoppedMs)
    return { songs, at, ms, playlistId: playlist.id }
  }
  return null
}

/** The saved session (`restore`) as something left half-way. Null: it had come to its end. */
export function leftInSession(queue: SavedQueue): LeftOff | null {
  const order = fitsList(queue.order, queue.index, queue.list.length) ? queue.order : queue.list.map((_, i) => i)
  const at = order.indexOf(queue.index)
  if (at < 0 || (at === order.length - 1 && heardWhole(queue.positionMs, queue.list[queue.index]))) return null
  return { songs: order.map((i) => queue.list[i]), at, ms: queue.positionMs, playlistId: queue.fromKind === FROM_PLAYLIST ? queue.fromId : undefined, name: queue.from, saved: queue }
}
