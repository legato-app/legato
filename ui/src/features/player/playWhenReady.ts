import { notifyError } from '../../app/notifyError'
import { api, type LibraryTrack, type Track } from '../../shared/api'
import { remoteTrack, usePlayer } from './store'

let latest = 0

/**
 * Plays songs that must be fetched first (a card's list, a playlist's), unless the user started something else
 * meanwhile: another of these, or a song. `play`: how they start, the first one by default.
 * shortcut: a song that ends by itself during the wait counts as something else, until the player says who moved on.
 */
export async function playWhenReady(songs: Promise<LibraryTrack[]>, play = (tracks: LibraryTrack[]) => usePlayer.getState().playTracks(tracks, 0)) {
  const mine = ++latest
  const before = usePlayer.getState()
  try {
    const tracks = await songs
    const now = usePlayer.getState()
    // A song looked up first changes the list at once, `playId` only when it starts. Songs queued meanwhile go after the first one.
    if (mine === latest && now.playId === before.playId && now.list[0] === before.list[0] && tracks.length) play(tracks)
  } catch (error) {
    notifyError(error)
  }
}

/** A catalog song with its full version, looked up on YouTube when it has none (nothing written); as it is when there is none. */
export const inFull = (track: Track): Promise<LibraryTrack> => api.resolveTrack(track).catch(() => track).then(remoteTrack)
