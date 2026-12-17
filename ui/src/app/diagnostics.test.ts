import { afterEach, expect, it, vi } from 'vitest'
import { useScreen } from '../shared/screen'
import { startDiagnostics } from './diagnostics'

const { report, note } = vi.hoisted(() => ({ report: vi.fn(), note: vi.fn() }))
vi.mock('../shared/diag', () => ({ report, note }))
vi.mock('./store', () => ({ useStore: { subscribe: vi.fn() } }))
afterEach(() => vi.unstubAllGlobals())

type Tasks = (list: { getEntries: () => { duration: number; startTime: number }[] }) => void

it('logs a stall of a second or more, and a phone leaving and coming back', () => {
  let tasks: Tasks = () => {}
  vi.stubGlobal(
    'PerformanceObserver',
    class {
      static supportedEntryTypes = ['longtask']
      constructor(heard: Tasks) {
        tasks = heard
      }
      observe() {}
    },
  )
  vi.stubGlobal('window', { addEventListener: vi.fn() })
  startDiagnostics()
  tasks({ getEntries: () => [{ duration: 999, startTime: 0 }, { duration: 1503, startTime: 0 }, { duration: 1904.7, startTime: 0 }] })
  // The same words for both: said once by `throttled`.
  expect(report.mock.calls).toEqual([['warn', 'ui', 'a stall of 2 s'], ['warn', 'ui', 'a stall of 2 s']])
  useScreen.setState({ on: false })
  useScreen.setState({ on: true })
  expect(note.mock.calls).toEqual([['app', 'went to the background'], ['app', 'came back']])
  // A page Android froze while away: one long task from before the way back, not a stall. One after it is.
  report.mockClear()
  useScreen.setState({ on: false })
  tasks({ getEntries: () => [{ duration: 600_000, startTime: 0 }] })
  useScreen.setState({ on: true })
  tasks({ getEntries: () => [{ duration: 1_372_000, startTime: 0 }, { duration: 3_000, startTime: performance.now() + 1 }] })
  expect(report.mock.calls).toEqual([['warn', 'ui', 'a stall of 3 s']])
})
