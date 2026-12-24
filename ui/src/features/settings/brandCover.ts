/**
 * Whether something covers Legato's name and logo (plan-v2 "Theme code", slice 7): the element on top at a few points
 * of each `data-brand` element is the brand itself, or one of the app's own things that may pass over it (a dialog,
 * a menu, a list under the search, a toast). Hit-testing passes over what lets the pointer through, so this catches what
 * covers the logo and takes its clicks, the guard (`BRAND_GUARD`) the rest. Pure: the page comes in as functions.
 */

/** The app's own things that may lie over the logo for a moment. */
export const ALLOWED_OVER = '[data-brand], [role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="tooltip"], [data-modal], #search-list'

interface Box {
  left: number
  top: number
  width: number
  height: number
}

export interface BrandElement<Top> {
  getBoundingClientRect: () => Box
  contains: (other: Top) => boolean
  querySelector: (selector: string) => unknown
}

export interface TopElement {
  closest: (selector: string) => unknown
}

/** The loading mark: what a page waited for lands over it. Told by an attribute of the app's own markup, which a theme's
 *  code (CSS, class names) can't put on the logo or a legal notice. */
const LOADING_MARK = ':scope > [data-brand-drawing]'

/** The points looked at: the middle, and a quarter in from each corner. */
const points = (box: Box): [number, number][] => [
  [box.left + box.width / 2, box.top + box.height / 2],
  [box.left + box.width / 4, box.top + box.height / 4],
  [box.left + (box.width * 3) / 4, box.top + box.height / 4],
  [box.left + box.width / 4, box.top + (box.height * 3) / 4],
  [box.left + (box.width * 3) / 4, box.top + (box.height * 3) / 4],
]

/** True when something not the app's covers one of `brands`, on screen in a `width` × `height` window. */
export function brandCovered<Top extends TopElement>(brands: BrandElement<Top>[], topAt: (x: number, y: number) => Top | null, width: number, height: number): boolean {
  return brands.some((brand) => {
    if (brand.querySelector(LOADING_MARK)) return false
    const box = brand.getBoundingClientRect()
    if (box.width < 1 || box.height < 1) return false
    return points(box).some(([x, y]) => {
      if (x < 0 || y < 0 || x >= width || y >= height) return false
      const top = topAt(x, y)
      return !!top && !brand.contains(top) && !top.closest(ALLOWED_OVER)
    })
  })
}
