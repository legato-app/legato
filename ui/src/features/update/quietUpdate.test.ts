import { expect, it, vi } from 'vitest'
import type { UpdateStatus } from '../../shared/api'

// The PC: a ready update waits until music is no longer wanted, not only silent.
const music = vi.hoisted(() => ({ wanted: true }))
const install = vi.hoisted(() => vi.fn(() => Promise.resolve()))
vi.mock('../../shared/diag', () => ({ note: () => {} }))
vi.mock('../../app/settings', () => ({ useSettings: { getState: () => ({ settings: { autoUpdate: true } }) } }))
vi.mock('../../app/store', () => ({ useStore: { getState: () => ({ notify: () => 0 }) } }))
vi.mock('../player/sample', () => ({ sampling: () => false }))
vi.mock('../player/media', () => ({ musicWanted: () => music.wanted }))
vi.mock('../player/session', () => ({ saveSessionNow: () => Promise.resolve(), saveSessionAtNext: () => Promise.resolve(), thawSession: () => {} }))
vi.mock('../player/store', () => ({ usePlayer: { getState: () => ({ playing: false }), subscribe: () => () => {} }, onSongEnd: () => {} }))
vi.mock('../../shared/api', () => ({
  api: {
    desktopSupport: () => Promise.resolve({ selfUpdate: true }),
    updateStatus: () => Promise.resolve({ state: 'ready', version: '1.2.200' } as UpdateStatus),
    onUpdate: () => Promise.resolve(() => {}),
    updateInstall: install,
  },
}))

it('an update never installs in a silence music is to come back from, and does once it is over', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', new EventTarget())
  const { startUpdates } = await import('./updates')
  const stop = startUpdates()
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  expect(install).not.toHaveBeenCalled()
  music.wanted = false
  await vi.advanceTimersByTimeAsync(10_000)
  expect(install).not.toHaveBeenCalled()
  await vi.advanceTimersByTimeAsync(10_000)
  expect(install).toHaveBeenCalled()
  stop()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
