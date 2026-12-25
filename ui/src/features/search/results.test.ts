import { readFileSync } from 'node:fs'
import { describe, expect, it } from 'vitest'
import type { HomeItem, LibraryPlaylist, LibraryTrack, SearchHit } from '../../shared/api'
import { groupAlbums, groupArtists, type PlayStats } from '../library/filter'
import { MAX_RECENT, remember } from './recent'
import { allFailed, beyondLibrary, errorOf, hitOf, isSong, isVideo, libraryMatches, lineOf, once } from './results'

const t = (id: number, title: string, artist: string, album: string | null): LibraryTrack => ({ id, added: id, addedAt: null, title, artist, album, durationMs: null, isrc: null, ids: { youtube: `y${id}` } })
const tracks = [t(1, 'Get Lucky', 'Daft Punk', 'Random Access Memories'), t(2, 'Instant Crush', 'Daft Punk', 'Random Access Memories'), t(3, 'Punk Rock Song', 'Bad Religion', 'The Gray Race'), t(4, 'Nightcall', 'Kavinsky', 'OutRun')]
const pl = (id: number, name: string, trackCount: number): LibraryPlaylist => ({ id, source: 'local', sourceId: String(id), name, trackCount, custom: true, newestFirst: false, orderManual: false })
const playlists = [pl(1, 'Best of punk', 30), pl(2, 'Punk mix', 3), pl(3, 'Chill', 10)]
const groups = { artists: groupArtists(tracks), albums: groupAlbums(tracks) }
const hit = (from: SearchHit['from']): SearchHit => ({ title: 'x', artist: 'y', album: null, durationMs: null, isrc: null, ids: {}, libraryId: null, musicness: 'music', from })

describe('libraryMatches', () => {
  it('needs every word, accents and case ignored', () => {
    const m = libraryMatches(tracks, playlists, 'DÁFT lucky', groups)
    expect(m.songs.map((x) => x.id)).toEqual([1])
    expect(m.artists).toEqual([])
  })
  it('puts names starting with the text first, then the biggest', () => {
    const m = libraryMatches(tracks, playlists, 'punk', groups)
    expect(m.artists.map((a) => a.artist)).toEqual(['Daft Punk'])
    expect(m.playlists.map((p) => p.name)).toEqual(['Punk mix', 'Best of punk'])
    // Albums match on their artist too.
    expect(m.albums.map((a) => a.album)).toEqual(['Random Access Memories'])
  })
  it('gives nothing for blank text', () => {
    expect(libraryMatches(tracks, playlists, '  ', groups)).toEqual({ songs: [], artists: [], albums: [], playlists: [] })
  })
  it('ranks songs: the title first, then the artist, then the album', () => {
    expect(libraryMatches(tracks, playlists, 'punk', groups).songs.map((x) => x.id)).toEqual([3, 1, 2])
    expect(libraryMatches(tracks, playlists, 'random', groups).songs.map((x) => x.id)).toEqual([1, 2])
  })
})

describe('library songs ranked', () => {
  const lib = [
    t(1, 'Hello Goodbye', 'The Beatles', 'Magical Mystery Tour'),
    t(2, 'Say Hello', 'Someone', null),
    t(3, 'Hello', 'Lionel Richie', "Can't Slow Down"),
    t(4, 'Hello', 'Adele', '25'),
    t(5, 'Don’t Stop Me Now', 'Queen', 'Jazz'),
    t(6, 'Highway to Hell', 'AC/DC', 'Highway to Hell'),
    t(7, 'The Boxer', 'Simon & Garfunkel', null),
  ]
  const g = { artists: groupArtists(lib), albums: groupAlbums(lib) }
  const ids = (q: string, stats: PlayStats = {}) => libraryMatches(lib, [], q, g, stats).songs.map((x) => x.id)
  it('puts the song named by the text first, then names starting with it, then names holding it', () => {
    expect(ids('hello')).toEqual([3, 4, 1, 2])
    // Most played first among equals.
    expect(ids('hello', { 4: [12, 0] })).toEqual([4, 3, 1, 2])
    expect(ids('adele hello')).toEqual([4])
  })
  it('ignores marks: dont, acdc, and', () => {
    expect(ids('dont stop')).toEqual([5])
    expect(ids('acdc')).toEqual([6])
    expect(ids('simon and garfunkel')).toEqual([7])
  })
  it('fixes a typo only when nothing matched as typed', () => {
    const m = libraryMatches(lib, [], 'lionell', g)
    expect([m.songs.map((x) => x.id), m.corrected]).toEqual([[3], 'lionel'])
    expect(libraryMatches(lib, [], 'hello', g).corrected).toBeUndefined()
    expect(libraryMatches(lib, [], 'zzzzzz', g)).toEqual({ songs: [], artists: [], albums: [], playlists: [] })
  })
})

