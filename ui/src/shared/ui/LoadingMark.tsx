import { useId, useLayoutEffect, useRef, useState, type CSSProperties } from 'react'
import { tr } from '../i18n/i18n'
import { expectedWait, LOOP_S, MARK_DELAY_S, markLoop, rememberWait, WAVE_S } from '../loadTimes'
import { still } from '../motion'
import { LOGO_MARK } from './logoMark'

/** A surface of 40-long humps and dips (period 80, 7 high), wide enough to slide one period under the mark. */
const SURFACE = `M-80 0q20 -14 40 0${' t40 0'.repeat(8)}V240H-80Z`
const FADE_MS = 120
/** What the animations move, copied onto a mark that is leaving: a copy would start them over. */
const MOVED = ['opacity', 'transform', 'stroke-dasharray', 'stroke-dashoffset']

/** The mark as it looks now, still and over everything, at `place`. */
function frozenCopy(mark: Element, place: DOMRect): HTMLElement {
  const copy = mark.cloneNode(true) as HTMLElement
  const from = mark.querySelectorAll<SVGElement>('*')
  copy.querySelectorAll<SVGElement>('*').forEach((part, index) => {
    const looks = getComputedStyle(from[index])
    for (const property of MOVED) part.style.setProperty(property, looks.getPropertyValue(property))
    part.style.setProperty('animation', 'none', 'important')
  })
  const { left, top, width, height } = place
  Object.assign(copy.style, { position: 'fixed', left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`, color: getComputedStyle(mark).color, pointerEvents: 'none' })
  copy.removeAttribute('role')
  copy.setAttribute('aria-hidden', 'true')
  return copy
}

/**
 * Measures this wait and, when its content comes while the mark shows, lets the mark fade over it instead of vanishing:
 * the content never waits. A wait left for another page (its host goes too) counts for nothing.
 */
function useWait(kind: string, drawn: boolean) {
  const mark = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const element = mark.current
    if (!element) return
    const host = element.closest('[data-page-scroll], [data-waits]') ?? document.body
    const since = performance.now()
    // Where it was last seen: by the time it goes, the page's other parts may be gone already and have moved it.
    let place = element.getBoundingClientRect()
    const resized = new ResizeObserver(() => void (place = element.getBoundingClientRect()))
    resized.observe(element)
    return () => {
      resized.disconnect()
      const until = performance.now()
      // Taken before React removes the mark: afterwards it has no looks.
      const leaving = drawn && until - since > MARK_DELAY_S * 1000 && !still() ? frozenCopy(element, place) : null
      queueMicrotask(() => {
        // Still there: React's development double run, not an end. Its host gone: another page was opened.
        if (element.isConnected || !host.isConnected) return
        rememberWait(kind, since, until)
        if (!leaving) return
        document.body.append(leaving)
        leaving.animate({ opacity: [1, 0] }, { duration: FADE_MS, fill: 'forwards' })
        // A timer, not the animation's end: that one never comes in a window nothing paints.
        setTimeout(() => leaving.remove(), FADE_MS)
      })
    }
  }, [kind, drawn])
  return mark
}

/**
 * The mark drawing itself while a page loads: each sleeve's outline grows from the middle of its bottom edge, a liquid
 * rises inside it, over and over, paced to be full when this `kind` of wait usually ends (loadTimes.ts); a wait usually
 * over in a blink draws nothing. Shown after a moment only; with animations off, the whole mark, still.
 * `data-brand-drawing`: the guard leaves its moving parts free (css.ts).
 */
export function LoadingMark({ kind }: { kind: string }) {
  const id = useId().replace(/[^\w-]/g, '')
  // Read once: the wait now running must not change its own pace.
  const [loop] = useState(() => markLoop(expectedWait(kind)))
  const wait = useWait(kind, loop !== null)
  const { viewBox, standing, lying } = LOGO_MARK.loading
  const sleeves = [
    { name: 'lying', outline: lying, shape: LOGO_MARK.master.lying, color: LOGO_MARK.sky },
    { name: 'standing', outline: standing, shape: LOGO_MARK.master.standing, color: 'currentColor' },
  ]
  return (
    <div ref={wait} className="flex flex-1 items-center justify-center">
      {loop !== null && (
        <span role="status" aria-label={tr('Loading')} data-brand="" data-brand-mark="" style={{ '--loading-loop': `${loop}s`, '--loading-wave': `${(WAVE_S * loop) / LOOP_S}s` } as CSSProperties}>
          <svg viewBox={viewBox} className="block h-19.5 w-auto" aria-hidden data-brand-drawing="">
            <defs>
              {sleeves.map((sleeve) => (
                <clipPath key={sleeve.name} id={`${id}${sleeve.name}`}>
                  <path d={sleeve.shape} />
                </clipPath>
              ))}
            </defs>
            <g className="loading-appear">
              <g className="loading-loop">
                {sleeves.map((sleeve) => (
                  <g key={sleeve.name}>
                    <g clipPath={`url(#${id}${sleeve.name})`}>
                      <g className="loading-level">
                        <path className="loading-wave" d={SURFACE} fill={sleeve.color} />
                      </g>
                    </g>
                    <path className={`loading-${sleeve.name}`} d={sleeve.outline} pathLength="1" fill="none" stroke={sleeve.color} strokeWidth="5" strokeLinecap="round" strokeLinejoin="round" />
                  </g>
                ))}
              </g>
            </g>
          </svg>
        </span>
      )}
    </div>
  )
}
