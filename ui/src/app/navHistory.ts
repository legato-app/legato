import type { View } from './store'

/** The pure side of the in-app history Android's Back walks (store.ts `go` / `goBack`, screen.ts, androidBack.ts). */

/** Pages kept to go back to. */
export const MAX_BACK = 50

/** Same page: the same view, ignoring a settings search's highlight (`focus`). */
export function sameView(a: View, b: View): boolean {
  return scrollKey(a) === scrollKey(b)
}

/** What a page is called in the scroll memory and in `sameView`: the view without its transient parts. */
export function scrollKey(v: View): string {
  if (v.name === 'settings') return `settings:${v.section}`
  return JSON.stringify(v)
}

/** The stack after going from `current` to `next`: unchanged when it is the same page (a tab tapped twice), else `current` on top, the last `MAX_BACK` kept.
 *  Settings is one place, whatever its section: Back leaves it for the page one came from. */
export function pushView(back: View[], current: View, next: View): View[] {
  return sameView(current, next) || (current.name === 'settings' && next.name === 'settings') ? back : [...back, current].slice(-MAX_BACK)
}

/** The history without its last Search page (behind `current` or ahead of it): the one a link opened, empty once its list is
 *  in. Nor does Back then land twice in a row on one page. */
export function withoutLastSearch(back: View[], current: View, fwd: View[]): { back: View[]; fwd: View[] } {
  const isSearch = (view: View) => view.name === 'search'
  const ahead = fwd.findLastIndex(isSearch)
  if (ahead >= 0) return { back, fwd: fwd.toSpliced(ahead, 1) }
  const behind = back.findLastIndex(isSearch)
  const pages = back.filter((_, at) => at !== behind)
  return { back: pages.filter((view, at) => !sameView(view, pages[at + 1] ?? current)), fwd }
}
