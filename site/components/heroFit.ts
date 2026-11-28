import type { Point } from './homography'

/**
 * On a phone, the hero's text and band lie over the 3D scene (Story.tsx), which covers the stage: on a short screen the
 * device would be drawn across the lead. This is how the scene is drawn there instead: sized and moved so its device
 * stands between the two, and whole again as the scroll takes the text away.
 */

/** The scene on the stage: moved by `x`, `y` px, then scaled from its top left. `hidden`: no room for the device. */
export type SceneFit = { x: number; y: number; scale: number; hidden: boolean }

export const WHOLE: SceneFit = { x: 0, y: 0, scale: 1, hidden: false }

/** Under this size the device is too small to show: it waits for the text to leave. */
const SMALLEST = 0.5
/** The share of the hero's move by which the scene is whole again, and by which a hidden one shows. */
const SETTLED = 0.35
const SHOWN = 0.18

/** `corners`: the device's screen in the scene's first frame, in stage px. `above`, `below`: the room it may take. */
export function fitBetween(corners: Point[], width: number, above: number, below: number): SceneFit {
  const heights = corners.map(([, y]) => y)
  const [top, bottom] = [Math.min(...heights), Math.max(...heights)]
  const scale = Math.min(1, (below - above) / (bottom - top))
  if (scale < SMALLEST) return { ...WHOLE, hidden: true }
  // Its foot stays where it was unless the text or the band is in the way.
  const height = (bottom - top) * scale
  const newTop = Math.max(above, Math.min(bottom - height, below - height))
  return { x: (width / 2) * (1 - scale), y: newTop - top * scale, scale, hidden: false }
}

/** The scene at `move` (0-1, the hero's 3D move): from `fit` at rest to whole. */
export function fitAt(fit: SceneFit, move: number) {
  const progress = Math.min(1, Math.max(0, move / SETTLED))
  const left = 1 - progress * progress * (3 - 2 * progress)
  return {
    x: fit.x * left,
    y: fit.y * left,
    scale: fit.scale * left + (1 - left),
    opacity: fit.hidden ? Math.min(1, Math.max(0, move / SHOWN)) : 1,
  }
}

/** Where a point of the whole scene lands in the fitted one. */
export const placed = ({ x, y, scale }: { x: number; y: number; scale: number }, [px, py]: Point): Point => [x + px * scale, y + py * scale]
