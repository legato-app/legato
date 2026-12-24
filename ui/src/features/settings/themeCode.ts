import { create } from 'zustand'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, type ThemeCodeReview } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { offered } from '../../shared/liteCuts'
import { phoneApp } from '../../shared/platform'
import type { Theme } from '../../shared/theme/theme'
import { ask } from '../../shared/ui/Ask'
import { reviewText } from './themeCodeText'

/** A theme's code means something here: a PC with plugins (never a phone, nor Lite). Elsewhere it is kept, unasked. */
export const themeCodeHere = !phoneApp && offered('plugins')

/** How many times a theme's code was allowed since the start: Appearance reads again where the current one stands. */
export const useCodeAllowed = create(() => ({ times: 0 }))

/** How the theme came: it just joined (a file, a drop, a paste), Sync Mode brought it, or the user asked to review it. */
export type CodeDoor = 'joined' | 'arrived' | 'asked'

/**
 * A theme with code, reviewed on this PC (plan-v2 "Theme code", slice 3): code not allowed here yet is shown with what it
 * asks for, and allowed or left for later. A synced theme only says so in a message, with Review: nothing pops up in the
 * middle of what the user does. Its colors, CSS and layout apply either way. Null: nothing to review here.
 */
export async function reviewThemeCode(theme: Theme, door: CodeDoor = 'joined'): Promise<ThemeCodeReview | null> {
  if (!theme.script || !themeCodeHere || !useSettings.getState().settings.themeCode) return null
  const { notify } = useStore.getState()
  const review = await api.themeCodeReview(theme.id, theme.script)
  if (review.status === 'newer' || review.status === 'refused') {
    if (door !== 'arrived') notify(review.status === 'newer' ? tr('This theme’s code needs a newer Legato: its colors, CSS and layout apply.') : tr('This theme’s code can’t run: {problem}', { problem: review.problem ?? '' }), { kind: 'error' })
    return review
  }
  if (review.status === 'allowed') return review
  if (door === 'arrived') {
    notify(tr('“{name}” comes with code to review', { name: theme.name }), { action: { label: tr('Review'), run: () => void reviewThemeCode(theme, 'asked') }, guarded: true })
    return review
  }
  if (!(await ask({ title: tr('Let this theme run its code?'), body: reviewText(theme.name, review.permissions), ok: tr('Allow its code'), cancel: tr('Not now') }))) return review
  await api.themeCodeAllow(theme.id, theme.script)
  useCodeAllowed.setState((state) => ({ times: state.times + 1 }))
  // Runs now if it is the theme on screen (loaded with the app's deferred starts already).
  void import('./themeCodeHost').then((host) => host.followThemeCode(true))
  return { ...review, status: 'allowed' }
}
