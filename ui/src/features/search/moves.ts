import type { KeyboardEvent as ReactKeyboardEvent } from 'react'

/** An answer this long after its search, ms, comes as a surprise: Enter may be on its way down again. */
const LATE = 300
/** Nobody has seen what shows and pressed Enter for it sooner, ms. */
const SEEN = 250

/**
 * Gives a result the focus nobody asked for, `waited` ms after the search, so that Enter plays it. Never by accident:
 * not an Enter held since the search, nor one pressed again as a slow answer comes. Until the focus leaves, Space still
 * pauses what plays (`data-space-pauses`, app/shortcuts.ts).
 */
export function offerFocus(result: HTMLElement, waited: number) {
  const seen = waited > LATE ? performance.now() + SEEN : 0
  const guard = (e: KeyboardEvent) => {
    if (e.key === 'Enter' && (e.repeat || performance.now() < seen)) e.preventDefault()
  }
  result.dataset.spacePauses = ''
  result.addEventListener('keydown', guard)
  result.addEventListener(
    'blur',
    () => {
      delete result.dataset.spacePauses
      result.removeEventListener('keydown', guard)
    },
    { once: true },
  )
  result.focus({ preventScroll: true })
}

type Arrow = 'ArrowUp' | 'ArrowDown' | 'ArrowLeft' | 'ArrowRight'
type Box = Pick<DOMRect, 'left' | 'right' | 'top' | 'bottom'>

/** Boxes side by side may overlap by a hair, px. */
const HAIR = 4

/**
 * The box an arrow reaches from `from`, by the places on screen: in the first line met that way, the one most in line, the
 * first of equals. No line is skipped going up or down; sideways stays in its own row. -1: none.
 */
export function nextBox(from: Box, boxes: Box[], arrow: Arrow): number {
  const upright = arrow === 'ArrowUp' || arrow === 'ArrowDown'
  const forward = arrow === 'ArrowDown' || arrow === 'ArrowRight'
  const [start, end, sideStart, sideEnd] = upright ? (['top', 'bottom', 'left', 'right'] as const) : (['left', 'right', 'top', 'bottom'] as const)
  const met = boxes.map((box, at) => ({
    at,
    near: forward ? box[start] - from[end] : from[start] - box[end],
    far: forward ? box[end] - from[end] : from[start] - box[start],
    aside: Math.max(0, HAIR - Math.min(box[sideEnd], from[sideEnd]) + Math.max(box[sideStart], from[sideStart])),
  }))
  const ahead = met.filter(({ near, aside }) => near >= -HAIR && (upright || aside === 0))
  const lineEnd = Math.min(...ahead.map(({ far }) => far))
  const line = ahead.filter(({ near }) => near < lineEnd).sort((a, b) => a.aside - b.aside)
  return line[0]?.at ?? -1
}

/** Arrows go from result to result (`data-result`); up from the first one, back to the search field. */
export function moveOnArrows(e: ReactKeyboardEvent<HTMLElement>) {
  const here = (e.target as HTMLElement).closest<HTMLElement>('[data-result]')
  if (!here || !e.key.startsWith('Arrow') || e.ctrlKey || e.altKey || e.shiftKey || e.metaKey) return
  // One hidden (a narrow page shows 5 songs of 10) has no place on screen.
  const others = [...e.currentTarget.querySelectorAll<HTMLElement>('[data-result]')].filter((result) => result !== here && result.offsetParent)
  const next = others[nextBox(here.getBoundingClientRect(), others.map((result) => result.getBoundingClientRect()), e.key as Arrow)]
  // The arrows are the player's elsewhere (app/keys.ts).
  e.preventDefault()
  e.stopPropagation()
  if (next) next.focus()
  else if (e.key === 'ArrowUp') document.querySelector<HTMLElement>('[data-search]')?.focus()
}
