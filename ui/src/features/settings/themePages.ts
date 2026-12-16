import type { View } from '../../app/store'

/**
 * Where a theme's code may take the app (plan-v2 "Theme code", slice 8): pages that need nothing more than their
 * name. Settings, Add-ons and the health page are left out: a theme moving the user there could hide its own off
 * switch or a plugin's review. Pure (tests).
 */
export const THEME_PAGES = ['home', 'search', 'add', 'mixes', 'radio', 'podcasts', 'tv', 'books', 'stats', 'history', 'songs', 'albums', 'artists'] as const

export type ThemePage = (typeof THEME_PAGES)[number]

/** The view a theme's code asked for, or null when it isn't one it may open. */
export function themePageView(page: unknown): View | null {
  return (THEME_PAGES as readonly unknown[]).includes(page) ? ({ name: page as ThemePage } as View) : null
}

/** A theme's code moves the app at most once in this long, so a loop can't take the app from the user. */
export const MOVE_EVERY_MS = 1000

/** Lets a move through when the last one was long enough ago; `now` in ms. One per run of code. */
export function movePacer(every = MOVE_EVERY_MS) {
  let last = -Infinity
  return {
    allow(now: number): boolean {
      if (now - last < every) return false
      last = now
      return true
    },
    reset() {
      last = -Infinity
    },
  }
}
