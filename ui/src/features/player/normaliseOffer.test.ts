import { beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULTS, sanitize, type Settings } from '../../shared/theme/theme'
import { normalisation } from '../../shared/theme/normalisation'

let settings: Settings = DEFAULTS
const update = vi.fn((patch: Partial<Settings>) => void (settings = { ...settings, ...patch }))
vi.mock('../../app/settings', () => ({ useSettings: { getState: () => ({ settings, update }) } }))
const { useStore } = await import('../../app/store')
const { api } = await import('../../shared/api')
const { usePlayer } = await import('./store')
const { LISTENS, startNormaliseOffer } = await import('./normaliseOffer')

const notify = vi.fn<(text: string, options?: { sticky?: boolean; action?: { run: () => void } }) => number>(() => 0)
const nextSong = () => usePlayer.setState((s) => ({ playId: s.playId + 1, now: { via: 'youtube', title: 'A', artist: '' } as never }))
async function start(listens: number) {
  vi.spyOn(api, 'playStats').mockResolvedValue({ 1: [listens, 0, 0] })
  const stop = startNormaliseOffer()
  await Promise.resolve()
  await Promise.resolve()
  return stop
}

describe('Volume normalisation offered', () => {
  beforeEach(() => {
    settings = DEFAULTS
    notify.mockClear()
    useStore.setState({ notify })
  })

  it('once, after a while of listening, and turns it on when taken', async () => {
    const stop = await start(LISTENS - 1)
    nextSong()
    expect(notify).not.toHaveBeenCalled()
    nextSong()
    nextSong()
    expect(notify).toHaveBeenCalledTimes(1)
    expect(notify.mock.lastCall![1]!.sticky).toBe(true)
    stop()
    // The next launch, answered or not.
    const again = await start(LISTENS * 2)
    nextSong()
    expect(notify).toHaveBeenCalledTimes(1)
    again()
    notify.mock.lastCall![1]!.action!.run()
    expect(normalisation(settings)).toEqual({ on: true, level: -14, album: false })
  })

  it('never to who has it on, by either old setting', async () => {
    for (const old of [{ adaptiveSound: true }, { levelling: 'album' }]) {
      settings = sanitize({ ...DEFAULTS, ...old })
      const stop = await start(LISTENS * 2)
      nextSong()
      stop()
    }
    expect(notify).not.toHaveBeenCalled()
  })
})
