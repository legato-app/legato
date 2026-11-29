import { describe, expect, it, vi } from 'vitest'
import type { LibraryTrack } from '../../shared/api'
import { coverTracks, shownMode } from './covers'

vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (p: string, s: string) => `http://${s}.localhost/${encodeURIComponent(p)}`, invoke: vi.fn() }))

const t = (id: number, title: string, art?: string): LibraryTrack => ({ id, added: id, addedAt: null, title, artist: 'A', album: null, durationMs: null, isrc: null, ids: {}, art })
const byId = new Map([t(1, 'b', 'https://x/1'), t(2, 'a', 'https://x/2'), t(3, 'c'), t(4, 'd', 'https://x/1'), t(5, 'e', 'https://x/5')].map((x) => [x.id, x]))

describe('coverTracks', () => {
  it('playlist order, songs without art or with the same art skipped', () => {
    expect(coverTracks([1, 3, 4, 2, 5], byId, 'playlist', 4).map((x) => x.id)).toEqual([1, 2, 5])
  })

  it('counts local files with no saved cover once per album, or each on its own', () => {
    const file = (id: number, album: string | null): LibraryTrack => ({ ...t(id, `file ${id}`), album, ids: { local: `C:/music/${id}.mp3` } })
    const files = new Map([file(1, 'First'), file(2, 'First'), file(3, 'Second'), file(4, null), file(5, null)].map((song) => [song.id, song]))
    expect(coverTracks([1, 2, 3, 4, 5], files, 'playlist', 6).map((song) => song.id)).toEqual([1, 3, 4, 5])
  })

  it('library sort when picked', () => {
    expect(coverTracks([1, 2, 5], byId, 'title', 1).map((x) => x.id)).toEqual([2])
    expect(coverTracks([1, 2, 5], byId, 'recent', 2).map((x) => x.id)).toEqual([5, 2])
  })

  it('unknown ids or no playlist: nothing', () => {
    expect(coverTracks([99], byId, 'playlist', 1)).toEqual([])
    expect(coverTracks(undefined, byId, 'playlist', 4)).toEqual([])
  })
})

it('shows the first song for a playlist with no cover picked, or the service logo saved before', () => {
  expect(shownMode(undefined)).toBe('first')
  expect(shownMode({ mode: 'source', order: 'title' })).toBe('first')
  for (const mode of ['first', 'grid', 'image'] as const) expect(shownMode({ mode, order: 'playlist' })).toBe(mode)
})
