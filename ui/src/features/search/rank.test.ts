import { describe, expect, it } from 'vitest'
import type { HomeItem, LibraryPlaylist, LibraryTrack, SearchHit } from '../../shared/api'
import { groupAlbums, groupArtists } from '../library/filter'
import { certainTop, isAmong, keepOrder, keyOf, knownAsTyped, newIn, otherVersion, rankSongs, same, songOf, topOfAll, type Top } from './rank'
import { libraryMatches } from './results'

const own = (id: number, title: string, artist: string, album: string | null = null): LibraryTrack => ({ id, title, artist, album, durationMs: 1, isrc: null, ids: { youtube: `v${id}` }, added: id, addedAt: null })
const hit = (title: string, artist: string, more: Partial<SearchHit> = {}): SearchHit => ({ title, artist, album: null, durationMs: 1, isrc: null, ids: { youtube: `${title} ${artist}` }, libraryId: null, from: ['ytmusic'], ...more })
const LIBRARY = [
  own(1, 'Harbour Master', 'Halden Marsh', 'Low Tide Radio'),
  own(2, 'Harbour Master (Live)', 'Halden Marsh', 'Pier'),
  own(3, 'Empty Quay', 'Nils Arrow', 'Harbour Lights'),
  own(4, 'Hold the Flame', 'Ines Vale', 'Paper Lanterns'),
  own(5, 'Élan', 'Björk Ås', 'Élan'),
  own(6, 'Highway', 'AC/DC'),
  own(7, '千本桜', '初音ミク'),
]
const playlist = (id: number, name: string): LibraryPlaylist => ({ id, source: 'local', sourceId: String(id), name, trackCount: 3, custom: true, newestFirst: false, orderManual: false })
const PLAYLISTS = [playlist(1, 'Sunday Morning'), playlist(2, 'Harbour evenings')]
const mine = (q: string, tracks = LIBRARY) => libraryMatches(tracks, PLAYLISTS, q, { artists: groupArtists(tracks), albums: groupAlbums(tracks) })
/** The titles in order, yours marked. */
const order = (q: string, hits: SearchHit[], preferred?: string[]) => rankSongs(q, mine(q), hits, preferred).map((found) => `${songOf(found).title}${found.own ? ' *' : ''}`)
/** A top result in words. */
const said = (top?: Top) => {
  if (!top) return 'nothing'
  if ('artist' in top) return `artist ${top.artist.artist}`
  if ('album' in top) return `album ${top.album.album}`
  if ('playlist' in top) return `playlist ${top.playlist.name}`
  if ('item' in top) return `theirs ${top.item.title}`
  return `song ${songOf(top.song).title}`
}
const certain = (q: string) => said(certainTop(q, mine(q)))

describe('the songs of a search', () => {
  it('yours named by the words, then the catalogs’, then yours found through an album or in another version', () => {
    const hits = [hit('Harbour', 'Glass'), hit('Harbour Master', 'Halden Marsh', { libraryId: 1 }), hit('Safe Harbour', 'Juno')]
    expect(order('harbour', hits)).toEqual(['Harbour Master *', 'Harbour', 'Safe Harbour', 'Harbour Master (Live) *', 'Empty Quay *'])
  })
  it('lets three of yours ahead at most', () => {
    const tracks = [1, 2, 3, 4, 5].map((id) => own(id, `Harbour ${id}`, 'Glass'))
    expect(rankSongs('harbour', mine('harbour', tracks), [hit('Harbour', 'Juno')]).findIndex((found) => found.hit)).toBe(3)
  })
  it('shows a song of yours in two catalogs once, also when it joined the library since they answered', () => {
    const twice = [hit('Harbour Master', 'Halden Marsh', { libraryId: 1 }), hit('Harbour Master', 'Halden Marsh', { ids: { apple: 'a1' }, libraryId: 1, from: ['apple'] })]
    expect(order('harbour master', twice)).toEqual(['Harbour Master *', 'Harbour Master (Live) *'])
    expect(order('harbour master', [hit('Harbour Master', 'Halden Marsh', { ids: { youtube: 'v1' } })])).toEqual(['Harbour Master *', 'Harbour Master (Live) *'])
  })
  it('puts a version nobody asked for after the original, and first once asked for', () => {
    const hits = [hit('Harbour Wall (Karaoke Version)', 'Sing'), hit('Harbour Wall - Sped Up', 'x'), hit('Harbour Wall', 'Nils Arrow')]
    expect(order('harbour wall', hits)).toEqual(['Harbour Wall', 'Harbour Wall (Karaoke Version)', 'Harbour Wall - Sped Up'])
    expect(order('harbour wall karaoke', hits)[0]).toBe('Harbour Wall (Karaoke Version)')
  })
  it('knows a version by its brackets or its dash, not by a word of the title', () => {
    expect([otherVersion('Live Forever', []), otherVersion('Tide (Live at the Pier)', []), otherVersion('Tide - Remix', []), otherVersion('Tide (Live)', ['live'])]).toEqual([undefined, 'live', 'remix', undefined])
  })
  it('keeps YouTube Music’s order between songs that fit alike, the words first', () => {
    expect(order('zebra', [hit('Stripes', 'c'), hit('Zebra one', 'a'), hit('Zebra two', 'b')], ['Stripes c', 'Zebra two b'])).toEqual(['Zebra two', 'Zebra one', 'Stripes'])
  })
  it('with criteria, puts all of yours that the other words name first: only your library answers them', () => {
    const tracks = [1, 2, 3, 4, 5].map((id) => own(id, `Harbour ${id}`, 'Glass'))
    const q = 'artist:glass harbour'
    expect(rankSongs(q, mine(q, tracks), [hit('Harbour', 'Juno')]).findIndex((found) => found.hit)).toBe(5)
    expect(certain('artist:halden harbour')).toBe('song Harbour Master')
  })
  it('knows a word the catalogs have from a typo', () => {
    const hits = [hit('Harbour Lights', 'Nils Arrow'), hit('Live Forever', 'The Quayside')]
    expect([knownAsTyped('live', hits), knownAsTyped('harbor lihgts', hits), knownAsTyped('live', [])]).toEqual([true, false, false])
  })
  it('knows a song added from the results as the same one: its row stays', () => {
    const found = { hit: hit('Tide', 'Ines', { ids: { youtube: 'v9' } }) }
    const added = { own: own(9, 'Tide', 'Ines') }
    expect([same(found, added), keyOf(found) === keyOf(added), same(added, { own: LIBRARY[0] })]).toEqual([true, true, false])
  })
})

