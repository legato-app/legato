/** How the history page's answers come in. */
import type { Play } from '../../shared/api'

/** Tells whether an answer is still the one wanted: `ask()` before a request, its result says "no later one since". */
export function latestOnly() {
  let latest = 0
  return () => {
    const mine = ++latest
    return () => mine === latest
  }
}

/**
 * The plays shown, given the newest page asked again: that page, then the older ones already loaded. A page that isn't
 * full is the whole history (after a reset: nothing).
 */
export function withNewest(shown: Play[], newest: Play[], pageSize: number): Play[] {
  const last = newest.at(-1)
  if (!last || newest.length < pageSize) return newest
  return [...newest, ...shown.filter((play) => play.startedAt < last.startedAt)]
}

/** The page as its answers left it. `more`: older plays remain. `failed`: what the last answer couldn't read. */
export interface Loaded {
  plays: Play[] | null
  more: boolean
  failed: 'newest' | 'older' | null
}

/** After an answer: the newest plays or an older page, `page` null when it couldn't be read. What is shown stays. */
export function answered(was: Loaded, asked: 'newest' | 'older', page: Play[] | null, pageSize: number): Loaded {
  if (!page) return { ...was, failed: asked }
  const full = page.length >= pageSize
  if (asked === 'older') return { plays: [...(was.plays ?? []), ...page], more: full, failed: null }
  return { plays: withNewest(was.plays ?? [], page, pageSize), more: full && was.more, failed: null }
}

/** Whether the list's end asks for an older page: not again right after one that failed (it would ask without end), but
 *  once the newest plays have been asked for since. */
export const wantsOlder = ({ plays, more, failed }: Loaded) => !!plays?.length && more && failed !== 'older'
