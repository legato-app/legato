// A radio group's arrows. A group drawn as buttons gets none from the browser.
import type { KeyboardEvent } from 'react'
import { arrowStep } from '../i18n/i18n'

/** The radio an arrow picks from the `at`th of `count`: ← → (turned round right to left) and ↑ ↓, round the ends.
 *  Null: another key, or no radio to start from. */
export function radioTarget(key: string, at: number, count: number): number | null {
  const step = key === 'ArrowUp' ? 'back' : key === 'ArrowDown' ? 'next' : arrowStep(key)
  if (!step || at < 0) return null
  return (at + (step === 'next' ? 1 : count - 1)) % count
}

/** The one radio Tab stops at in a group the arrows walk: the picked one (`picked`, -1 for none), else the first. */
export function isTabStop(at: number, picked: number): boolean {
  return at === Math.max(picked, 0)
}

/** A radio group's onKeyDown: an arrow picks the radio it leads to and takes the focus there. */
export function radioArrows(event: KeyboardEvent<HTMLElement>) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  // Living-room mode: the arrows move between controls (livingRoom.ts), and must not pick on the way.
  if (document.documentElement.classList.contains('living-room')) return
  const radios = [...event.currentTarget.querySelectorAll<HTMLElement>('[role=radio]')]
  const to = radioTarget(event.key, radios.indexOf(event.target as HTMLElement), radios.length)
  if (to === null) return
  event.preventDefault()
  radios[to].focus()
  radios[to].click()
}
