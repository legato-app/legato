import { afterEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { api, type LibraryTrack } from '../../shared/api'
import { usePlayer } from './store'

// The phone's app (shared/platform.ts): no watch page there (ytwatch.rs).
vi.mock('../../shared/platform', async (real) => ({ ...(await real<typeof import('../../shared/platform')>()), phoneApp: true }))

const song = (id: number): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: 'Artist', album: null, durationMs: 100_000, isrc: null, ids: { youtube: `phonevid00${id}` } })
const settle = () => new Promise((r) => setTimeout(r))
// What the player keeps between launches (Node has no localStorage).
const kept = new Map<string, string>()
vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) })
const blocked = () => kept.get('embedBlocked') ?? ''

describe('a phone, where no watch page opens', () => {
  afterEach(() => vi.restoreAllMocks())

  it('tries another upload at once, and a passing player error blocks no video for good', async () => {
    const open = vi.spyOn(api, 'ytwatchOpen')
    const search = vi.spyOn(api, 'alternativeVideos').mockResolvedValue(['phoneupload'])
    useStore.setState({ notify: vi.fn(() => 0), tracks: [] })
    usePlayer.getState().playTracks([song(1)], 0)
    usePlayer.getState().onYoutube({ error: 5 })
    await settle()
    expect(open).not.toHaveBeenCalled()
    expect(search).toHaveBeenCalled()
    expect(blocked()).not.toContain('phonevid001')
    expect(usePlayer.getState().now?.youtubeId).toBe('phoneupload')
  })

  it('still remembers a video whose owner turned embedding off', async () => {
    vi.spyOn(api, 'alternativeVideos').mockResolvedValue([])
    useStore.setState({ notify: vi.fn(() => 0), tracks: [] })
    usePlayer.getState().playTracks([song(2)], 0)
    usePlayer.getState().onYoutube({ error: 150 })
    await settle()
    expect(blocked()).toContain('phonevid002')
  })
})
