import { report } from '../shared/diag'

declare global {
  interface Window {
    /** Set by MainActivity.kt before the page runs: Android recreated the activity from its saved state (Recents after it ended the process). */
    legatoComeback?: boolean
  }
}

/** Lives in sessionStorage, as long as this WebView's tab: found at load, the page loaded again in a process that lived on. */
const PAGE_MARK = 'pageUp'

/**
 * Whether this start is the user coming back to an app Android (or a reload) took down, not a launch (docs/comeback.md).
 * A comeback puts everything back as it was, whatever the launch settings.
 */
export function isComeback(restoredByAndroid: boolean, pageSeenBefore: boolean): boolean {
  return restoredByAndroid || pageSeenBefore
}

/** Read once at load, then the mark set for a later reload. */
function readComeback(): boolean {
  if (typeof window === 'undefined') return false
  let pageSeenBefore = false
  try {
    pageSeenBefore = sessionStorage.getItem(PAGE_MARK) !== null
    sessionStorage.setItem(PAGE_MARK, '1')
  } catch {
    // Storage blocked: only Android's word counts.
  }
  const restoredByAndroid = window.legatoComeback === true
  // The log tells which (the "back on screen" lines give the ages).
  if (restoredByAndroid) report('info', 'app', 'start: back after Android ended the app')
  else if (pageSeenBefore) report('info', 'app', 'start: the page loaded again')
  return isComeback(restoredByAndroid, pageSeenBefore)
}

/** This page's start, decided once at import. */
export const comeback = readComeback()
