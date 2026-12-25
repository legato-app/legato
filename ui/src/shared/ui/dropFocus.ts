import type { KeyboardEvent } from 'react'

/** Whatever has the keyboard lets go of it: a field behind a full screen, or one about to go. */
export function dropFocus() {
  if (typeof document !== 'undefined' && document.activeElement instanceof HTMLElement) document.activeElement.blur()
}

/** The keys of a field that takes a text's place, whose `onBlur` saves it and closes the field: Enter leaves it, Escape puts
 *  `was` back first. */
// Dec 2026: left, then removed. WebKitGTK's page crashed at Enter with a screen reader on; most likely a field removed under its focus.
export function leaveOnKey(e: KeyboardEvent<HTMLInputElement>, was: string) {
  if (e.nativeEvent.isComposing || (e.key !== 'Enter' && e.key !== 'Escape')) return
  if (e.key === 'Escape') e.currentTarget.value = was
  e.currentTarget.blur()
}
