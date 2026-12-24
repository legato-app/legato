import { notifyError } from '../../app/notifyError'
import { api, type LibraryTrack, type Track } from '../../shared/api'
import { nextIndex } from './queue'
import { remoteTrack, usePlayer } from './store'

let latest = 0
type Queue = Pick<ReturnType<typeof usePlayer.getState>, 'list' | 'order' | 'index' | 'repeat' | 'playId'>

/** Whether the queue still is what it was: not another list (songs added go after its first one), nor another of its songs
 *  than the one that follows. The queue's place says so at once; `playId` also changes when the player loads a song again,
 *  and only once a song looked up is found. */
function untouched(before: Queue, now: Queue) {
  if (now.list[0] !== before.list[0]) return false
  // Dropped files: no queue.
  if (!now.list.length) return now.playId === before.playId
  // Past the last one, the similar songs that were added.
  const next = nextIndex(before.order, before.index, 1, before.repeat, true) ?? before.list.length
  return now.index === before.index || now.index === next
}

/**
 * Plays songs that must be fetched first (a card's list, a playlist's), unless the user started something else
 * meanwhile: another of these, or a song. `play`: how they start, the first one by default.
 * shortcut: Next pressed during the wait loses to these songs, it looks like a song that ended; until the player says who moved on.
 */
export async function playWhenReady(songs: Promise<LibraryTrack[]>, play = (tracks: LibraryTrack[]) => usePlayer.getState().playTracks(tracks, 0)) {
  const mine = ++latest
  const before = usePlayer.getState()
  try {
    const tracks = await songs
    if (mine === latest && untouched(before, usePlayer.getState()) && tracks.length) play(tracks)
  } catch (error) {
    notifyError(error)
  }
}

/** A catalog song with its full version, looked up on YouTube when it has none (nothing written); as it is when there is none. */
export const inFull = (track: Track): Promise<LibraryTrack> => api.resolveTrack(track).catch(() => track).then(remoteTrack)
