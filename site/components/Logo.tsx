import { LOGO_MARK } from '../../ui/src/shared/ui/logoMark'

/**
 * Legato's mark, Tilted. Bare, the standing sleeve in the text's colour: next to the name, up to 32 px (the app's small
 * drawing). `tile`: the app icon on its night square, from its master (the home page).
 */
export function Logo({ className = '', tile = false }: { className?: string; tile?: boolean }) {
  if (tile) {
    const { side, corner, night, standing, lying } = LOGO_MARK.tile
    return (
      <svg viewBox={`0 0 ${side} ${side}`} aria-hidden className={className}>
        <rect width={side} height={side} rx={corner} fill={night} />
        <path fill="#FFFFFF" d={standing} />
        <path fill={LOGO_MARK.sky} d={lying} />
      </svg>
    )
  }
  return (
    <svg viewBox={`0 0 ${LOGO_MARK.small.side} ${LOGO_MARK.small.side}`} aria-hidden className={className}>
      <path d={LOGO_MARK.small.standing} fill="currentColor" />
      <path d={LOGO_MARK.small.lying} fill={LOGO_MARK.sky} />
    </svg>
  )
}
