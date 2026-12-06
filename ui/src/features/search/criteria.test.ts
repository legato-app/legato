import { describe, expect, it } from 'vitest'
import type { LibraryPlaylist, LibraryTrack } from '../../shared/api'
import { completeToken, criteriaTracks, joinChips, parseCriteria, playlistsNamed, playlistToken, splitChips } from './criteria'
import { libraryMatches } from './results'

const song = (id: number, title: string, artist: string, extra: Partial<LibraryTrack> = {}): LibraryTrack => ({ id, added: id, addedAt: null, title, artist, album: null, durationMs: 200_000, isrc: null, ids: { youtube: `y${id}` }, ...extra })
const list = (id: number, name: string, trackCount = 1): LibraryPlaylist => ({ id, source: 'youtube', sourceId: `p${id}`, name, trackCount, custom: false, newestFirst: false, orderManual: false })

const tracks = [song(1, 'Adagio', 'Tiësto', { year: 2015, genre: 'Trance' }), song(2, 'Red Lights', 'Tiësto', { year: 2014 }), song(3, 'Opus', 'Eric Prydz', { year: 2016, ids: { spotify: 's3' } }), song(4, 'Hold', 'Tiësto', { year: 2020 })]
const playlists = [list(1, 'Music', 3), list(2, 'Chill Mix', 2), list(3, 'Dance music', 1), list(4, 'Empty')]
const orders = { 1: [1, 2, 3], 2: [3, 4], 3: [4], 4: [] }
const groups = { artists: [], albums: [] }
const ids = (found: LibraryTrack[]) => found.map((t) => t.id).sort()

