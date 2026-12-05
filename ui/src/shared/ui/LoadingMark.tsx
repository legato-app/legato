import { useId, type CSSProperties } from 'react'
import { tr } from '../i18n/i18n'
import { LOGO_MARK } from './logoMark'

/** One whole loop, and one wave sliding by: the two to tune by eye (the owner: lively). Keyframes in styles.css. */
const LOOP_S = 2.2
const WAVE_S = 0.9

/** A surface of 40-long humps and dips (period 80, 7 high), wide enough to slide one period under the mark. */
const SURFACE = `M-80 0q20 -14 40 0${' t40 0'.repeat(8)}V240H-80Z`

/**
 * The mark drawing itself while a page loads: each sleeve's outline grows from the middle of its bottom edge, a liquid
 * rises inside it, over and over. Shown after a moment only, so a quick load flashes nothing; with animations off, the
 * whole mark, still. `data-brand-drawing`: the guard leaves its moving parts free (css.ts).
 */
export function LoadingMark() {
  const id = useId().replace(/[^\w-]/g, '')
  const { viewBox, standing, lying } = LOGO_MARK.loading
  const sleeves = [
    { name: 'lying', outline: lying, shape: LOGO_MARK.master.lying, color: LOGO_MARK.sky },
    { name: 'standing', outline: standing, shape: LOGO_MARK.master.standing, color: 'currentColor' },
  ]
  return (
    <div className="flex flex-1 items-center justify-center">
      <span role="status" aria-label={tr('Loading')} data-brand="" data-brand-mark="" style={{ '--loading-loop': `${LOOP_S}s`, '--loading-wave': `${WAVE_S}s` } as CSSProperties}>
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
    </div>
  )
}
