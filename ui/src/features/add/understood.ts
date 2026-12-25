import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { formatCount } from '../../shared/format'
import { tr } from '../../shared/i18n/i18n'
import { offered } from '../../shared/liteCuts'
import { isLocalNetworkRefused } from '../../shared/localNetwork'
import { brandName } from '../../shared/ui/SourceIcon'
import { isRemixLink } from '../editor/remixLink'
import { isDiscordLink, takeLink } from '../library/discordDrop'
import { openLink } from '../share/openLink'
import { isShareCode } from '../share/shareCode'
import { isListLink, linkBrand, linkKind, songLink } from '../welcome/firstRun'
import { spotifyTracks } from './pasted'

type Brand = ReturnType<typeof linkBrand>

/** What Add music's field holds. `text`: what is sent, the link alone when a message came around it. */
export type Understood = { text: string } & (
  | { kind: 'words' | 'unknown' | 'several' | 'code' | 'shared' | 'discord' }
  | { kind: 'songs'; count: number; spotify: boolean }
  | { kind: 'song'; brand: Brand }
  | { kind: 'list'; brand: NonNullable<Brand> }
)

/** An address and nothing else, whatever the site: `https://…`, `spotify:artist:…`, `site.com/…`. */
const isAddress = (text: string) => /^([a-z][a-z0-9+.-]*:\/\/|spotify:|www\.|([\w-]+\.)+[a-z]{2,}\/)\S*$/i.test(text)

/** Songs taken from one list, at most: Rust's songlist::MAX_SEARCHED, and linklist::MAX_TRACKS for Spotify's links. */
const MOST = { typed: 2000, spotify: 3000 }

/** A YouTube link to one video: same rule as Rust youtube::video_id. A channel's or a page's is not a song. */
const isVideo = (text: string) => /(youtube\.com\/(watch\?([^#]*&)?v=|shorts\/|embed\/|live\/)|youtu\.be\/)[\w-]{11}/.test(text)

/** A song's link by its looks, whose site has more than songs: SoundCloud's playlists stay closed to apps (Rust soundcloud::SET). */
const isOneSong = (text: string) => songLink(text) && (linkKind(text) !== 'youtube' || isVideo(text)) && !(linkKind(text) === 'soundcloud' && /^[^?#]*\/sets\//.test(text))

/** A link that brings what it names, whatever is written around it in a message. */
const isWhole = (line: string) => isShareCode(line) || isDiscordLink(line) || isListLink(line)

/** The links a text of several lines is about, each once: one is taken, more are too many. None: a list of songs. */
function linksAmong(lines: string[]): string[] {
  const whole = lines.filter(isWhole)
  if (whole.length) return [...new Set(whole)]
  // Only links: Rust's list takes YouTube's videos as they are, and leaves out other services'.
  if (lines.every(isAddress)) return lines.every((line) => line.includes('://') && isVideo(line)) ? [] : [...new Set(lines)]
  // A shared song: its title or a word on one line, its link on the other.
  return lines.length === 2 ? lines.filter(isOneSong) : []
}

/** Reads the field, asking nothing of anyone: links by the same tests as a link pasted anywhere (`openLink`). */
export function understand(typed: string): Understood | null {
  const lines = typed.split('\n').flatMap((line) => line.trim() || [])
  if (!lines.length) return null
  // Spotify's copied songs, on one line or on many.
  const tracks = spotifyTracks(typed)
  if (tracks > 1 && !lines.some(isWhole)) return { kind: 'songs', text: typed.trim(), count: tracks, spotify: true }
  const links = lines.length === 1 ? lines : linksAmong(lines)
  if (!links.length) return { kind: 'songs', text: typed.trim(), count: lines.length, spotify: false }
  if (links.length > 1) return { kind: 'several', text: typed.trim() }
  const [text] = links
  if (/^\d{3}\s?\d{3}$/.test(text)) return { kind: 'code', text }
  if (isShareCode(text) || (offered('liveEditor') && isRemixLink(text))) return { kind: 'shared', text }
  if (isDiscordLink(text)) return { kind: 'discord', text }
  const link = linkKind(text)
  const brand = link && linkBrand(link)
  if (brand && isListLink(text)) return { kind: 'list', text, brand }
  if (isOneSong(text)) return { kind: 'song', text, brand }
  return { kind: isAddress(text) ? 'unknown' : 'words', text }
}

/** What the field says it understood, and its button's word. */
export function wording(found: Understood): { says: string; action: string } {
  switch (found.kind) {
    case 'words':
      return { says: tr('Search YouTube Music, YouTube and Apple Music'), action: tr('Search') }
    case 'songs': {
      const most = found.spotify ? MOST.spotify : MOST.typed
      if (found.count > most) return { says: tr('A long list: only its first {n} songs come in, each one found on YouTube', { n: formatCount(most) }), action: tr('Import') }
      // shortcut: counts lines; Rust also leaves out doubles and lone durations. Count there if the difference bothers.
      return { says: tr('A list of {n} songs: each one is found on YouTube', { n: formatCount(found.count) }), action: tr('Import') }
    }
    case 'code':
      return { says: tr('A friend’s code, on this network'), action: tr('Receive') }
    case 'shared':
      return { says: tr('Music shared from Legato'), action: tr('Open') }
    case 'discord':
      return { says: tr('A file shared on Discord'), action: tr('Open') }
    case 'list':
      return { says: found.brand === 'youtube' ? tr('A YouTube playlist: it comes in whole') : tr('A {service} list: its songs are found on YouTube', { service: brandName(found.brand) }), action: tr('Import') }
    case 'song':
      // Spotify's opens in the search (openLink).
      return { says: tr('One song'), action: found.brand === 'spotify' ? tr('Search') : tr('Add') }
    case 'several':
      return { says: tr('One link at a time'), action: tr('Import') }
    case 'unknown':
      return { says: tr('Legato can’t add music from this address'), action: tr('Add') }
  }
}

/** Nothing Legato can add: said, and the button stays off. */
export const isRefused = (found: Understood) => found.kind === 'unknown' || found.kind === 'several'

/** Does what the field said, once asked. False: it failed (the app's error line says why), to be tried again. */
export async function addUnderstood(found: Understood, listName: string): Promise<boolean> {
  const { text } = found
  const { searchFor, importSongList, importSpotifyLists } = useStore.getState()
  // An older error is not this one's.
  useStore.setState({ error: undefined })
  switch (found.kind) {
    case 'words':
      searchFor(text)
      return true
    case 'songs':
      // Spotify's copied links: the import screen, songs named from Spotify's pages first.
      if (!found.spotify) return (await importSongList(listName, text, null)) === true
      await importSpotifyLists(() => api.importSpotifyTracks(listName.trim() || tr('Spotify songs'), text))
      break
    case 'code':
      try {
        useStore.setState({ incoming: await api.nearbyReceive(text) })
        return true
      } catch (e) {
        if (!isLocalNetworkRefused(e)) useStore.setState({ error: String(e) })
        return false
      }
    case 'discord':
      await takeLink(text)
      break
    default:
      await openLink(text)
  }
  return !useStore.getState().error
}
