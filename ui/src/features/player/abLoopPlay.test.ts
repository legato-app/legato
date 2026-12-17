import { afterEach, expect, it, vi } from 'vitest'
import { useStore } from '../../app/store'
import type { LibraryTrack } from '../../shared/api'
import { clearLoop, markLoop, startLoop } from './abLoop'
import { NO_FADE } from './fade'
import { seekListeners, usePlayer } from './store'

const song: LibraryTrack = { id: 61, added: 0, addedAt: null, title: 'Song', artist: 'Artist', album: null, durationMs: 200_000, isrc: null, ids: { youtube: 'loopvideo01' } }

afterEach(() => {
  clearLoop()
  vi.useRealTimers()
})

// Dec 2026, a phone: past B with YouTube's reports late or gone (a throttled embed), the song played on.
it('turns a YouTube song back at B though no report comes near it', () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance', 'Date'] })
  useStore.setState({ notify: vi.fn(() => 0) })
  usePlayer.setState({ repeat: 'off', fade: NO_FADE })
  const stop = startLoop()
  usePlayer.getState().playTracks([song], 0)
  const player = () => usePlayer.getState()
  player().onYoutube({ state: 1, time: 0.5, duration: 200 })
  player().onYoutube({ state: 1, time: 10 })
  markLoop(false)
  player().onYoutube({ state: 1, time: 12 })
  markLoop(true)
  // Back at A, then no report at all: the loop's own clock reaches B.
  player().seek(10_000)
  const seeks: number[] = []
  const heard = (ms: number) => void seeks.push(ms)
  seekListeners.add(heard)
  vi.advanceTimersByTime(1_900)
  expect(seeks).toEqual([])
  vi.advanceTimersByTime(300)
  expect(seeks).toEqual([10_000])
  seekListeners.delete(heard)
  stop()
})

it('stops looking when the loop is cleared or the song changes', () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'performance'] })
  const stop = startLoop()
  expect(vi.getTimerCount()).toBe(0)
  stop()
})
