import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

const SCRIPT = readFileSync(new URL('../../../../crates/shield/src/watch.js', import.meta.url), 'utf8')

/** The script, in a page that holds nothing but YouTube's player: loading (-1), its sound on. */
function watchPage() {
  const page = { state: -1, muted: false, volume: 100, reports: [] as { state?: number; ready?: boolean }[] }
  const player = {
    getPlayerState: () => page.state,
    getPlayerResponse: () => ({ playabilityStatus: { status: 'OK' } }),
    getCurrentTime: () => 0,
    getDuration: () => 200,
    isMuted: () => page.muted,
    mute: () => void (page.muted = true),
    unMute: () => void (page.muted = false),
    setVolume: (percent: number) => void (page.volume = percent),
    playVideo: () => {},
    pauseVideo: () => {},
  }
  const style = { isConnected: true, setProperty: () => {}, getPropertyValue: () => '' }
  const window = { chrome: { webview: { postMessage: (message: string) => page.reports.push(JSON.parse(message.slice('legato-ytwatch:'.length))) } } } as Record<string, unknown>
  window.top = window
  runInNewContext(SCRIPT, {
    window,
    location: { hostname: 'www.youtube.com' },
    document: { createElement: () => style, documentElement: { style }, getElementById: () => player, querySelector: () => null },
    MutationObserver: class { observe() {} },
    addEventListener: () => {},
    setInterval,
    Date,
  })
  const { cmd } = window.__legatoWatch as { cmd: (name: string, value?: unknown) => void }
  return { page, cmd, ticks: (n: number) => vi.advanceTimersByTime(250 * n) }
}

describe('the script of YouTube’s watch page', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('stays silent until the app sends its volume, and asks for it', () => {
    const { page, cmd, ticks } = watchPage()
    ticks(1)
    page.state = 1
    ticks(1)
    expect(page).toMatchObject({ muted: true })
    expect(page.reports.at(-1)).toMatchObject({ state: 1, ready: true })
    cmd('volume', 40)
    expect(page).toMatchObject({ muted: false, volume: 40 })
    ticks(1)
    expect(page.reports.at(-1)).toMatchObject({ state: 1, ready: false })
  })

  it('a song restored paused is not heard while YouTube ignores the pause and starts it', () => {
    const { page, cmd, ticks } = watchPage()
    ticks(1)
    cmd('pause')
    cmd('volume', 40)
    expect(page.muted).toBe(true)
    page.state = 1
    ticks(1)
    expect(page.muted).toBe(true)
    // The volume came: not asked again, or the app would send it every second.
    expect(page.reports.at(-1)).toMatchObject({ state: 1, ready: false })
    // The app's second pause has taken: its sound is ready for Play.
    page.state = 2
    ticks(1)
    expect(page).toMatchObject({ muted: false, volume: 40 })
  })

  it('played before its video ever started, it is heard at once', () => {
    const { page, cmd } = watchPage()
    cmd('pause')
    cmd('volume', 40)
    cmd('play')
    expect(page).toMatchObject({ muted: false, volume: 40 })
  })
})