describe('catalog hits', () => {
  it('tells songs from videos by who found them', () => {
    expect([isSong(hit(['youtube'])), isVideo(hit(['youtube']))]).toEqual([false, true])
    expect([isSong(hit(['youtube', 'ytmusic'])), isVideo(hit(['youtube', 'ytmusic']))]).toEqual([true, true])
    expect(isSong(hit(['apple']))).toBe(true)
  })
  it('finds the song named apart by its recording or its Apple Music id, never by a missing one', () => {
    const [byRecording, byId, other] = [{ ...hit([]), isrc: 'X1' }, { ...hit([]), ids: { apple: '7' } }, { ...hit([]), title: 'other' }]
    expect(hitOf({ ...hit([]), isrc: 'X1' }, [other, byId, byRecording])).toBe(byRecording)
    expect(hitOf({ ...hit([]), ids: { apple: '7' } }, [other, byRecording, byId])).toBe(byId)
    expect(hitOf(hit([]), [other])).toBeUndefined()
  })
  it('finds the song named apart by its names where a catalog gives no code: it would show twice', () => {
    const named = { ...hit(['ytmusic']), title: 'Don’t Go', artist: 'Ines Vale, Juno' }
    const found = { ...hit([]), title: "Don't go", artist: 'Ines Vale', isrc: 'X1' }
    expect(hitOf(found, [hit(['ytmusic']), named])).toBe(named)
    expect(hitOf(found, [{ ...named, title: 'Don’t Go (Live)' }, { ...named, artist: 'Glass' }])).toBeUndefined()
  })
  it('finds each source error', () => {
    const errors = ['YouTube Music: 401 Unauthorized', 'YouTube: timed out']
    expect(errorOf(errors, 'youtube')).toBe('timed out')
    expect(errorOf(errors, 'ytmusic')).toBe('401 Unauthorized')
    expect(errorOf(errors, 'apple')).toBeUndefined()
  })
})

describe('YouTube Music beside the library', () => {
  const item = (title: string, more: Partial<HomeItem>): HomeItem => ({ title, subtitle: '', art: null, track: null, list: null, channel: null, by: [], ...more })
  const album = (title: string, id: string, more: Partial<HomeItem>) => item(title, { list: { type: 'browse', id: `MPRE${id}` }, ...more })
  const daft = [{ name: 'Daft Punk', channel: 'UCdaft' }]
  const mine = libraryMatches(tracks, [{ ...pl(9, 'Punk radio', 5), source: 'youtube', sourceId: 'PLmine~1' }], 'punk', groups)
  const left = (...items: HomeItem[]) => beyondLibrary(items, mine).map((it) => it.title)

  it('leaves out the artists shown from the library, whatever the case or accents', () => {
    expect(left(item('DAFT PUNK', { channel: 'UC1' }), item('Daft Punk Tribute', { channel: 'UC2' }))).toEqual(['Daft Punk Tribute'])
  })
  it('hides one artist a name: another one called the same is still found', () => {
    expect(beyondLibrary([item('Daft Punk', { channel: 'UC1' }), item('Daft Punk', { channel: 'UC2' })], mine).map((it) => it.channel)).toEqual(['UC2'])
  })
  it('leaves out an album of yours by its name and artist, linked or only written', () => {
    expect(left(album('Random Access Memories', '1', { by: daft }), album('random access memories', '2', { subtitle: 'Album • Daft Punk • 2013' }), album('Random Access Memories', '3', { by: [{ name: 'Somebody Else', channel: null }] }), album('Discovery', '4', { by: daft }))).toEqual(['Random Access Memories', 'Discovery'])
  })
  it('knows a playlist by its id: others give theirs the same name', () => {
    const list = (id: string) => item('Punk radio', { list: { type: 'browse', id } })
    expect(beyondLibrary([list('VLPLmine'), list('VLPLother')], mine)).toEqual([list('VLPLother')])
  })
  it('keeps everything when the library shows nothing', () => {
    const items = [item('Daft Punk', { channel: 'UC1' }), album('Random Access Memories', '1', { by: daft })]
    expect(beyondLibrary(items, libraryMatches(tracks, [], 'zzz', groups))).toEqual(items)
  })
  it('says who made a card and when, without their English words', () => {
    expect(lineOf(album('Low Tide', '1', { by: [{ name: 'Ines', channel: null }], subtitle: 'Album • Ines • 2021' }))).toBe('Ines · 2021')
    expect(lineOf(album('Low Tide', '1', { subtitle: 'Single • Ines & Kaito • 2020' }))).toBe('Ines & Kaito · 2020')
    expect(lineOf(item('Dusk', { list: { type: 'browse', id: 'VL1' }, subtitle: 'Playlist • Lamplight • 1.4M views' }))).toBe('Lamplight')
    expect(lineOf(item('Ines', { channel: 'UC1', subtitle: 'Artist • 1.2M monthly audience' }))).toBe('')
  })
  it('shows a result found twice once', () => {
    expect(once([album('A', '1', {}), item('B', { channel: 'UC1' }), album('A again', '1', {})]).map((it) => it.title)).toEqual(['A', 'B'])
  })
})

it('tells catalogs that all failed from catalogs that found nothing', () => {
  const down = ['YouTube: dns error', 'YouTube Music: dns error', 'Apple Music: dns error']
  expect([allFailed(down, null), allFailed(down.slice(1), null), allFailed([], null)]).toEqual([true, false, false])
  expect([allFailed(down.slice(2), 'apple'), allFailed(down.slice(2), 'youtube')]).toEqual([true, false])
})

describe('remember', () => {
  it('puts the search on top once and keeps the newest', () => {
    expect(remember(['daft punk', 'm83'], ' M83 ')).toEqual(['M83', 'daft punk'])
    expect(remember(['télé'], 'tele')).toEqual(['tele'])
    expect(remember(['a'], '   ')).toEqual(['a'])
    const many = Array.from({ length: MAX_RECENT }, (_, i) => `q${i}`)
    expect(remember(many, 'new')).toEqual(['new', ...many.slice(0, MAX_RECENT - 1)])
  })
})

describe('search bar', () => {
  // Enter in the field "clicks" the form's first submit button: one in the list took the first suggestion (or cleared
  // the recent searches) instead of searching everywhere.
  it('has no submit button but the form itself', () => {
    const code = readFileSync(new URL('./SearchBar.tsx', import.meta.url), 'utf8')
    expect(code.match(/<button(?![^>]*type="button")[^>]*>/g) ?? []).toEqual([])
  })
})
