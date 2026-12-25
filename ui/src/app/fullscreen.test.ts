import { afterEach, beforeEach, expect, it, vi } from 'vitest'

const win = vi.hoisted(() => ({ full: false, put: undefined as (() => void) | undefined, resized: undefined as (() => void) | undefined }))
vi.mock('@tauri-apps/api/window', () => ({
  getCurrentWindow: () => ({
    isFullscreen: () => Promise.resolve(win.full),
    // Going in takes as long as the test says; going out is at once.
    setFullscreen: (on: boolean) => (on ? new Promise<void>((done) => (win.put = () => ((win.full = true), done()))) : Promise.resolve(void (win.full = false))),
    onResized: (changed: () => void) => Promise.resolve(((win.resized = changed), () => (win.resized = undefined))),
  }),
}))
const { holdFullscreen } = await import('./fullscreen')

const kept = new Map<string, string>()
beforeEach(() => {
  Object.assign(win, { full: false, put: undefined, resized: undefined })
  kept.clear()
  vi.stubGlobal('sessionStorage', { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value), removeItem: (key: string) => void kept.delete(key) })
})
afterEach(() => vi.unstubAllGlobals())

/** A screen opened, the window not yet full. */
async function opening() {
  const state = { open: true, left: 0 }
  const screen = holdFullscreen('test-fullscreen', () => state.open, () => state.left++)
  const entered = screen.enter()
  await vi.waitFor(() => expect(win.put).toBeDefined())
  return { state, screen, entered }
}

it('gives full screen back when the screen closed before the window was full', async () => {
  const { state, screen, entered } = await opening()
  state.open = false
  screen.leave()
  win.put!()
  await entered
  expect(win).toMatchObject({ full: false, resized: undefined })
  expect(kept.size).toBe(0)
})

it('says so when full screen is left another way, and a page loaded again while open gives it back', async () => {
  const { state, screen, entered } = await opening()
  win.put!()
  await entered
  expect(kept.size).toBe(1)
  screen.restore()
  expect(win.full).toBe(false)
  win.resized!()
  await vi.waitFor(() => expect(state.left).toBe(1))
})
