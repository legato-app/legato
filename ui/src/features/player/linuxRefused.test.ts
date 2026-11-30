import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { api, type LibraryTrack } from '../../shared/api'
import { bindFrame, usePlayer } from './store'
import { useWatch } from './watch'

// Linux: no watch page (shared/platform.ts).
vi.mock('../../shared/platform', async (original) => ({ ...(await original<typeof import('../../shared/platform')>()), linuxApp: true }))

const song = (id: number): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: 'Artist', album: null, durationMs: null, isrc: null, ids: { youtube: `video${id}` } })
// No Tauri here: a macrotask lets the search's await settle.
const settle = () => new Promise((resolve) => setTimeout(resolve))

describe('a refused video where there is no watch page', () => {
  const sent = vi.fn<(message: string) => void>()
  const pauses = () => sent.mock.calls.filter(([message]) => message.includes('pauseVideo')).length
  beforeEach(() => {
    sent.mockClear()
    bindFrame({ contentWindow: { postMessage: sent }, getBoundingClientRect: () => null } as unknown as HTMLIFrameElement)
  })
  afterEach(() => {
    bindFrame(null)
    vi.restoreAllMocks()
  })

  it('goes straight to another upload', async () => {
    const watchPage = vi.spyOn(api, 'ytwatchOpen')
    vi.spyOn(api, 'alternativeVideos').mockResolvedValue(['upload00001'])
    const log = vi.spyOn(api, 'diagLog').mockResolvedValue(undefined)
    useStore.setState({ notify: vi.fn(() => 0) })
    usePlayer.getState().playTracks([song(1)], 0)
    usePlayer.getState().onYoutube({ error: 150 })
    await settle()
    // The embed that failed is sent no pause.
    expect(pauses()).toBe(0)
    // The log names the path and the player's code.
    expect(log.mock.calls.map(([, , message]) => message)).toContain('youtube: the embed refused the video (player error 150)')
    expect(watchPage).not.toHaveBeenCalled()
    expect(useWatch.getState().video).toBeNull()
    expect(usePlayer.getState()).toMatchObject({ playing: true, now: { youtubeId: 'upload00001' } })
  })

  it('searches once, however often the video is refused meanwhile', async () => {
    let answer!: (videos: string[]) => void
    const search = vi.spyOn(api, 'alternativeVideos').mockReturnValue(new Promise((resolve) => (answer = resolve)))
    useStore.setState({ notify: vi.fn(() => 0) })
    usePlayer.getState().playTracks([song(2)], 0)
    usePlayer.getState().onYoutube({ error: 150 })
    usePlayer.getState().onYoutube({ error: 150 })
    expect(search).toHaveBeenCalledTimes(1)
    answer(['upload00002'])
    await settle()
    expect(usePlayer.getState().now?.youtubeId).toBe('upload00002')
  })

  it('sends no pause to a video that never started, before loading another upload into the same embed', async () => {
    vi.useFakeTimers()
    vi.spyOn(api, 'alternativeVideos').mockResolvedValue(['upload00004'])
    useStore.setState({ notify: vi.fn(() => 0) })
    usePlayer.getState().playTracks([song(4)], 0)
    // Loaded again after 6 s, still unstarted 6 s later: refused.
    await vi.advanceTimersByTimeAsync(6_000)
    usePlayer.getState().onYoutube({ state: -1 })
    await vi.advanceTimersByTimeAsync(6_000)
    expect(usePlayer.getState().now?.youtubeId).toBe('upload00004')
    expect(pauses()).toBe(0)
    vi.useRealTimers()
  })

  it('asks for another upload at once for a video refused before', async () => {
    const search = vi.spyOn(api, 'alternativeVideos').mockResolvedValue(['upload00003'])
    const log = vi.spyOn(api, 'diagLog').mockResolvedValue(undefined)
    useStore.setState({ notify: vi.fn(() => 0) })
    // Refused by the first test.
    usePlayer.getState().playTracks([{ ...song(3), ids: { youtube: 'video1' } }], 0)
    expect(search).toHaveBeenCalledTimes(1)
    // The embed is the only player here: never paused.
    expect(pauses()).toBe(0)
    expect(log.mock.calls.map(([, , message]) => message)).toContain('youtube: the embed refused the video (already blocked)')
    await settle()
    expect(usePlayer.getState().now?.youtubeId).toBe('upload00003')
  })
})
