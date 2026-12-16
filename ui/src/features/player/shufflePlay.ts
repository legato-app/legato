import type { LibraryTrack } from '../../shared/api'
import { usePlayer } from './store'

/** Plays these songs shuffled, from a random one. */
export function shufflePlay(tracks: LibraryTrack[]) {
  if (!tracks.length) return
  usePlayer.setState({ shuffle: true })
  usePlayer.getState().playTracks(tracks, Math.floor(Math.random() * tracks.length))
}
