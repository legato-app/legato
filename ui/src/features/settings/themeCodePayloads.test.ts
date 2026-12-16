import { describe, expect, it } from 'vitest'
import type { LibraryTrack } from '../../shared/api'
import { themeLyrics, themePosition, themeQueue, themeState, themeWindow } from './themeCodePayloads'

const song = (id: number, title: string) => ({ id, title, artist: 'Artist', album: 'Album', durationMs: 180_000, ids: { local: '/music/a.flac' }, art: 'https://i.ytimg.com/vi/x/hqdefault.jpg' }) as unknown as LibraryTrack

describe('what a theme’s code hears', () => {
  it('a song by its title, artist and album only: no id, file, page or cover address', () => {
    const now = { title: 'Song', artist: 'Artist', via: 'local' as const, trackId: 7, path: '/music/a.flac', youtubeId: 'abc' }
    const state = themeState(now, song(7, 'Song'), true, 180_000, true)
    expect(state).toEqual({ track: { title: 'Song', artist: 'Artist', album: 'Album', art: true }, playing: true, durationMs: 180_000 })
    expect(JSON.stringify(state)).not.toMatch(/music|abc|ytimg|"7"|trackId/)
    expect(themeState(undefined, undefined, true, null, false)).toEqual({ track: null, playing: false, durationMs: null })
  })

  it('the queue around the current song, without ids', () => {
    const list = [song(1, 'One'), song(2, 'Two'), song(3, 'Three')]
    const queue = themeQueue(list, [2, 0, 1], 0)
    expect(queue).toEqual({ index: 1, tracks: [{ title: 'Three', artist: 'Artist', durationMs: 180_000 }, { title: 'One', artist: 'Artist', durationMs: 180_000 }, { title: 'Two', artist: 'Artist', durationMs: 180_000 }] })
  })

  it('the line being sung and the next one, none before the first or without lyrics', () => {
    const lyrics = { lines: [{ ms: 1000, text: 'first' }, { ms: 5000, text: 'second' }] }
    expect(themeLyrics(lyrics, 500)).toEqual({ line: null, next: 'first', index: -1 })
    expect(themeLyrics(lyrics, 1200)).toEqual({ line: 'first', next: 'second', index: 0 })
    expect(themeLyrics(lyrics, 9000)).toEqual({ line: 'second', next: null, index: 1 })
    expect(themeLyrics(null, 9000)).toEqual({ line: null, next: null, index: -1 })
  })

  it('the position and the window in whole numbers', () => {
    expect(themePosition(-3, null)).toEqual({ positionMs: 0, durationMs: null })
    expect(themePosition(1234.6, 2000)).toEqual({ positionMs: 1235, durationMs: 2000 })
    expect(themeWindow(1280.4, 719.6, true, false)).toEqual({ width: 1280, height: 720, focused: true, visible: false })
  })
})
