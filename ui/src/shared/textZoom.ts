// How much larger the text is than the app's own size setting asks: the system's text size, a theme's CSS. What is drawn
// at a height in px (a list's rows) grows with it.
import { useSyncExternalStore } from 'react'

/** `rootPx`: the root font size now; `scale`: the app's setting (theme.ts TEXT_SCALES). 1 at the app's own sizes, never under. */
export const textZoom = (rootPx: number, scale: number) => Math.max(1, rootPx / (16 * scale))

/** A row `px` high at the app's own text sizes, in a larger text: its lines (some 60 % of it) grow, the room around them
 *  stays, so as many rows as possible are still on screen. */
export const grownRow = (px: number, zoom: number) => Math.round(px * (1 + 0.6 * (zoom - 1)))

// The widest a digit gets at the app's own sizes, px: 0.8125rem of text at its largest setting.
const DIGIT = 8.6

/** The column of a list's numbers, 1 to `last`: `least` px, or the room its longest one takes in a larger text. */
export const numberColumn = (last: number, least: number, zoom: number) => Math.max(least, Math.ceil(String(last).length * DIGIT * zoom))

// A letter 1 rem tall, watched. A letter, not a box in rem: a phone's text size (WebView's text zoom) grows only what is
// written, a length in rem stays as it was.
function listen(changed: () => void) {
  const probe = document.createElement('div')
  // Fixed: absolute, it stood under the app and made the page a line taller, so a scroll to a setting moved the whole app.
  probe.style.cssText = 'position:fixed;top:0;visibility:hidden;font-size:1rem;line-height:1'
  probe.textContent = '0'
  document.body.append(probe)
  const seen = new ResizeObserver(changed)
  seen.observe(probe)
  return () => {
    seen.disconnect()
    probe.remove()
  }
}
function pageZoom() {
  const root = document.documentElement
  // The app's own size setting, as app/settings puts it on the page.
  return textZoom(parseFloat(getComputedStyle(root).fontSize) || 0, Number(root.style.getPropertyValue('--text-scale')) || 1)
}

/** `textZoom` of the page as it is; 1 without a page. */
export const useTextZoom = () => useSyncExternalStore(listen, pageZoom, () => 1)
