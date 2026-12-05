import { LOGO_MARK } from '../../ui/src/shared/ui/logoMark'

/**
 * Legato's mark, Tilted. Bare, the standing sleeve in the text's colour: next to the name, up to 32 px (the app's small
 * drawing). `tile`: the app icon on its night square, from its master (the home page).
 */
export function Logo({ className = '', tile = false }: { className?: string; tile?: boolean }) {
  if (tile)
    return (
      <svg viewBox="0 0 256 256" aria-hidden className={className}>
        <rect width="256" height="256" rx="56" fill="#131313" />
        <path fill="#FFFFFF" d="M64.16 53.52c0-2.419.826-4.623 2.297-6.128 1.471-1.505 3.466-2.188 5.546-1.898l36.602 5.108c2.08.29 4.075 1.529 5.546 3.445 1.471 1.915 2.297 4.35 2.297 6.769v76l-52.288-7.296Z" />
        <path fill={LOGO_MARK.sky} d="m184.422 152.381-112.419-15.687c-4.332-.604-7.843 2.989-7.843 8.026v39.52c0 5.037 3.511 9.61 7.843 10.214l112.419 15.687c4.332.604 7.844-2.989 7.844-8.026v-39.52c0-5.037-3.512-9.61-7.844-10.214Z" />
      </svg>
    )
  return (
    <svg viewBox={`0 0 ${LOGO_MARK.small.side} ${LOGO_MARK.small.side}`} aria-hidden className={className}>
      <path d={LOGO_MARK.small.standing} fill="currentColor" />
      <path d={LOGO_MARK.small.lying} fill={LOGO_MARK.sky} />
    </svg>
  )
}
