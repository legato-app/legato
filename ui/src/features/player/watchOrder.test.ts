import { beforeEach, expect, it, vi } from 'vitest'

const calls: string[] = []
const gate: { release: () => void } = { release: () => {} }
vi.mock('../../shared/api', () => ({
  api: {
    // The close is slow: an open sent after it must still wait.
    ytwatchClose: vi.fn(() => {
      calls.push('close:start')
      return new Promise<void>((done) => {
        gate.release = () => {
          calls.push('close:end')
          done()
        }
      })
    }),
    ytwatchOpen: vi.fn((video: string) => {
      calls.push(`open:${video}`)
      return video === 'bad' ? Promise.reject(new Error('refused')) : Promise.resolve()
    }),
    ytwatchPlace: vi.fn(() => {
      calls.push('place')
      return Promise.resolve()
    }),
    ytwatchCmd: vi.fn(),
  },
}))

const { closeWatch, openWatch, placeWatch, useWatch } = await import('./watch')

beforeEach(() => {
  calls.length = 0
  useWatch.setState({ video: null })
})

it('sends the watch webview its calls in the order asked, whatever one of them does', async () => {
  // A song change: the old page closes, the new one opens, in the same turn.
  useWatch.setState({ video: 'old' })
  closeWatch()
  const opening = openWatch('new', 0, null)
  await Promise.resolve()
  expect(calls).toEqual(['close:start'])
  gate.release()
  await opening
  expect(calls).toEqual(['close:start', 'close:end', 'open:new'])
  // An open that fails (rejects to its caller) does not stop what follows.
  await expect(openWatch('bad', 0, null)).rejects.toThrow('refused')
  vi.stubGlobal('devicePixelRatio', 1)
  placeWatch({ left: 1, top: 2, width: 3, height: 4 })
  await Promise.resolve()
  await Promise.resolve()
  expect(calls.slice(3)).toEqual(['open:bad', 'place'])
})
