/** How far a box scrolls to show what stands `from`–`to` in it (its own edges `start`–`end`): not at all when it's in sight. */
export function wayTo(from: number, to: number, start: number, end: number, center = false) {
  if (center) return (from + to - start - end) / 2
  if (from < start) return from - start
  return to > end ? Math.min(from - start, to - end) : 0
}

/** `scrollIntoView` that stops at the demo's own edge: the browser's goes on to the page around the frame, and takes its reader with it. */
export function scrollWithin(this: Element, asked?: boolean | ScrollIntoViewOptions) {
  const { block, inline, behavior } = typeof asked === 'object' ? asked : {}
  for (let box = this.parentElement; box; box = box.parentElement) {
    if (getComputedStyle(box).overflow === 'visible') continue
    const [own, around] = [this.getBoundingClientRect(), box.getBoundingClientRect()]
    box.scrollBy({ left: wayTo(own.left, own.right, around.left, around.right, inline === 'center'), top: wayTo(own.top, own.bottom, around.top, around.bottom, block === 'center'), behavior })
  }
}
