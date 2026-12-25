import { locale, tr, trn } from './i18n/i18n'
export function formatDuration(ms: number | null): string {
  if (!ms) return ''
  const s = Math.round(ms / 1000)
  const h = Math.floor(s / 3600)
  const mm = String(Math.floor((s % 3600) / 60))
  const ss = String(s % 60).padStart(2, '0')
  return h ? `${h}:${mm.padStart(2, '0')}:${ss}` : `${mm}:${ss}`
}

export function timeAgo(at: number, now = Date.now()): string {
  const rtf = new Intl.RelativeTimeFormat(locale(), { numeric: 'auto' })
  const min = Math.round((at - now) / 60_000)
  if (min > -1) return tr('just now')
  if (min > -60) return rtf.format(min, 'minute')
  if (min > -60 * 24) return rtf.format(Math.round(min / 60), 'hour')
  return rtf.format(Math.round(min / 60 / 24), 'day')
}

/** 1.2 GB, 1.2 MB, 340 KB. */
export function formatBytes(n: number): string {
  if (n < 1024) return tr('{n} B', { n })
  if (n < 1024 * 1024) return tr('{n} KB', { n: Math.round(n / 1024) })
  const oneDecimal = (value: number) => value.toLocaleString(locale(), { maximumFractionDigits: 1, minimumFractionDigits: 1 })
  if (n < 1024 ** 3) return tr('{n} MB', { n: oneDecimal(n / 1024 / 1024) })
  return tr('{n} GB', { n: oneDecimal(n / 1024 ** 3) })
}

/** Thousands separator, the language's: 1,674 / 1 674. */
export const formatCount = (n: number) => n.toLocaleString(locale())

/** A rating in half stars (0..10) in words: "4.5 stars", "No rating". */
export const starsText = (half: number) => (half ? trn(half / 2, '{n} star', '{n} stars') : tr('No rating'))

/** What stands for a missing cover: the first letters of the title's first two words, bracketed words aside. */
export const initialsOf = (title: string) =>
  title
    .replace(/[([].*?[)\]]/g, '')
    .split(/\s+/)
    .filter((w) => /\p{L}|\d/u.test(w))
    .slice(0, 2)
    .map((w) => w.match(/[\p{L}\d]/u)![0])
    .join('')
    .toUpperCase() || '♪'

/** Spotify playlist or album link / URI (same rule as Rust spotify_embed::parse_link). */
export const spotifyList = (text: string) => /(open\.spotify\.com\/(intl-[a-z-]+\/)?(embed\/)?|spotify:)(playlist|album)[/:][A-Za-z0-9]{22}/.test(text)

