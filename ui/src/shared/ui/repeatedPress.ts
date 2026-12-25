const MOUSE = ['mousedown', 'mouseup', 'click', 'dblclick'] as const

/**
 * A box just opened or closed: the second click of a double click falls on what is there now (the box's own button, a row
 * of the page behind that a double click plays). The browser counts clicks at one spot (`detail`), so nothing is timed: what is over 1
 * is dropped until the next press, and a click elsewhere, however fast, counts from 1.
 */
export function dropRepeatedPress(from: EventTarget = window) {
  const drop = (event: Event) => {
    if ((event as MouseEvent).detail > 1) {
      event.preventDefault()
      event.stopImmediatePropagation()
    } else if (event.type === 'mousedown') for (const type of MOUSE) from.removeEventListener(type, drop, { capture: true })
  }
  for (const type of MOUSE) from.addEventListener(type, drop, { capture: true })
}
