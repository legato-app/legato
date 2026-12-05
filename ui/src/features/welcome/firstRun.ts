import { appleLink, deezerLink, soundcloudLink, spotifyList, spotifySongLink } from '../../shared/format'

/** First launch: shown once, while the library is still empty (an update never shows it to someone with music). */
export function shouldWelcome(welcomed: boolean, songs: number, playlists: number): boolean {
  return !welcomed && songs === 0 && playlists === 0
}

/** What a pasted link brings: a public Spotify, Deezer or Apple Music playlist or album (imported whole), a YouTube or
 * SoundCloud song (added), or a Spotify song (shown in the search, found on YouTube). */
export type LinkKind = 'spotify' | 'deezer' | 'apple' | 'youtube' | 'soundcloud' | 'spotifySong'
export function linkKind(text: string): LinkKind | null {
  if (spotifyList(text)) return 'spotify'
  if (deezerLink(text)) return 'deezer'
  if (appleLink(text)) return 'apple'
  if (soundcloudLink(text)) return 'soundcloud'
  if (spotifySongLink(text)) return 'spotifySong'
  return /youtu\.?be/i.test(text) ? 'youtube' : null
}

/** Nothing but a YouTube link: "youtube rewind" typed in search stays a search. */
export const youtubeLink = (text: string) => /^(https?:\/\/)?([\w-]+\.)?(youtube\.com|youtu\.be)\/\S+$/i.test(text.trim())

/** A single song's link: the search shows that song (a YouTube or SoundCloud one is added too). */
export const songLink = (text: string) => {
  const kind = linkKind(text)
  return kind === 'soundcloud' || kind === 'spotifySong' || (kind === 'youtube' && youtubeLink(text))
}

/** A link is not a text query: no catalog, lyrics or suggestion is asked about it. */
export const isTextQuery = (text: string) => !isListLink(text) && !songLink(text)

/** A link that imports a whole playlist or album (not a single YouTube song). */
export const isListLink = (text: string) => ['spotify', 'deezer', 'apple'].includes(linkKind(text) ?? '')
