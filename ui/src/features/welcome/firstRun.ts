import { appleLink, appleSongLink, deezerLink, deezerSongLink, songPageLink, soundcloudLink, spotifyList, spotifySongLink, youtubeList } from '../../shared/format'

/** First launch: shown once, while the library is still empty (an update never shows it to someone with music). */
export function shouldWelcome(welcomed: boolean, songs: number, playlists: number): boolean {
  return !welcomed && songs === 0 && playlists === 0
}

/** What a pasted link brings: a public Spotify, Deezer, Apple Music or YouTube playlist or album (imported whole), a song from
 * YouTube, SoundCloud, Deezer, Apple Music or another service (added, found on YouTube), or a Spotify song (shown in the
 * search, found on YouTube). */
export type LinkKind = 'spotify' | 'deezer' | 'apple' | 'youtubeList' | 'youtube' | 'soundcloud' | 'deezerSong' | 'appleSong' | 'otherSong' | 'spotifySong'
export function linkKind(text: string): LinkKind | null {
  if (spotifyList(text)) return 'spotify'
  if (deezerLink(text)) return 'deezer'
  if (deezerSongLink(text)) return 'deezerSong'
  if (appleSongLink(text)) return 'appleSong'
  if (appleLink(text)) return 'apple'
  if (youtubeList(text)) return 'youtubeList'
  if (soundcloudLink(text)) return 'soundcloud'
  if (spotifySongLink(text)) return 'spotifySong'
  if (songPageLink(text)) return 'otherSong'
  return /youtu\.?be/i.test(text) ? 'youtube' : null
}

/** Links whose song is added to the library (`addLink`): Rust names it, then finds it on YouTube. */
export const addsSong = (kind: LinkKind | null) => kind === 'youtube' || kind === 'soundcloud' || kind === 'deezerSong' || kind === 'appleSong' || kind === 'otherSong'

/** The brand shown beside a pasted link: a song's link wears its service's; another service's, none. */
export function linkBrand(kind: LinkKind): 'spotify' | 'deezer' | 'apple' | 'youtube' | 'soundcloud' | null {
  if (kind === 'spotifySong') return 'spotify'
  if (kind === 'deezerSong') return 'deezer'
  if (kind === 'appleSong') return 'apple'
  if (kind === 'youtubeList') return 'youtube'
  return kind === 'otherSong' ? null : kind
}

/** Nothing but a YouTube link: "youtube rewind" typed in search stays a search. */
export const youtubeLink = (text: string) => /^(https?:\/\/)?([\w-]+\.)?(youtube\.com|youtu\.be)\/\S+$/i.test(text.trim())

/** A single song's link: the search shows that song (one from any service but Spotify is added too). */
export const songLink = (text: string) => {
  const kind = linkKind(text)
  return kind === 'spotifySong' || (kind === 'youtube' ? youtubeLink(text) : addsSong(kind))
}

/** A link is not a text query: no catalog, lyrics or suggestion is asked about it. */
export const isTextQuery = (text: string) => !isListLink(text) && !songLink(text)

/** A link that imports a whole playlist or album (not a single YouTube song). */
export const isListLink = (text: string) => ['spotify', 'deezer', 'apple', 'youtubeList'].includes(linkKind(text) ?? '')
