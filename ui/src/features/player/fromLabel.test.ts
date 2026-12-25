import { describe, expect, it } from 'vitest'
import { contextOf, FROM_KINDS, fromAria, type FromKind, playContext } from './fromLabel'

const playlists = [{ id: 4, name: 'Late piano' }, { id: 9, name: '' }]
const words = { songs: 'Songs' }

describe('the "From" label of Now Playing', () => {
  it('names the page a queue is started from, with its kind (and the playlist id for its cover)', () => {
    expect(contextOf({ name: 'playlist', id: 4 }, playlists, words)).toEqual({ from: 'Late piano', kind: 'playlist', id: 4 })
    expect(contextOf({ name: 'album', album: 'Low Tide Radio', artist: 'Halden Marsh' }, playlists, words)).toEqual({ from: 'Low Tide Radio', kind: 'album' })
    expect(contextOf({ name: 'ytmList', list: { type: 'browse', id: 'MPREb_1' }, title: 'Night Tide' }, playlists, words)).toEqual({ from: 'Night Tide', kind: 'album' })
    expect(contextOf({ name: 'ytmList', list: { type: 'browse', id: 'VLPL1' }, title: 'Road trip' }, playlists, words)).toEqual({ from: 'Road trip', kind: 'playlist' })
    expect(contextOf({ name: 'artist', artist: 'Halden Marsh' }, playlists, words)).toEqual({ from: 'Halden Marsh', kind: 'artist' })
    expect(contextOf({ name: 'songs' }, playlists, words)).toEqual({ from: 'Songs', kind: 'songs' })
  })

  it('has none for other pages, a deleted playlist or a nameless one', () => {
    expect(contextOf({ name: 'home' }, playlists, words)).toBeUndefined()
    expect(contextOf({ name: 'mixes' }, playlists, words)).toBeUndefined()
    expect(contextOf({ name: 'playlist', id: 77 }, playlists, words)).toBeUndefined()
    expect(contextOf({ name: 'playlist', id: 9 }, playlists, words)).toBeUndefined()
  })

  it('knows every kind a queue can come from, each with its own icon name', () => {
    const kinds: FromKind[] = ['playlist', 'album', 'artist', 'songs', 'radio', 'mix', 'walk', 'dj']
    expect([...FROM_KINDS].sort()).toEqual([...kinds].sort())
    expect(new Set(FROM_KINDS).size).toBe(kinds.length)
  })

  it('reads as "From <name>" to a screen reader', () => {
    expect(fromAria('From', 'Late piano')).toBe('From Late piano')
  })
})

describe('where a kept play came from', () => {
  const words = { songs: 'Songs', dj: 'Auto-DJ' }
  const playlists = [{ id: 7, name: 'Road trip, renamed' }]
  const said = (play: Parameters<typeof playContext>[0]) => playContext(play, playlists, words)?.from

  it('names a playlist as it is now, the rest as it was or by its kind', () => {
    expect(playContext({ fromKind: 'playlist', fromId: 7 }, playlists, words)).toEqual({ from: 'Road trip, renamed', kind: 'playlist', id: 7 })
    expect(said({ fromKind: 'album', fromName: 'Harbour' })).toBe('Harbour')
    expect(said({ fromKind: 'songs' })).toBe('Songs')
    expect(said({ fromKind: 'dj' })).toBe('Auto-DJ')
  })

  it('names a deleted playlist as it was, without an id to draw a cover from', () => {
    expect(playContext({ fromKind: 'playlist', fromName: 'Gym' }, playlists, words)).toEqual({ from: 'Gym', kind: 'playlist' })
  })

  it('says nothing for an older play, a gone playlist, a kind with no name or one of a newer app', () => {
    for (const play of [{}, { fromKind: 'playlist', fromId: 8 }, { fromKind: 'walk' }, { fromKind: 'hologram', fromName: 'x' }]) expect(said(play)).toBeUndefined()
  })
})
