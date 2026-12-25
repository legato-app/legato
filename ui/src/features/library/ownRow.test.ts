import { describe, expect, it } from 'vitest'
import type { LibraryTrack } from '../../shared/api'
import { ownRow } from './ownRow'

const song = (id: number, title: string, ids: LibraryTrack['ids']): LibraryTrack => ({ id, added: 0, addedAt: null, title, artist: 'Band', album: null, durationMs: 200_000, isrc: null, ids })

describe('the library row of a catalog song', () => {
  const library = [song(1, 'Tide', { youtube: 'a', apple: '7' }), song(2, 'Tide (Live)', { youtube: 'b' }), song(3, 'Tide', { youtube: 'a' })]

  it('is found by any service id, the first row when two share it', () => {
    expect(ownRow(song(-1, 'Tide', { youtube: 'a' }), library).id).toBe(1)
    expect(ownRow(song(-2, 'Other name', { apple: '7' }), library).id).toBe(1)
  })

  it('is never guessed from names: a version, a remix, another upload stay themselves', () => {
    for (const [title, youtube] of [['Tide', 'z'], ['Tide (Live)', 'y'], ['Tide (Remix)', 'x']]) expect(ownRow(song(-3, title, { youtube }), library).id).toBe(-3)
  })

  it('a library song is itself', () => expect(ownRow(library[2], library)).toBe(library[2]))
})
