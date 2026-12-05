import { LOGO_MARK } from './logoMark'

/** Legato's mark, bare. `oneColor`: both sleeves in the text's colour, for a ground the sky blue would fade into.
 *  Otherwise it is marked `data-brand-mark`: its standing sleeve stays the ink's colour through a theme's CSS. */
export function Logo({ oneColor = false }: { oneColor?: boolean }) {
  return (
    <svg viewBox={`0 0 ${LOGO_MARK.small.side} ${LOGO_MARK.small.side}`} className="size-5.5 shrink-0" aria-hidden data-brand-mark={oneColor ? undefined : ''}>
      <path d={LOGO_MARK.small.standing} fill="currentColor" />
      <path d={LOGO_MARK.small.lying} fill={oneColor ? 'currentColor' : LOGO_MARK.sky} />
    </svg>
  )
}
