import { describe, expect, it, vi } from 'vitest'
import type { LibraryTrack, SharedSong } from '../../shared/api'
import { playSharedSong, type PlayDeps } from './playShared'

const mine = { id: 7, title: 'Mine', artist: 'A', ids: {} } as unknown as LibraryTrack
const deps = (song: () => Promise<SharedSong>): PlayDeps & { played: LibraryTrack[][]; failed: unknown[]; told: string[] } => {
  const played: LibraryTrack[][] = []
  const failed: unknown[] = []
  const told: string[] = []
  return { song, library: () => [mine], play: (l) => played.push(l), fail: (e) => failed.push(e), tell: (t) => told.push(t), played, failed, told }
}

describe('playSharedSong', () => {
  it('plays the library row of a song it already has', async () => {
    const d = deps(async () => ({ track: { title: 'Mine', artist: 'A', ids: {} } as never, libraryId: 7, by: null }))
    expect(await playSharedSong('code', d)).toBe(true)
    expect(d.played).toEqual([[mine]])
    expect(d.told).toEqual([])
  })

  it('plays a song that is not in the library with the sources it came with', async () => {
    const d = deps(async () => ({ track: { title: 'New', artist: 'B', album: null, durationMs: null, isrc: null, ids: { youtube: 'abcdefghijk' }, art: null, musicness: null, explicit: false } as never, libraryId: null, by: null }))
    expect(await playSharedSong('code', d)).toBe(true)
    expect(d.played).toHaveLength(1)
    expect(d.played[0]).toHaveLength(1)
    expect([d.played[0][0].title, d.played[0][0].ids.youtube]).toEqual(['New', 'abcdefghijk'])
  })

  it('names the sender a link carries, as not verified, once the song plays', async () => {
    const d = deps(async () => ({ track: { title: 'Mine', artist: 'A', ids: {} } as never, libraryId: 7, by: { id: '80351110224678912', name: 'Nelly', avatar: null } }))
    expect(await playSharedSong('code', d)).toBe(true)
    expect(d.played).toEqual([[mine]])
    expect(d.told).toEqual(['Shared by Nelly (not verified)'])
  })

  it('hands a protected share’s password on', async () => {
    const song = vi.fn(() => Promise.reject(new Error('none')))
    await playSharedSong('code', deps(song), 'river')
    expect(song).toHaveBeenCalledWith('code', 'river')
  })

  it('says why a song could not be found and plays nothing', async () => {
    const d = deps(() => Promise.reject(new Error('“Gone” wasn’t found on YouTube or Apple Music')))
    expect(await playSharedSong('code', d)).toBe(false)
    expect(d.played).toEqual([])
    expect(String(d.failed[0])).toContain('Gone')
    vi.restoreAllMocks()
  })
})
