import { expect, it, vi } from 'vitest'
import { usePlayer } from './store'

vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (p: string) => p, invoke: vi.fn(async () => undefined) }))

it.each([1, 0.8, 0.3])('muted by the shortcut, then back: the volume there was (%f), one kept from the last launch too', (volume) => {
  // As at launch (session.ts): not through the slider.
  usePlayer.setState({ volume })
  usePlayer.getState().toggleMute()
  expect(usePlayer.getState().volume).toBe(0)
  usePlayer.getState().toggleMute()
  expect(usePlayer.getState().volume).toBe(volume)
})
