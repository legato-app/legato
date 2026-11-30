// How much larger the text is than the app's own size setting asks: the system's text size, a theme's CSS. What is drawn
// at a height in px (a list's rows) grows with it.
import { useSyncExternalStore } from 'react'

/** `rootPx`: the root font size now; `scale`: the app's setting (theme.ts TEXT_SCALES). 1 at the app's own sizes, never under. */
export const textZoom = (rootPx: number, scale: number) => Math.max(1, rootPx / (16 * scale))

// A box 1 rem wide, watched: it changes size whenever the root font does.
function listen(changed: () => void) {
  const probe = document.createElement('div')
  probe.style.cssText = 'position:absolute;visibility:hidden;width:1rem'
  document.body.append(probe)
  const seen = new ResizeObserver(changed)
  seen.observe(probe)
  return () => {
    seen.disconnect()
    probe.remove()
  }
}
const rootFontPx = () => parseFloat(getComputedStyle(document.documentElement).fontSize) || 0

/** `textZoom` of the page as it is; 1 without a page. */
export function useTextZoom(scale: number) {
  const rootPx = useSyncExternalStore(listen, rootFontPx, () => 0)
  return textZoom(rootPx, scale)
}