it('holds the order decided: a song added since stays in its place, what is new goes last', () => {
  const [tide, dusk, rain] = ['Tide', 'Dusk', 'Rain'].map((title) => ({ hit: hit(title, 'Ines') }))
  const added = { own: { ...own(9, 'Dusk', 'Ines'), ids: dusk.hit.ids } }
  expect(keepOrder([added, rain, tide], [tide, dusk])).toEqual([tide, added, rain])
  expect(newIn([dusk.hit, rain.hit], [tide, added])).toEqual([rain])
})

describe('the top result your library is sure of', () => {
  it.each([
    ['halden marsh', 'artist Halden Marsh'],
    ['HÁLDEN  marsh', 'artist Halden Marsh'],
    ['acdc', 'artist AC/DC'],
    ['marsh harbour master halden', 'song Harbour Master'],
    ['paper lanterns', 'album Paper Lanterns'],
    ['elan bjork as', 'song Élan'],
    ['sunday morning', 'playlist Sunday Morning'],
    ['hald', 'artist Halden Marsh'],
    ['harbour li', 'album Harbour Lights'],
    ['harbour master', 'song Harbour Master'],
    ['harbour master live', 'song Harbour Master (Live)'],
    ['初音ミク', 'artist 初音ミク'],
    ['h', 'nothing'],
    ['', 'nothing'],
    ['!!', 'nothing'],
    ['the last boat took the tide', 'nothing'],
  ])('%s: %s', (q, expected) => expect(certain(q)).toBe(expected))
  it('reads the words with their typos fixed', () => expect(certain('harbour lihgts')).toBe('album Harbour Lights'))
})

it('tells a top result already shown as a row from one that never was', () => {
  const [tide, dusk] = ['Tide', 'Dusk'].map((title) => ({ hit: hit(title, 'Ines') }))
  expect([isAmong({ song: tide }, [dusk, tide]), isAmong({ song: tide }, [dusk]), isAmong(undefined, [tide])]).toEqual([true, false, false])
})

describe('the top result once every answer is in', () => {
  const none = { sung: [], songs: [], videos: [] }
  const boat = { hit: hit('The Last Boat', 'Glass') }
  const sung = [{ own: LIBRARY[2], line: 'the last boat took the tide away' }]
  const theirs: HomeItem = { title: 'Boat', subtitle: 'Artist • 2M', art: null, track: null, list: null, channel: 'UC1', by: [] }
  const top = (q: string, answers: Partial<Parameters<typeof topOfAll>[2]>) => said(topOfAll(q, mine(q), { ...none, ...answers }))

  it('is the song that sings a whole line, unless a name has all its words', () => {
    expect(topOfAll('the last boat took the tide', mine('the last boat took the tide'), { ...none, sung, songs: [boat], remoteTop: theirs })).toEqual({ song: { own: LIBRARY[2] }, line: sung[0].line })
    expect(top('last boat', { sung, songs: [boat] })).toBe('song The Last Boat')
    expect(top('the last boat took the tide', { sung, songs: [{ hit: hit('The Last Boat Took the Tide', 'Glass') }] })).toBe('song The Last Boat Took the Tide')
  })
  it('is YouTube Music’s own for a letter, and before the first song', () => {
    expect(top('h', { songs: [boat], remoteTop: theirs })).toBe('theirs Boat')
    expect(top('last boat', { songs: [{ hit: hit('Boat Song', 'x') }, boat], remoteTop: { ...theirs, channel: null, track: boat.hit } })).toBe('song The Last Boat')
  })
  it('is never changed by them when your library is sure', () => expect(top('halden marsh', { songs: [boat], remoteTop: theirs })).toBe('artist Halden Marsh'))
  it('is the first video when nothing else came, nothing when nothing did', () => {
    expect(top('zebra', { videos: [boat] })).toBe('song The Last Boat')
    expect(top('zebra', {})).toBe('nothing')
  })
})

it('stays quick on 50,000 songs', () => {
  const songs = Array.from({ length: 50_000 }, (_, i) => own(i + 1, `Harbour ${i}`, `Halden ${i % 900}`))
  const lib = { songs, artists: [], albums: [], playlists: [] }
  const hits = Array.from({ length: 60 }, (_, i) => hit(`Harbour ${i}`, 'Glass'))
  // The forms are made once, while the app is idle (readyForms.ts).
  certainTop('h', lib)
  const start = performance.now()
  for (const q of ['h', 'zz harbour', 'harbour 49999']) {
    certainTop(q, lib)
    rankSongs(q, lib, hits)
  }
  expect((performance.now() - start) / 3).toBeLessThan(200)
})
