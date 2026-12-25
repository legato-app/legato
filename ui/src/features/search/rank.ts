import type { HomeItem, LibraryPlaylist, LibraryTrack, SearchHit } from '../../shared/api'
import type { AlbumGroup, ArtistGroup } from '../library/filter'
import { parseCriteria } from './criteria'
import { formOf, searchForm, wordsOf } from './match'
import { itemKey, nameForm, type LibraryMatches } from './results'

/** One song of the results: yours, or a catalog's. Yours stands for both. */
export type Found = { own: LibraryTrack; hit?: undefined } | { hit: SearchHit; own?: undefined }
export const songOf = (found: Found) => found.own ?? found.hit
/** Its row in your library, if it is there. */
export const rowOf = (found: Found) => found.own?.id ?? found.hit?.libraryId ?? undefined

/** Your songs ahead of the catalogs': the obvious ones only, the rest wait behind. */
export const YOURS_FIRST = 3
/** Letters enough to tell a name from its beginning. */
const TELLING = 3
/** Words enough to be a line of a song rather than a name. */
const LINE = 4

// Said in brackets or after a dash: "Live Forever" is no live version.
const VERSION = /(?:[([]|\s[-–—]\s)[^)\]]*\b(live|remix|cover|karaoke|instrumental|sped up|slowed|nightcore|acoustic|demo|8d|reprise|en concert|acoustique|ao vivo|en vivo)\b/i

/** The version a title says it is; none for the original, nor for one the text asked for. */
export function otherVersion(title: string, words: string[]): string | undefined {
  const version = VERSION.exec(title)?.[1].toLowerCase()
  return version && !version.split(' ').every((word) => words.includes(word)) ? version : undefined
}

// Written without spaces: a word of these can start anywhere in a title.
const UNSPACED = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Thai}]/u
const tight = (name: string) => name.replace(/ /g, '')

/** A title and its artist in search form, as formOf writes them. */
const namesOf = ({ title, artist }: SearchHit) => ` ${searchForm(title)}  ${searchForm(artist)} `
const ownNames = (track: LibraryTrack) => formOf(track).title + formOf(track).artist

/** A name that starts with the word once read without spaces. Its first letter is looked at first: most names stop there. */
const beginsTight = (names: string, word: string) =>
  (names.startsWith(` ${word[0]}`) || names.includes(`  ${word[0]}`)) && names.split('  ').some((name) => tight(name).startsWith(word))

/** Every word typed starts a word of the title or of the artist ("acdc" starts AC/DC): not found through its album, nor inside a word. */
const covers = (names: string, words: string[]) =>
  words.every((word) => names.includes(` ${word}`) || (UNSPACED.test(word) && names.includes(word)) || beginsTight(names, word))

/** The text is this name: the title's every word and, if more was typed, some of the artist's, in any order. */
const isNamed = (title: string[], artist: () => string[], words: string[]) =>
  title.length > 0 && title.every((word) => words.includes(word)) && words.every((word) => title.includes(word) || artist().includes(word))

/** What tells that two results are one song: its id on any service, or its row in your library. */
function idsOf(found: Found): string[] {
  const row = rowOf(found)
  const ids = Object.entries(songOf(found).ids).flatMap(([service, id]) => (id ? [`${service} ${id}`] : []))
  return row ? [...ids, `row ${row}`] : ids
}
export const same = (a: Found, b: Found) => idsOf(a).some((id) => idsOf(b).includes(id))
/** Kept when the song joins your library: its row, and what has the focus in it, stay. */
export const keyOf = (found: Found) => idsOf(found)[0]

/** The words typed beside the criteria (`in:`, `year:`…). */
const typedWords = (q: string) => wordsOf(parseCriteria(q).words)
/** The words your library was searched for: as typed, or with their typos fixed. */
const wordsIn = (q: string, lib: LibraryMatches) => (lib.corrected ? wordsOf(lib.corrected) : typedWords(q))

/** Whether the catalogs have a song named by the words as typed: they hold no typo then, whatever your library lacks ("live" is no "Line"). */
export const knownAsTyped = (q: string, hits: SearchHit[]) => {
  const words = typedWords(q)
  return hits.some((hit) => covers(namesOf(hit), words))
}

/** Your songs named by the words, the first few; all of them with criteria, which only your library answers. They need no answer: shown at once, they stay first. */
export function obviousSongs(q: string, lib: LibraryMatches): Found[] {
  const words = wordsIn(q, lib)
  const most = parseCriteria(q).found ? Infinity : YOURS_FIRST
  const ahead: Found[] = []
  for (const own of lib.songs) {
    if (covers(ownNames(own), words) && !otherVersion(own.title, words)) ahead.push({ own })
    if (ahead.length === most) break
  }
  return ahead
}

/**
 * The songs of a search, each once: your obvious ones, then the catalogs', then the rest of yours (found through an album,
 * other versions). The catalogs': named by the words first, originals before the versions nobody asked for, then YouTube
 * Music's order (`preferred`: its video ids), then as they came.
 */
