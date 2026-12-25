import type { HomeItem, LibraryPlaylist, LibraryTrack, Origin, SearchHit } from '../../shared/api'
import { fold } from '../../shared/format'
import { albumKey, primaryArtist, type AlbumGroup, type ArtistGroup, type PlayStats } from '../library/filter'
import { isAlbum } from '../ytm/lists'
import { criteriaTracks, parseCriteria, playlistsNamed, type Typed } from './criteria'
import { correct, formOf, hasWords, scoreOf, searchForm, tierOf, wordsOf } from './match'

/** Search page tabs. */
export type Kind = 'all' | 'songs' | 'videos' | 'albums' | 'artists' | 'playlists'
/** Search page: catalogs and library, or the library alone (no network). */
export type Scope = 'everywhere' | 'library'

/** A song = YouTube Music or Apple Music has it; a video = YouTube's video search found it (a song's video is both). */
export const isSong = (h: SearchHit) => h.from.includes('ytmusic') || h.from.includes('apple')
export const isVideo = (h: SearchHit) => h.from.includes('youtube')

// search_catalogs names the source first: "YouTube Music: …".
const PREFIX: Record<Origin, string> = { youtube: 'YouTube: ', ytmusic: 'YouTube Music: ', apple: 'Apple Music: ' }

/** What went wrong with one source's search, if it failed. */
export const errorOf = (errors: string[], o: Origin) => errors.find((e) => e.startsWith(PREFIX[o]))?.slice(PREFIX[o].length)

/** Whether every catalog looked in (`only`: that one) failed: nothing found is then no answer. */
export const allFailed = (errors: string[], only: Origin | null) => (only ? [only] : (Object.keys(PREFIX) as Origin[])).every((o) => errorOf(errors, o) !== undefined)

const isNamedAlike = (a: SearchHit, b: SearchHit) => searchForm(a.title) === searchForm(b.title) && searchForm(primaryArtist(a.artist)) === searchForm(primaryArtist(b.artist))

/** The song named apart (`found`: Music Detector's, or a pasted link's) as the catalogs have it: by its recording, else by its names, as YouTube Music gives no code. */
export const hitOf = (found: SearchHit, hits: SearchHit[] = []) =>
  hits.find((h) => (found.isrc && h.isrc === found.isrc) || (found.ids.apple && h.ids.apple === found.ids.apple)) ?? hits.find((h) => isNamedAlike(h, found))

export interface LibraryMatches {
  songs: LibraryTrack[]
  artists: ArtistGroup[]
  albums: AlbumGroup[]
  playlists: LibraryPlaylist[]
  /** The text with its typos fixed, when only that found something. */
  corrected?: string
}

const NONE: LibraryMatches = { songs: [], artists: [], albums: [], playlists: [] }
const any = (m: LibraryMatches) => m.songs.length + m.artists.length + m.albums.length + m.playlists.length > 0

// Groups' and playlists' names in search form, made once per object: [name, what it matches on, that without spaces].
const named = new WeakMap<object, [string, string, string]>()
function namesOf(x: object, name: () => string, hay: () => string) {
  let n = named.get(x)
  if (!n) {
    const h = searchForm(hay())
    n = [searchForm(name()), h, h.replace(/ /g, '')]
    named.set(x, n)
  }
  return n
}
/** A group's or a playlist's name in search form, ready once your library was searched. */
export const nameForm = (x: object, name: string) => named.get(x)?.[0] ?? searchForm(name)

/**
 * Criteria typed in the text (`in:`, `artist:`, `year:`…, criteria.ts): the songs that pass them, searched for the words
 * left, or all of them, the most played first. Artists and albums say nothing about a song's playlist or year, so
 * none; the playlists are the ones `in:` named.
 */
function narrowed(tracks: LibraryTrack[], playlists: LibraryPlaylist[], { criteria, words }: Typed, stats: PlayStats, orders: Record<number, number[]>): LibraryMatches {
  const passing = criteriaTracks(criteria, tracks, playlists, orders, stats)
  const plays = (t: LibraryTrack) => stats[t.id]?.[0] ?? 0
  const songs = wordsOf(words).length ? libraryMatches(passing, [], words, { artists: [], albums: [] }, stats).songs : [...passing].sort((a, b) => plays(b) - plays(a))
  const named = new Set(criteria.playlists.flatMap((value) => playlistsNamed(value, playlists)))
  return { songs, artists: [], albums: [], playlists: [...named].sort((a, b) => b.trackCount - a.trackCount) }
}

