/**
 * The left edge of a popup under a button, lined up with the button's start (or its end) as the text is written, and
 * kept in the window.
 */
export function popupLeft(button: { left: number; right: number }, width: number, rightToLeft: boolean, viewport: number, align: 'start' | 'end' = 'start'): number {
  const left = (align === 'start') === rightToLeft ? button.right - width : button.left
  return Math.max(8, Math.min(left, viewport - width - 8))
}

/** Under this much room below, a popup goes above the button if there is more there. */
const CRAMPED = 320

export type PopupPlace = { top: number; maxHeight: number } | { bottom: number; maxHeight: number }

/**
 * Where a popup opens, as CSS offsets: under its button, above it when it is cramped there and roomier above; never
 * taller than `height`, nor than that room (the window's edge stays 8 px away).
 */
export function popupTop(button: { top: number; bottom: number }, height: number, viewport: number): PopupPlace {
  const below = viewport - button.bottom - 14
  const above = button.top - 14
  if (above > below && below < CRAMPED) return { bottom: viewport - button.top + 6, maxHeight: Math.min(above, height) }
  return { top: button.bottom + 6, maxHeight: Math.min(below, height) }
}
