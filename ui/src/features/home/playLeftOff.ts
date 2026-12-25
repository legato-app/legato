import type { LibraryPlaylist } from '../../shared/api'
import { FROM_PLAYLIST } from '../player/fromLabel'
import { heldByRoom, usePlayer } from '../player/store'
import type { LeftOff } from './leftOff'

type Playing = Pick<ReturnType<typeof usePlayer.getState>, 'now' | 'from' | 'fromKind' | 'fromId'>

/** The song playing when the player holds what was left: that playlist, that session's queue, or that song on its own. */
export function songInPlayer(left: LeftOff, { now, from, fromKind, fromId }: Playing): number | undefined {
  const same = left.playlistId !== undefined ? fromKind === FROM_PLAYLIST && fromId === left.playlistId : (!left.saved || from === left.name) && left.songs.some((song) => song.id === now?.trackId)
  return same ? now?.trackId : undefined
}

/** From the song and the place it stopped at. */
export function playLeftOff(left: LeftOff, playlist?: LibraryPlaylist) {
  const { resume, playTracks } = usePlayer.getState()
  // Not `playLastSession`: since Home opened, another song may be the last session.
  if (left.saved) return void (heldByRoom() || resume({ ...left.saved, paused: false }))
  playTracks(left.songs, left.at, undefined, undefined, { ms: left.ms, source: playlist && { from: playlist.name, fromKind: FROM_PLAYLIST, fromId: playlist.id } })
}