/** The text holds one Spotify song's link or URI, words around it allowed (a copied message); several songs are a list's. */
export function spotifySongLink(text: string) {
  const links = text.matchAll(/(?<![^\s<("'])((https?:\/\/)?open\.spotify\.com\/(intl-[a-z-]+\/)?(embed\/)?track\/|spotify:track:)([A-Za-z0-9]{22})(?![A-Za-z0-9])/g)
  return new Set(Array.from(links, (link) => link[5])).size === 1
}

/** A YouTube or YouTube Music playlist's link, the link alone: same rule as Rust youtube::playlist_id. One that names a
 * video is that song's link. */
export const youtubeList = (text: string) => /^\s*(https?:\/\/)?((www|m|music)\.)?youtube\.com\/(playlist|watch)\?([^#\s]*&)?list=[\w-]{2,80}([&#]\S*)?\s*$/.test(text) && !/[?&]v=[\w-]{11}/.test(text)

/** Deezer playlist / album link or short link (a short one may lead to a song: Rust says so, the song is added
 * instead): same rule as Rust deezer::target, the link alone. */
export const deezerLink = (text: string) => /^\s*(https?:\/\/)?((www\.)?deezer\.com\/([a-z]{2}(-[a-z]{2})?\/)?(playlist|album)\/\d+|link\.deezer\.com\/s\/[A-Za-z0-9]+)\S*\s*$/i.test(text)

/** A Deezer song's link, the link alone: added (Rust deezer::Deezer::song). */
export const deezerSongLink = (text: string) => /^\s*(https?:\/\/)?(www\.)?deezer\.com\/([a-z]{2}(-[a-z]{2})?\/)?track\/\d+\S*\s*$/i.test(text)

/** Apple Music album / playlist link: same rule as Rust itunes::apple_target, the link alone. */
export const appleLink = (text: string) => /^\s*(https?:\/\/)?music\.apple\.com\/([a-z]{2}\/)?(album|playlist)\/\S+\s*$/i.test(text) && !appleSongLink(text)

/** An Apple Music song's link (`/song/…`, or an album's with `?i=`), the link alone: added (Rust itunes::link_song). */
export const appleSongLink = (text: string) => /^\s*(https?:\/\/)?music\.apple\.com\/([a-z]{2}\/)?(song\/\S*\/\d+\/?(\?\S*)?|album\/\S*[?&]i=\d+\S*)\s*$/i.test(text)

/** Song links from other services, read from the song's page: the same list as Rust song_page::SERVICES (hosts, then
 * what the path holds; a leading dot: any name under that domain). */
const SONG_PAGES: [string[], string[]][] = [
  [['tidal.com', 'www.tidal.com', 'listen.tidal.com'], ['/track/']],
  [['music.amazon.com', 'music.amazon.co.uk', 'music.amazon.de', 'music.amazon.fr', 'music.amazon.it', 'music.amazon.es', 'music.amazon.ca', 'music.amazon.co.jp', 'music.amazon.com.au', 'music.amazon.com.br', 'music.amazon.com.mx', 'music.amazon.in'], ['/tracks/', '/albums/']],
  [['open.qobuz.com', 'play.qobuz.com', 'www.qobuz.com'], []],
  [['.bandcamp.com'], ['/track/']],
  [['audiomack.com', 'www.audiomack.com'], []],
  [['play.anghami.com', 'open.anghami.com', 'anghami.com', 'www.anghami.com'], []],
  [['boomplay.com', 'www.boomplay.com'], ['/songs/', '/share/']],
  [['napster.com', 'www.napster.com', 'play.napster.com', 'web.napster.com'], []],
  [['pandora.com', 'www.pandora.com', 'pandora.app.link'], []],
  [['jiosaavn.com', 'www.jiosaavn.com'], ['/song/']],
  [['gaana.com', 'www.gaana.com'], ['/song/']],
  [['music.yandex.ru', 'music.yandex.com', 'music.yandex.by', 'music.yandex.kz'], ['/track/']],
  [['kkbox.com', 'www.kkbox.com'], []],
  [['audius.co'], []],
  [['beatport.com', 'www.beatport.com'], ['/track/']],
  [['shazam.com', 'www.shazam.com'], ['/song/', '/track/', '/snippet/']],
  [['genius.com'], []],
  [['last.fm', 'www.last.fm'], ['/music/']],
  [['musixmatch.com', 'www.musixmatch.com'], ['/lyrics/']],
  [['musicbrainz.org'], ['/recording/']],
  [['instagram.com', 'www.instagram.com'], ['/audio/']],
  [['tiktok.com', 'www.tiktok.com'], ['/music/']],
  [['song.link', 'odesli.co'], []],
  [['.lnk.to'], []],
  [['ffm.to'], []],
  [['distrokid.com'], ['/hyperfollow/']],
]

/** A song's link from another service (TIDAL, Amazon Music, Bandcamp, Instagram's audio pages…), the link alone. */
export function songPageLink(text: string) {
  const link = text.trim()
  if (!link || link.length > 2048 || /\s/.test(link)) return false
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(link) ? link : `https://${link}`)
  } catch {
    return false
  }
  if (!['http:', 'https:'].includes(url.protocol) || url.port || url.username || url.password) return false
  const host = url.hostname.toLowerCase()
  const path = url.pathname.toLowerCase()
  // An Amazon album page is a song's only with the song picked in it.
  if (host.startsWith('music.amazon.') && path.startsWith('/albums/') && !url.searchParams.has('trackAsin')) return false
  const ofHost = (name: string) => (name.startsWith('.') ? host.endsWith(name) && host.length > name.length : host === name)
  return path.length > 1 && SONG_PAGES.some(([hosts, paths]) => hosts.some(ofHost) && (!paths.length || paths.some((part) => path.includes(part))))
}

/** SoundCloud link, the link alone (a song's is added, Rust says plainly what isn't one): same rule as Rust soundcloud::is_soundcloud. */
export const soundcloudLink = (text: string) => /^\s*(https?:\/\/)?((www|m|on)\.)?soundcloud\.com\/\S+\s*$/i.test(text)

/** Store country for catalogs, from UI locale. */
export const region = () => new Intl.Locale(navigator.language).maximize().region ?? 'US'

/** Lowercase, no accents. For client-side search. */
/** File name from a title: no characters Windows refuses, no trailing dot or space, short. */
export const fileName = (s: string) =>
  s
    .replace(/[<>:"/\\|?*\p{Cc}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120)
    .replace(/[. ]+$/, '') || 'cover'

export const fold = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
/** `s` as itself inside a RegExp. */
export const escapeRegExp = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
