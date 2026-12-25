import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { counts } from './listenbrainzRules'
import { onListenEnd } from '../player/listens'
import { usePlayer } from '../player/store'
import { sampling } from '../player/sample'
import { useServers } from './serverStore'

/** One server read whole into the library, then the library and the row refreshed. Returns the songs, or throws. */
export async function syncServer(key: string) {
  useServers.setState({ syncing: key })
  try {
    const done = await api.serverSync(key)
    await useStore.getState().refresh()
    return done
  } finally {
    useServers.setState({ syncing: null })
    void useServers.getState().refresh()
  }
}

/** Plays back to the server a song came from: now playing at its start; at its end the time heard and whether it
 * counts (past half of it or 4 minutes). Each kind takes what it knows (Subsonic: the listen; Jellyfin: the stop
 * too; Plex: the listen). */
export function startServers() {
  void useServers.getState().refresh()
  // A radio station (`radio:<address>`) is no song of a server: nothing is reported.
  const serverId = (trackId: number) => {
    const id = (usePlayer.getState().list.find((t) => t.id === trackId) ?? useStore.getState().tracks.find((t) => t.id === trackId))?.ids.server
    return id?.startsWith('radio:') ? undefined : id
  }
  // When each song started (unix ms), for its listen's end (the next song has started by then).
  const started = new Map<number, number>()
  const offEnd = onListenEnd((play, durationMs) => {
    const id = serverId(play.trackId)
    if (!id || !started.has(play.trackId)) return
    void api.serverScrobble(id, started.get(play.trackId) ?? play.startedAt * 1000, counts(durationMs, play.listenedMs), Math.max(0, Math.round(play.listenedMs))).catch(() => {})
  })
  let last: number | undefined
  const off = usePlayer.subscribe((s) => {
    const trackId = s.now?.trackId
    if (!s.now || !s.playing || trackId === undefined || trackId === last || sampling()) return
    last = trackId
    // Heard from the server only: a song played from a file or YouTube isn't the server's play.
    if (s.now.via !== 'server') return
    const id = serverId(trackId)
    if (!id) return
    started.set(trackId, Date.now())
    if (started.size > 8) started.delete(started.keys().next().value!)
    void api.serverScrobble(id, Date.now(), false).catch(() => {})
  })
  return () => {
    off()
    offEnd()
  }
}
