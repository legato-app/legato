import type { LibraryTrack } from '../../shared/api'
import { canPlay, usePlayer } from './store'

/** Plays these songs shuffled, from a random one that can play. */
export function shufflePlay(tracks: LibraryTrack[]) {
  const playable = tracks.flatMap((track, index) => (canPlay(track) ? [index] : []))
  usePlayer.getState().playTracks(tracks, playable[Math.floor(Math.random() * playable.length)] ?? 0, undefined, true)
}
