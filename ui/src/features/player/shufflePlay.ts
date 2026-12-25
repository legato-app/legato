import type { LibraryTrack } from '../../shared/api'
import { canPlay, usePlayer, type QueueStart } from './store'

/** Plays these songs shuffled, from a random one that can play. `start`: where they come from, when it isn't the page shown. */
export function shufflePlay(tracks: LibraryTrack[], start?: QueueStart) {
  const playable = tracks.flatMap((track, index) => (canPlay(track) ? [index] : []))
  usePlayer.getState().playTracks(tracks, playable[Math.floor(Math.random() * playable.length)] ?? 0, undefined, true, start)
}