export function rankSongs(q: string, lib: LibraryMatches, hits: SearchHit[], preferred: string[] = []): Found[] {
  const words = wordsIn(q, lib)
  const ahead = obviousSongs(q, lib)
  // One look at each of your songs, whatever the number of hits.
  const hitOf = new Map(hits.flatMap((hit) => Object.values(hit.ids).map((id) => [id, hit] as const)))
  const rows = new Set(hits.map((hit) => hit.libraryId))
  const ownOf = new Map<SearchHit | number, LibraryTrack>()
  if (hits.length)
    for (const own of lib.songs) {
      if (rows.has(own.id)) ownOf.set(own.id, own)
      for (const id of Object.values(own.ids)) if (hitOf.has(id)) ownOf.set(hitOf.get(id)!, own)
    }
  const listed = new Set(ahead.map((found) => found.own))
  const catalogs = hits
    .map((hit) => {
      const at = preferred.indexOf(hit.ids.youtube ?? '')
      return { hit, misfit: (covers(namesOf(hit), words) ? 0 : 2) + (otherVersion(hit.title, words) ? 1 : 0), place: at < 0 ? preferred.length : at }
    })
    .sort((a, b) => a.misfit - b.misfit || a.place - b.place)
    .flatMap(({ hit }): Found[] => {
      const own = ownOf.get(hit.libraryId ?? hit) ?? ownOf.get(hit)
      if (!own) return [{ hit }]
      if (listed.has(own)) return []
      listed.add(own)
      return [{ own }]
    })
  return [...ahead, ...catalogs, ...lib.songs.filter((own) => !listed.has(own)).map((own) => ({ own }))]
}

export type Top = { artist: ArtistGroup } | { album: AlbumGroup } | { playlist: LibraryPlaylist } | { song: Found; line?: string } | { item: HomeItem }

/** The top result your library alone is sure of: named by the text or, from a few letters, starting with it. It needs no answer: shown at once, it never changes. */
export function certainTop(q: string, lib: LibraryMatches): Top | undefined {
  const words = wordsIn(q, lib)
  const phrase = words.join(' ')
  const typed = tight(phrase)
  const whole = (group: object, name: string) => tight(nameForm(group, name)) === typed
  if (!phrase) return
  const artist = lib.artists.find((group) => whole(group, group.artist))
  if (artist) return { artist }
  const song = lib.songs.find((track) => isNamed(formOf(track).titleWords, () => formOf(track).artistWords, words))
  if (song) return { song: { own: song } }
  const album = lib.albums.find((group) => isNamed(nameForm(group, group.album).split(' '), () => wordsOf(group.artist), words))
  if (album) return { album }
  const playlist = lib.playlists.find((list) => whole(list, list.name))
  if (playlist) return { playlist }
  if (typed.length < TELLING) return
  const begun = (group: object, name: string) => nameForm(group, name).startsWith(phrase)
  const artistBegun = lib.artists.find((group) => begun(group, group.artist))
  if (artistBegun) return { artist: artistBegun }
  const songBegun = lib.songs.find((track) => formOf(track).title.startsWith(` ${phrase}`) && !otherVersion(track.title, words))
  if (songBegun) return { song: { own: songBegun } }
  const albumBegun = lib.albums.find((group) => begun(group, group.album))
  return albumBegun && { album: albumBegun }
}

/** Your songs whose lyrics hold the text, with that line. */
export interface Sung {
  own: LibraryTrack
  line: string
}

/** The top result once every answer is in: your library's, a line of your lyrics, YouTube Music's own (`remoteTop`), the first song, the first video. */
export function topOfAll(q: string, lib: LibraryMatches, { sung, songs, videos, remoteTop }: { sung: Sung[]; songs: Found[]; videos: Found[]; remoteTop?: HomeItem | null }): Top | undefined {
  const certain = certainTop(q, lib)
  if (certain) return certain
  const words = typedWords(q)
  const nameHolds = songs.some((found) => covers(found.own ? ownNames(found.own) : namesOf(found.hit), words))
  if (sung.length && words.length >= LINE && !nameHolds) return { song: { own: sung[0].own }, line: sung[0].line }
  if (remoteTop && !remoteTop.track) return { item: remoteTop }
  const video = remoteTop?.track?.ids.youtube
  const all = [...songs, ...videos]
  const song = (video && all.find((found) => songOf(found).ids.youtube === video)) || all[0]
  return song && { song }
}

/** Whether the top result is one of these rows. */
export const isAmong = (top: Top | undefined, rows: Found[]) => !!top && 'song' in top && rows.some((row) => same(row, top.song))

/** A result shown as a card: everything but a song. */
export type Card = Exclude<Top, { song: Found }>

export function cardKey(card: Card): string {
  if ('artist' in card) return `artist ${card.artist.artist}`
  if ('album' in card) return `album ${card.album.album}\u0000${card.album.artist}`
  return 'playlist' in card ? `playlist ${card.playlist.id}` : itemKey(card.item)
}
export const sameCard = (top: Top, card: Card) => !('song' in top) && cardKey(top) === cardKey(card)

/** `songs` in the order they were first shown, new ones at the end: one added to the library since doesn't jump to the top. */
export function keepOrder(songs: Found[], shown: Found[]): Found[] {
  if (songs === shown) return songs
  const places = new Map(shown.flatMap((found, at) => idsOf(found).map((id) => [id, at] as const)))
  const placeOf = (found: Found) => Math.min(...idsOf(found).map((id) => places.get(id) ?? shown.length))
  return songs
    .map((found) => ({ found, place: placeOf(found) }))
    .sort((a, b) => a.place - b.place)
    .map(({ found }) => found)
}

/** The hits that are none of these songs. */
export function newIn(hits: SearchHit[], songs: Found[]): Found[] {
  if (!hits.length) return []
  const listed = new Set(songs.flatMap(idsOf))
  return hits.map((hit) => ({ hit })).filter((found) => !idsOf(found).some((id) => listed.has(id)))
}