describe('typed criteria', () => {
  it('reads a key and its value, quoted when it has spaces, and keeps the words apart', () => {
    expect(parseCriteria('in:"chill mix" artist:tiësto red lights')).toMatchObject({ found: true, words: 'red lights', criteria: { playlists: ['chill mix'], rules: [{ field: 'artist', op: 'has', value: 'tiësto' }] } })
    // A quote still open, while typing.
    expect(parseCriteria('in:"chill mi').criteria.playlists).toEqual(['chill mi'])
    expect(parseCriteria('IN:Music').criteria.playlists).toEqual(['Music'])
  })

  it('leaves what is no criterion in the words', () => {
    for (const text of ['re:zero', 'https://example.com/watch?v=1', 'artist:', 'in: music', 'year:soon', 'source:tape', 'plain words', 'mid:artist:x']) expect(parseCriteria(text)).toMatchObject({ found: false, words: text })
    expect(parseCriteria('re:zero artist:tiësto').words).toBe('re:zero')
  })

  it('turns years and plays into at-least and at-most rules', () => {
    const rules = (text: string) => parseCriteria(text).criteria.rules.map((r) => `${r.field} ${r.op} ${r.value}`)
    expect(rules('year:2015')).toEqual(['year atLeast 2015', 'year atMost 2015'])
    expect(rules('year:>2015')).toEqual(['year atLeast 2016'])
    expect(rules('year:<2015')).toEqual(['year atMost 2014'])
    expect(rules('plays:>=3 source:Spotify')).toEqual(['plays atLeast 3', 'source is spotify'])
  })

  it('keeps the songs that pass every criterion', () => {
    const pick = (text: string) => ids(criteriaTracks(parseCriteria(text).criteria, tracks, playlists, orders, {}))
    expect(pick('artist:tiesto')).toEqual([1, 2, 4])
    expect(pick('artist:tiesto year:>2014')).toEqual([1, 4])
    expect(pick('year:2015')).toEqual([1])
    expect(pick('genre:trance')).toEqual([1])
    expect(pick('source:spotify')).toEqual([3])
    // Several playlists are named like it: their songs together; two `in:` both.
    expect(pick('in:music')).toEqual([1, 2, 3, 4])
    expect(pick('in:music in:chill')).toEqual([3, 4])
    expect(pick('in:music artist:tiesto')).toEqual([1, 2, 4])
    // No playlist named so, or an empty one: nothing.
    expect(pick('in:nothing')).toEqual([])
    expect(pick('in:empty')).toEqual([])
  })

  it('narrows the library results; a plain text behaves as before', () => {
    const search = (q: string) => libraryMatches(tracks, playlists, q, groups, { 4: [9, 0] }, orders)
    // No words left: every passing song, the most played first; the playlists named by `in:` beside them.
    expect(search('in:music').songs.map((t) => t.id)).toEqual([4, 1, 2, 3])
    expect(search('in:music').playlists.map((p) => p.id)).toEqual([1, 3])
    // The words left are searched among them.
    expect(search('in:music artist:tiesto red').songs.map((t) => t.id)).toEqual([2])
    expect(search('in:nothing').songs).toEqual([])
    expect(search('red lights').songs.map((t) => t.id)).toEqual([2])
    expect(search('re:zero').songs).toEqual([])
  })

  it('completes the `in:` being typed with a playlist name', () => {
    const text = 'artist:tiesto in:chi'
    const token = playlistToken(text)!
    expect(token).toEqual({ value: 'chi', start: 14 })
    expect(playlistsNamed(token.value, playlists).map((p) => p.name)).toEqual(['Chill Mix'])
    expect(completeToken(text, token, 'Chill Mix')).toBe('artist:tiesto in:"Chill Mix" ')
    expect(completeToken('in:', playlistToken('in:')!, 'Music')).toBe('in:Music ')
    // A quote in the name would end the value: it goes quoted, with a space instead, and still finds the playlist.
    const quoted = [list(7, 'Rock"n"Roll')]
    const done = completeToken('', { start: 0 }, quoted[0].name)
    expect(done).toBe('in:"Rock n Roll" ')
    expect(playlistsNamed(splitChips(done).chips[0].value, quoted)).toEqual(quoted)
    // The closing quote typed, or a space after: no longer being typed.
    for (const done of ['in:"chill mix"', 'in:music ', 'music', 'login:x']) expect(playlistToken(done)).toBeNull()
    expect(playlistToken('in:"chill mi')).toEqual({ value: 'chill mi', start: 0 })
    // Name first, then the biggest.
    expect(playlistsNamed('music', playlists).map((p) => p.name)).toEqual(['Music', 'Dance music'])
  })

  it('makes a bubble of a criterion once a space follows it, and gives the rest back to the field', () => {
    expect(splitChips('artist:tiesto red')).toEqual({ chips: [{ key: 'artist', value: 'tiesto', text: 'artist:tiesto' }], rest: 'red' })
    // Still being typed: no space yet, an open quote, no value, a value that is no criterion, a link.
    for (const typing of ['artist:tiesto', 'in:"chill mi', 'in:"chill mix"', 'artist: x', 'year:soon x', 'https://example.com/a x']) expect(splitChips(typing)).toEqual({ chips: [], rest: typing })
    // A playlist picked by name: its quotes and spaces stay in the bubble's text, its name is the value.
    const picked = completeToken('', { start: 0 }, 'Chill Mix')
    expect(splitChips(`${picked}year:>2015 trance `)).toMatchObject({ chips: [{ key: 'in', value: 'Chill Mix', text: 'in:"Chill Mix"' }, { key: 'year', value: '>2015' }], rest: 'trance ' })
    // Bubbles anywhere in the text leave the words as they were typed, one space between.
    expect(splitChips('red artist:x lights ')).toMatchObject({ rest: 'red lights ' })
  })

  it('writes bubbles and the rest back, and removes the last bubble', () => {
    const { chips, rest } = splitChips('in:music artist:tiesto red')
    expect(joinChips(chips, rest)).toBe('in:music artist:tiesto red')
    expect(joinChips(chips.slice(0, -1), rest)).toBe('in:music red')
    expect(splitChips(joinChips(chips.slice(0, -1), rest)).chips.map((chip) => chip.key)).toEqual(['in'])
    // None left: only what is typed.
    expect(joinChips([], 'red')).toBe('red')
    // A bubble with nothing typed after it stays a bubble.
    expect(splitChips(joinChips(chips, ''))).toEqual({ chips, rest: '' })
  })
})
