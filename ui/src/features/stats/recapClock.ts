// The story's clock: which slide shows, how long it has, whether it waits. Pure.
import { arrowStep } from '../../shared/i18n/i18n'

/** How long a slide shows before the next one comes. */
export const SLIDE_MS = 6000

export interface RecapClock {
  count: number
  at: number
  /** Time the slide has shown; the whole of it on the last one = the story has ended. */
  elapsed: number
  /** Paused by its button or Space. */
  paused: boolean
  /** A finger held down on the slide: letting go leaves `paused` as it was. */
  held: boolean
}

export type RecapClockAction = { type: 'next' } | { type: 'back' } | { type: 'go'; at: number } | { type: 'pause' } | { type: 'hold'; held: boolean } | { type: 'tick'; ms: number }

export const startClock = (count: number): RecapClock => ({ count, at: 0, elapsed: 0, paused: false, held: false })

const goTo = (clock: RecapClock, at: number): RecapClock => (at < 0 || at >= clock.count ? clock : { ...clock, at, elapsed: 0 })

export function recapClock(clock: RecapClock, action: RecapClockAction): RecapClock {
  switch (action.type) {
    case 'next':
      return goTo(clock, clock.at + 1)
    case 'back':
      return goTo(clock, clock.at - 1)
    // A jump (Share, Replay): the story plays again from there.
    case 'go':
      return goTo({ ...clock, paused: false }, action.at)
    case 'pause':
      return { ...clock, paused: !clock.paused }
    case 'hold':
      return { ...clock, held: action.held }
    case 'tick': {
      const last = clock.at === clock.count - 1
      // The same clock back: nothing to draw again.
      if (clock.paused || clock.held || (last && clock.elapsed >= SLIDE_MS)) return clock
      const elapsed = clock.elapsed + action.ms
      if (elapsed < SLIDE_MS) return { ...clock, elapsed }
      return last ? { ...clock, elapsed: SLIDE_MS } : goTo(clock, clock.at + 1)
    }
  }
}

type Click = Pick<MouseEvent, 'button' | 'defaultPrevented' | 'target'>

/** A mouse click on a slide: Pause, as Space. Not another button's, a control's, nor on the end slide. */
export function slideClick(event: Click, end: boolean): 'pause' | null {
  if (end || event.button !== 0 || event.defaultPrevented) return null
  return (event.target as Partial<Element> | null)?.closest?.('button') ? null : 'pause'
}

type Key = Pick<KeyboardEvent, 'key' | 'repeat' | 'defaultPrevented' | 'altKey' | 'ctrlKey' | 'metaKey' | 'target'>

/** What a key press does in the story. None: the key is left alone (a shortcut's, a focused button's, a control's own:
 *  a text field and a menu keep every key, a radio group its arrows). */
export function recapKey(event: Key): 'next' | 'back' | 'pause' | 'close' | null {
  if (event.defaultPrevented || event.altKey || event.ctrlKey || event.metaKey) return null
  const target = event.target as Partial<Element> | null
  if (target?.closest?.('input, select, textarea, [role=menu]')) return null
  const step = arrowStep(event.key)
  if (step) return target?.closest?.('[role=radiogroup]') ? null : step
  if (event.key === 'Escape') return 'close'
  // Space presses a button reached by keyboard; one left focused by a click doesn't count (as the app's shortcuts).
  if (event.key !== ' ' || event.repeat || target?.closest?.('button')?.matches(':focus-visible')) return null
  return 'pause'
}
