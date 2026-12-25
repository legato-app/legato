import { MAX_BACK, scrollKey } from './navHistory'
import type { View } from './store'

/**
 * Back and Forward put a page's scroll back where it was, as a browser does. The pages scroll in containers of their own (the main
 * pane is `overflow-hidden`): the one that matters is the biggest scrollable box in `main`. Remembered as a page is left, put back once
 * the page has laid out its content (a list that fills later than about a second is not waited for). No DOM at load: store.ts imports this.
 */
const saved = new Map<string, number>()

/** The biggest box in `main` that scrolls, or null. */
export function scroller(): HTMLElement | null {
  if (typeof document === 'undefined') return null
  let best: HTMLElement | null = null
  let area = 0
  for (const e of document.querySelectorAll<HTMLElement>('main *')) {
    if (e.scrollHeight <= e.clientHeight + 1) continue
    const o = getComputedStyle(e).overflowY
    if (o !== 'auto' && o !== 'scroll') continue
    // The page's own box (App.tsx) scrolls only on a short screen: a list inside it comes first.
    const size = e.hasAttribute('data-page-scroll') ? 1 : e.clientHeight * e.clientWidth
    if (size > area) {
      area = size
      best = e
    }
  }
  return best
}

/** A page that shows something else without being drawn anew (another section of Settings) starts at its top: every box from
 *  `inner` up to `main`, whichever scrolls at this width. Before `restoreScroll`, which waits for a frame. */
export function scrollToTop(inner: HTMLElement | null) {
  for (let box = inner; box && box.localName !== 'main'; box = box.parentElement) box.scrollTop = 0
}

/** Called as `view` is left. A page scrolled to the top forgets its entry. */
export function rememberScroll(view: View) {
  const top = scroller()?.scrollTop ?? 0
  const key = scrollKey(view)
  saved.delete(key)
  if (top > 0) saved.set(key, top)
  // Bounded like the history it serves.
  if (saved.size > MAX_BACK) saved.delete(saved.keys().next().value!)
}

/** What is remembered, oldest first, to keep with the stored screen: Android may end the app while it is away (docs/comeback.md). */
export function scrollEntries(): [string, number][] {
  return [...saved]
}

/** The entries kept by a page before this one, read back at start (each checked: a page key and a positive top). */
export function seedScroll(entries: unknown) {
  if (!Array.isArray(entries)) return
  for (const entry of entries.slice(-MAX_BACK)) {
    if (Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'number' && entry[1] > 0 && Number.isFinite(entry[1])) saved.set(entry[0], entry[1])
  }
}

/** Called as `view` is shown again by Back or Forward, or put back at start: scrolls once its content is tall enough (up to ~1 s of frames), else as far as it gets. */
export function restoreScroll(view: View) {
  const want = saved.get(scrollKey(view))
  if (!want || typeof requestAnimationFrame === 'undefined') return
  let frames = 0
  const tryIt = () => {
    const el = scroller()
    if (el && (el.scrollHeight - el.clientHeight >= want || frames >= 60)) return void (el.scrollTop = want)
    if (frames++ < 60) requestAnimationFrame(tryIt)
  }
  requestAnimationFrame(tryIt)
}
