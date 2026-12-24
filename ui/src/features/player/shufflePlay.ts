import type { LibraryTrack } from '../../shared/api'
import { usePlayer } from './store'

/** Plays these songs shuffled, from a random one. */
export function shufflePlay(tracks: LibraryTrack[]) {
  usePlayer.getState().playTracks(tracks, Math.floor(Math.random() * tracks.length), undefined, true)
}
