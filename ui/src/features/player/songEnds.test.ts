import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import { api, type LibraryTrack } from '../../shared/api'
import { rememberEnd } from './ends'
import { NO_FADE } from './fade'
import { onQueueEnd, usePlayer } from './store'

const song = (id: number): LibraryTrack => ({ id, added: 0, addedAt: null, title: `Song ${id}`, artist: 'Artist', album: null, durationMs: null, isrc: null, ids: { youtube: `video${id}` } })
// No Tauri here: IPC calls fail, other uploads come back empty. A macrotask lets their awaits settle.
const settle = () => new Promise((r) => setTimeout(r))

// YouTube says a video ended twice: onStateChange and infoDelivery (youtube.ts).
describe('an end said twice', () => {
  const p = () => usePlayer.getState()
  const ended = () => (p().onYoutube({ state: 0 }), p().onYoutube({ state: 0, time: 200 }))
  const plays = (time = 1) => p().onYoutube({ state: 1, time, duration: 200 })
  beforeEach(() => {
    usePlayer.setState({ repeat: 'off', shuffle: false, fade: NO_FADE })
    useStore.setState({ tracks: [], notFound: [], notify: vi.fn(() => 0) })
  })
  afterEach(() => {
    vi.restoreAllMocks()
    onQueueEnd(async () => false)
    usePlayer.setState({ skipSilence: false, repeat: 'off' })
  })

  it('counts once while the next song is looked up', async () => {
    let answer: (found: boolean) => void = () => {}
    vi.spyOn(api, 'findNow').mockReturnValue(new Promise((resolve) => (answer = resolve)))
    p().playTracks([song(201), { ...song(202), ids: { apple: '202' } }, song(203)], 0)
    plays()
    ended()
    useStore.setState({ tracks: [song(202)] })
    answer(true)
    await settle()
    await settle()
    expect(p().now?.trackId).toBe(202)
  })

  it('counts once while a file that comes next is measured', async () => {
    vi.spyOn(api, 'player').mockResolvedValue(undefined as never)
    vi.spyOn(api, 'localPrepare').mockResolvedValue(undefined as never)
    usePlayer.setState({ skipSilence: true })
    p().playTracks([song(201), { ...song(202), ids: { local: 'C:/music/2.flac' } }, song(203)], 0)
    plays()
    ended()
    await settle()
    expect(p().now?.trackId).toBe(202)
  })

  it('Repeat one: each time it ends, it starts again', async () => {
    usePlayer.setState({ repeat: 'one' })
    p().playTracks([song(201), song(202)], 0)
    for (let n = 0; n < 3; n++) {
      const { playId } = p()
      plays()
      ended()
      await settle()
      expect(p()).toMatchObject({ playId: playId + 1, now: { trackId: 201 } })
    }
  })

  it('the last song played again by hand once over: its next end counts', async () => {
    const asked = vi.fn(async () => {})
    onQueueEnd(asked)
    p().playTracks([song(201)], 0)
    plays()
    ended()
    await settle()
    expect(asked).toHaveBeenCalledTimes(1)
    p().seek(0)
    plays()
    p().enqueue([song(202)], false)
    ended()
    expect(p().now?.trackId).toBe(202)
  })

  it('the same at a learned early end', async () => {
    rememberEnd('video36', 150)
    p().playTracks([song(36)], 0)
    plays()
    p().onYoutube({ time: 150.2 })
    await settle()
    p().seek(0)
    plays()
    p().enqueue([song(202)], false)
    p().onYoutube({ time: 150.2 })
    expect(p().now?.trackId).toBe(202)
  })
})
