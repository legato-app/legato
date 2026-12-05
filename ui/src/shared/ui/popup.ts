/**
 * The left edge of a popup under a button, lined up with the button's start (or its end) as the text is written, and
 * kept in the window.
 */
export function popupLeft(button: { left: number; right: number }, width: number, rightToLeft: boolean, viewport: number, align: 'start' | 'end' = 'start'): number {
  const left = (align === 'start') === rightToLeft ? button.right - width : button.left
  return Math.max(8, Math.min(left, viewport - width - 8))
}
