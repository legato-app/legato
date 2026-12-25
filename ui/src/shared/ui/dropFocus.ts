import type { KeyboardEvent } from 'react'

/** Whatever has the keyboard lets go of it: a field behind a full screen, or one about to go. */
export function dropFocus() {
  if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) document.activeElement.blur()
}

/** The keys of a field that takes a text's place, whose `onBlur` saves it, unless empty, and closes the field: Enter leaves it,
 *  Escape empties it first (the old name put back would be saved without its outer spaces). */
// Dec 2026: left, then removed. WebKitGTK's page crashed at Enter with a screen reader on; most likely a field removed under its focus.
export function leaveOnKey(e: KeyboardEvent<HTMLInputElement>) {
  if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return
  if (e.key === 'Escape') e.currentTarget.value = ''
  e.currentTarget.blur()
}
