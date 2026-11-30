import { create } from 'zustand'
import { report } from './diag'

declare global {
  interface Window {
    legatoScreen?: (on?: boolean, processSeconds?: number) => void
  }
}

/**
 * Whether the phone's screen shows the app. Android keeps the page "visible" so YouTube plays on (MainActivity.kt `KeepVisible`):
 * it never sees `visibilitychange`, so the shell tells it, `window.legatoScreen(true | false)` on resume and pause. Our own extras
 * (the visualizer, the moving cover, the clocks, the backdrop) rest while it is off; playback, the media session and sync do not.
 * The desktop never calls it: always on there (it has `visibilitychange`).
 */
export const useScreen = create<{ on: boolean }>(() => ({ on: true }))
export const screenOn = () => useScreen.getState().on

const listeners = new Set<(on: boolean) => void>()

/** Every call of `legatoScreen` (the screen on or off, or Sync Mode's plain "look again") to `fn`, with the state. Returns the way out. */
export function onScreen(fn: (on: boolean) => void): () => void {
  listeners.add(fn)
  return () => void listeners.delete(fn)
}

/** `win.legatoScreen`: the one function the shell calls, fanning out to the listeners. Each way back is logged, to tell
 *  a page or a process started anew from one that stayed (plan-v2 "Back in the app"). */
export function installScreen(win: { legatoScreen?: (on?: boolean, processSeconds?: number) => void }) {
  // Wall clock, which counts the phone's sleep as the process's age does (performance.now may stop during it).
  const pageStart = Date.now()
  // When the screen was left; none: this page never heard it leave.
  let leftAt: number | undefined
  win.legatoScreen = (on?: boolean, processSeconds?: number) => {
    if (on === false) leftAt = Date.now()
    else if (on === true) {
      const now = Date.now()
      const ages = `page ${Math.round((now - pageStart) / 1000)}s, process ${processSeconds ?? '?'}s`
      if (leftAt === undefined) report('info', 'app', 'back on screen, page new', ages)
      else report('info', 'app', 'back on screen', `away ${Math.round((now - leftAt) / 1000)}s, ${ages}`)
      leftAt = undefined
    }
    if (typeof on === 'boolean' && on !== useScreen.getState().on) useScreen.setState({ on })
    for (const l of [...listeners]) l(useScreen.getState().on)
  }
}

if (typeof window !== 'undefined') installScreen(window)
