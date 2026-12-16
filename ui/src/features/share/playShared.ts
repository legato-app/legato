import { useStore } from '../../app/store'
import { api, type LibraryTrack, type SharedSong } from '../../shared/api'
import { region } from '../../shared/format'
import { remoteTrack, usePlayer } from '../player/store'
import { notifyError } from '../../app/notifyError'
import { tr } from '../../shared/i18n/i18n'

/** What `playSharedSong` leans on, replaceable in tests. */
export interface PlayDeps {
  song: (code: string, password?: string) => Promise<SharedSong>
  library: () => LibraryTrack[]
  play: (list: LibraryTrack[]) => void
  fail: (e: unknown) => void
  /** A short note, the sender's name for one. */
  tell: (text: string) => void
}

const live: PlayDeps = {
  song: (code, password) => api.shareSong(code, region(), password),
  library: () => useStore.getState().tracks,
  play: (list) => usePlayer.getState().playTracks(list, 0),
  fail: notifyError,
  tell: (text) => useStore.getState().notify(text),
}

/**
 * A shared code that holds ONE song (a link, the picture of "Share as a picture"): it plays, instead of the import box for a
 * playlist. The library's own row when it has the song, else the song with the sources it came with (YouTube, Apple), found on
 * YouTube when the sender gave only a title. It is played, not added: Add to library stays the user's call. True = played.
 * A link made while signed in to Discord names its sender, said as not verified (as the import box says it for a playlist).
 */
export async function playSharedSong(code: string, d: PlayDeps = live, password?: string): Promise<boolean> {
  try {
    const { track, libraryId, by } = await d.song(code, password)
    d.play([d.library().find((t) => t.id === libraryId) ?? remoteTrack(track)])
    if (by) d.tell(tr('Shared by {name} (not verified)', { name: by.name }))
    return true
  } catch (e) {
    d.fail(e)
    return false
  }
}
