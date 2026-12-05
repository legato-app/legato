import { afterEach, expect, it, vi } from 'vitest'
import { startLyricsBackfill } from './lyricsBackfill'

vi.mock('../../shared/diag', () => ({ reportError: () => {} }))

afterEach(() => vi.unstubAllGlobals())

it('reads the lyrics once, and again only after a run that did not finish', async () => {
  const kept = new Map<string, string>()
  vi.stubGlobal('localStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => kept.set(key, value) })
  const read = vi.fn().mockRejectedValueOnce(new Error('cut short')).mockResolvedValue(undefined)
  for (let launch = 0; launch < 3; launch += 1) {
    await startLyricsBackfill(read)
    await new Promise((resolve) => setTimeout(resolve))
  }
  expect(read).toHaveBeenCalledTimes(2)
})
