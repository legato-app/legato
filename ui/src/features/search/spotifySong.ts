// A pasted Spotify song link, looked up once per session: coming back to the results would cost a request to Spotify and
// a YouTube search again, counted against this address.
import { api, type Track } from '../../shared/api'

const MOST_KEPT = 50
const asked = new Map<string, Promise<Track>>()

export function lookUpSong(link: string): Promise<Track> {
  let song = asked.get(link)
  if (!song) {
    song = api.spotifySong(link)
    asked.set(link, song)
    // A failure is not kept: the next ask tries again.
    song.catch(() => asked.delete(link))
    if (asked.size > MOST_KEPT) asked.delete(asked.keys().next().value!)
  }
  return song
}
