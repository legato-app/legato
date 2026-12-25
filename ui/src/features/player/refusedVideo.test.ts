import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { api, type LibraryTrack } from '../../shared/api'
import { NO_FADE } from './fade'
import { bindFrame, usePlayer } from './store'
import { useWatch } from './watch'

// Refused at an earlier launch (Node has no localStorage).
const REFUSED = 'refused0001'
vi.hoisted(() => vi.stubGlobal('localStorage', { getItem: (key: string) => (key === 'embedBlocked' ? '["refused0001"]' : null), setItem: () => {}, removeItem: () => {} }))

const song = (id: number, youtube = `video${id}`): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: 'Artist', album: null, durationMs: null, isrc: null, ids: { youtube } })
const refused = song(2, REFUSED)
const settle = () => new Promise((resolve) => setTimeout(resolve))
const player = usePlayer.getState
const says = (update: Parameters<ReturnType<typeof player>['onYoutube']>[0]) => player().onYoutube(update)

// Now Playing closed, and the slot that parks an unseen video (MiniPlayer) not there yet: it comes with the first YouTube song of
// a session, or after a file. No embed is drawn for the song either (PlayerBar binds it as it draws).
describe('a video refused before, with no place on screen yet', () => {
  const open = vi.fn<typeof api.ytwatchOpen>()
  const search = vi.fn<typeof api.alternativeVideos>()
  const toEmbed = vi.fn<(message: string) => void>()
  const askedOfEmbed = () => toEmbed.mock.calls.map(([message]) => JSON.parse(message).func as string)
  beforeEach(() => {
    vi.stubGlobal('devicePixelRatio', 1)
    vi.spyOn(api, 'ytwatchOpen').mockImplementation(open.mockReset().mockResolvedValue(undefined))
    vi.spyOn(api, 'alternativeVideos').mockImplementation(search.mockReset().mockResolvedValue(['upload00001']))
    vi.spyOn(api, 'ytwatchClose').mockResolvedValue(undefined)
    vi.spyOn(api, 'ytwatchCmd').mockResolvedValue(undefined)
    useStore.setState({ notify: vi.fn(() => 0) })
    usePlayer.setState({ now: undefined, tail: null, playing: false, repeat: 'off', shuffle: false, fade: NO_FADE })
    toEmbed.mockReset()
    bindFrame({ contentWindow: { postMessage: toEmbed }, getBoundingClientRect: () => ({ left: 0, top: 0, width: 356, height: 200 }) } as unknown as HTMLIFrameElement)
  })
  afterEach(() => {
    bindFrame(null)
    useWatch.setState({ video: null })
    vi.restoreAllMocks()
  })

  const onItsWatchPage = async () => {
    await settle()
    expect(search).not.toHaveBeenCalled()
    // Unseen until PlayerBar places it over the embed it draws.
    expect(open.mock.calls).toEqual([[REFUSED, 0, null]])
    expect(useWatch.getState().video).toBe(REFUSED)
    expect(player().now?.youtubeId).toBe(REFUSED)
  }

  it('plays from its watch page by Next, into the embed it was cued in', async () => {
    player().playTracks([song(1), refused], 0)
    says({ state: 1, time: 0.3 })
    says({ time: 6 })
    expect(player().tail).toMatchObject({ videoId: REFUSED, cue: true })
    player().step(1)
    await onItsWatchPage()
    // The song left is the other embed's now, stopped there (PlayerBar).
    expect(player()).toMatchObject({ playing: true, tail: { videoId: 'video1', done: true } })
  })

  it('plays from its watch page by an overlap, the old song left to its fade out', async () => {
    usePlayer.setState({ fade: { out: 8, in: 8, outCurve: 'linear', inCurve: 'linear', skip: false, pause: 0 } })
    player().playTracks([song(1), refused], 0)
    says({ state: 1, time: 1, duration: 200 })
    says({ time: 193 })
    await onItsWatchPage()
    expect(player().tail).toMatchObject({ videoId: 'video1', done: false })
    expect(askedOfEmbed()).not.toContain('pauseVideo')
  })

  it('plays from its watch page as the first video of a session, or after a file', async () => {
    bindFrame(null)
    player().playTracks([refused], 0)
    await onItsWatchPage()
    // The last of the queue: over, nothing starts after it.
    says({ state: 1, time: 1, duration: 200 })
    says({ state: 0 })
    await settle()
    expect(player().playing).toBe(false)
    expect(open).toHaveBeenCalledTimes(1)
  })

  it('restored paused, waits on its watch page without a sound', async () => {
    bindFrame(null)
    player().resume({ list: [refused], index: 0, order: [0], shuffle: false, repeat: 'off', positionMs: 0, paused: true })
    await onItsWatchPage()
    expect(player().playing).toBe(false)
    // YouTube starts it all the same: paused again.
    vi.mocked(api.ytwatchCmd).mockClear()
    says({ state: 1, time: 0.2 })
    await settle()
    expect(player().playing).toBe(false)
    expect(api.ytwatchCmd).toHaveBeenCalledWith({ type: 'pause' })
  })

  it('paused by hand while its page loads, however long: it does not start by itself', async () => {
    vi.useFakeTimers()
    player().playTracks([refused], 0)
    player().toggle()
    // A slow page: longer than YouTube's ignored pauses are watched for.
    await vi.advanceTimersByTimeAsync(9_000)
    vi.mocked(api.ytwatchCmd).mockClear()
    for (const time of [0, 0.2, 1.2]) says({ state: 1, time })
    await vi.advanceTimersByTimeAsync(0)
    expect(player().playing).toBe(false)
    expect(api.ytwatchCmd).toHaveBeenLastCalledWith({ type: 'pause' })
    // Played then: heard.
    says({ state: 2, time: 1.3 })
    player().toggle()
    says({ state: 1, time: 1.4 })
    expect(player().playing).toBe(true)
    vi.useRealTimers()
  })

  describe('with no network as its page opens', () => {
    beforeEach(() => {
      bindFrame(null)
      vi.useFakeTimers()
      // The webview's online event, here.
      vi.stubGlobal('window', new EventTarget())
      vi.stubGlobal('navigator', { onLine: false })
    })
    afterEach(() => {
      vi.useRealTimers()
      vi.stubGlobal('window', undefined)
      vi.stubGlobal('navigator', { onLine: true })
    })
    const online = () => {
      vi.stubGlobal('navigator', { onLine: true })
      window.dispatchEvent(new Event('online'))
    }

    it('its page opens again once the network is back', async () => {
      player().playTracks([refused], 0)
      await vi.advanceTimersByTimeAsync(15_000)
      expect(player().playing).toBe(false)
      const { frameKey } = player()
      online()
      await vi.advanceTimersByTimeAsync(0)
      expect(open).toHaveBeenCalledTimes(2)
      // The same embed: a new one would close the page as the old one goes.
      expect(player()).toMatchObject({ playing: true, frameKey })
      expect(useWatch.getState().video).toBe(REFUSED)
      expect(search).not.toHaveBeenCalled()
    })

    it('back before anyone noticed: its page opens again, no other upload', async () => {
      player().playTracks([refused], 0)
      online()
      await vi.advanceTimersByTimeAsync(15_000)
      expect(open).toHaveBeenCalledTimes(2)
      expect(search).not.toHaveBeenCalled()
    })

    it('restored paused: nothing starts by itself, Play opens its page again', async () => {
      player().resume({ list: [refused], index: 0, order: [0], shuffle: false, repeat: 'off', positionMs: 42_000, paused: true })
      online()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(open).toHaveBeenCalledTimes(1)
      expect(player().playing).toBe(false)
      player().toggle()
      await vi.advanceTimersByTimeAsync(0)
      expect(open.mock.calls[1]).toEqual([REFUSED, 42, null])
      expect(player().playing).toBe(true)
    })
  })
})
