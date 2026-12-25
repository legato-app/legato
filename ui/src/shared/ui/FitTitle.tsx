import { useLayoutEffect, useRef, type ReactNode } from 'react'
import { useTextZoom } from '../textZoom'
import { fitSize, floorFor } from './fitSize'

/**
 * A song's or a list's name, whole: at the size its classes give while it holds in two lines, else smaller by just enough (a long
 * word too). Down to `floor` px, then it takes the lines it needs. Never cut.
 * `room`: the height in px the window leaves it; shorter than that, it shrinks too. A stable function.
 * `children`: what draws the name instead of plain text (a button that renames it).
 */
export function FitTitle({ title, floor, room, className, level: Heading = 'h2', children = title }: { title: string; floor: number; room?: () => number; className: string; level?: 'h1' | 'h2'; children?: ReactNode }) {
  const heading = useRef<HTMLHeadingElement>(null)
  const zoom = useTextZoom()
  useLayoutEffect(() => {
    const element = heading.current!
    const fit = () => {
      // A phone's text size draws 100 px larger than asked: sizes are measured as drawn, and asked for without it.
      element.style.fontSize = '100px'
      const drawn = parseFloat(getComputedStyle(element).fontSize) / 100
      // Measured unbroken: a word wider than the line shrinks the name rather than being split.
      element.style.fontSize = ''
      element.style.overflowWrap = 'normal'
      const tall = room?.() ?? Infinity
      const size = fitSize(parseFloat(getComputedStyle(element).fontSize), floorFor(floor, tall), (candidate) => {
        element.style.fontSize = `${candidate / drawn}px`
        const style = getComputedStyle(element)
        const height = element.offsetHeight - parseFloat(style.paddingTop) - parseFloat(style.paddingBottom)
        // "normal" parses to no number.
        const lineHeight = parseFloat(style.lineHeight) || 1.1 * candidate
        return element.scrollWidth <= element.clientWidth && height <= Math.min(2 * lineHeight, tall) + 1
      })
      element.style.fontSize = `${size / drawn}px`
      element.style.overflowWrap = 'anywhere'
    }
    fit()
    // Measured again with the real font, should it come in after.
    let mounted = true
    void document.fonts.ready.then(() => mounted && fit())
    // Again when the room changes, not when only the height does (ours).
    let width = element.clientWidth
    const watch = new ResizeObserver(() => {
      if (element.clientWidth === width) return
      width = element.clientWidth
      fit()
    })
    watch.observe(element)
    // The window's height changes the room, not our width.
    if (room) window.addEventListener('resize', fit)
    return () => {
      mounted = false
      window.removeEventListener('resize', fit)
      watch.disconnect()
    }
    // `zoom`: the text grown while the name is on screen.
  }, [title, floor, room, className, zoom])
  return (
    <Heading ref={heading} className={className}>
      {children}
    </Heading>
  )
}
