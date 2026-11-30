import { describe, expect, it, vi } from 'vitest'
import { report } from './diag'
import { installScreen, screenOn, onScreen, useScreen } from './screen'

vi.mock('./diag', () => ({ report: vi.fn() }))

describe('the phone screen state', () => {
  it('Kotlin tells the page: legatoScreen(false) off, legatoScreen(true) on; the state follows', () => {
    const win: { legatoScreen?: (on?: boolean) => void } = {}
    installScreen(win)
    win.legatoScreen!(false)
    expect(screenOn()).toBe(false)
    expect(useScreen.getState().on).toBe(false)
    win.legatoScreen!(true)
    expect(screenOn()).toBe(true)
  })
  it('every listener hears every event, with the state; one that leaves is not called', () => {
    const win: { legatoScreen?: (on?: boolean) => void } = {}
    installScreen(win)
    const a = vi.fn()
    const b = vi.fn()
    const offA = onScreen(a)
    onScreen(b)
    win.legatoScreen!(false)
    offA()
    win.legatoScreen!(true)
    expect(a.mock.calls).toEqual([[false]])
    expect(b.mock.calls).toEqual([[false], [true]])
  })
  it('logs each way back: how long away, and the age of the page and of the process', () => {
    const win: { legatoScreen?: (on?: boolean, processSeconds?: number) => void } = {}
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
    installScreen(win)
    vi.mocked(report).mockClear()
    vi.setSystemTime(1_004_000)
    // This page never heard the screen leave: it, or the whole process, started since.
    win.legatoScreen!(true, 5)
    vi.setSystemTime(1_010_000)
    win.legatoScreen!(false, 11)
    vi.setSystemTime(1_070_000)
    win.legatoScreen!(true, 71)
    win.legatoScreen!()
    expect(vi.mocked(report).mock.calls).toEqual([
      ['info', 'app', 'back on screen, page new', 'page 4s, process 5s'],
      ['info', 'app', 'back on screen', 'away 60s, page 70s, process 71s'],
    ])
    vi.useRealTimers()
  })
  it('a call with no argument (an older shell) keeps the state and still reaches the listeners (Sync Mode’s wake)', () => {
    const win: { legatoScreen?: (on?: boolean) => void } = {}
    installScreen(win)
    win.legatoScreen!(true)
    const l = vi.fn()
    onScreen(l)
    win.legatoScreen!()
    expect(l).toHaveBeenCalledWith(true)
    expect(screenOn()).toBe(true)
  })
})