/**
 * Library side of a search: every word typed somewhere in the name (accents, case and marks ignored: "dont" finds
 * Don't, "acdc" AC/DC). Songs by how well they fit (scoreOf), then the most played; artists, albums and playlists
 * named by the text first, then starting with it, then the biggest. Albums match on their artist too. Nothing found:
 * the same with each unknown word's typo fixed (corrected). groups = the library's artists and albums, made once per
 * library (typing must stay fast at 50,000 songs). `orders`: each playlist's song ids, for `in:`.
 */
export function libraryMatches(tracks: LibraryTrack[], playlists: LibraryPlaylist[], q: string, groups: { artists: ArtistGroup[]; albums: AlbumGroup[] }, stats: PlayStats = {}, orders: Record<number, number[]> = {}): LibraryMatches {
  const typed = parseCriteria(q)
  if (typed.found) return narrowed(tracks, playlists, typed, stats, orders)
  const find = (words: string[]): LibraryMatches => {
    if (!words.length) return NONE
    const phrase = words.join(' ')
    const plays = (t: LibraryTrack) => stats[t.id]?.[0] ?? 0
    const rank = <T extends object>(list: T[], name: (x: T) => string, hay: (x: T) => string, size: (x: T) => number) =>
      list
        .flatMap((x) => {
          const [n, h, tight] = namesOf(x, () => name(x), () => hay(x))
          return words.every((w) => h.includes(w) || tight.includes(w)) ? [{ x, tier: tierOf(n, phrase) }] : []
        })
        .sort((a, b) => b.tier - a.tier || size(b.x) - size(a.x))
        .map((r) => r.x)
    return {
      songs: tracks
        .flatMap((t) => {
          const f = formOf(t)
          return hasWords(f, words) ? [{ t, score: scoreOf(f, words, phrase) }] : []
        })
        .sort((a, b) => b.score - a.score || plays(b.t) - plays(a.t) || a.t.title.length - b.t.title.length)
        .map((r) => r.t),
      artists: rank(groups.artists, (a) => a.artist, (a) => a.artist, (a) => a.count),
      albums: rank(groups.albums, (a) => a.album, (a) => `${a.album} ${a.artist}`, (a) => a.tracks.length),
      playlists: rank(playlists, (p) => p.name, (p) => p.name, (p) => p.trackCount),
    }
  }
  const words = wordsOf(q)
  const found = find(words)
  if (any(found) || !words.length) return found
  const fixed = correct(tracks, words)
  const again = fixed ? find(fixed) : NONE
  return any(again) ? { ...again, corrected: fixed!.join(' ') } : found
}

/** What tells one YouTube Music result from another: the id of its page or video. */
export const itemKey = ({ channel, list, track, title }: HomeItem) => channel ?? (list?.type === 'browse' ? list.id : list?.playlistId) ?? track?.ids.youtube ?? title

/** A card's line without YouTube Music's English words: an album's artists and year, who made a playlist, nothing for an artist. */
export function lineOf({ subtitle, by, channel, list }: HomeItem): string {
  if (channel) return ''
  const [, maker = '', ...rest] = subtitle.split(' • ').map((part) => part.trim())
  if (!list || !isAlbum(list)) return maker
  const year = rest.find((part) => /^(19|20)\d\d$/.test(part))
  return [by.map((artist) => artist.name).join(', ') || maker, year].filter(Boolean).join(' · ')
}

/** Each result once, the first one kept. */
export function once(items: HomeItem[]): HomeItem[] {
  const byKey = new Map<string, HomeItem>()
  for (const item of items) if (!byKey.has(itemKey(item))) byKey.set(itemKey(item), item)
  return [...byKey.values()]
}

/**
 * YouTube Music's artists, albums or playlists without the ones the library's matches (`mine`) already show: an artist by
 * name (the first of that name: two may share it), an album by name and artist, a playlist by its id, as strangers name theirs alike.
 */
export function beyondLibrary(items: HomeItem[], mine: LibraryMatches): HomeItem[] {
  if (!items.length) return items
  const artists = new Set(mine.artists.map((a) => fold(a.artist)))
  const albums = new Set(mine.albums.map((a) => albumKey(a.album, a.artist)))
  const playlists = new Set(mine.playlists.flatMap((p) => (p.source === 'youtube' ? [`VL${p.sourceId.split('~')[0]}`] : [])))
  // An album whose line links no artist still names them there.
  const named = (line: string) => line.split(' • ').map((name) => name.trim())
  return items.filter((item) => {
    // Taken out once hidden: the next one of that name is somebody else.
    if (item.channel) return !artists.delete(fold(primaryArtist(item.title)))
    if (!item.list || !isAlbum(item.list)) return !playlists.has(itemKey(item))
    const by = item.by.length ? item.by.map((artist) => artist.name) : named(item.subtitle)
    return !by.some((artist) => albums.has(albumKey(item.title, primaryArtist(artist))))
  })
}
