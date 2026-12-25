const MOUSE = ['mousedown', 'mouseup', 'click', 'dblclick'] as const

/**
 * A box just closed: the second click of a double click on its button falls on the page behind (a row's double click
 * plays, a button is pressed). The browser counts clicks at one spot (`detail`), so nothing is timed: what is over 1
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
