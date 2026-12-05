import { LOGO_MARK } from './logoMark'

/** Legato's app icon: the L on the playback blue. */
export function Logo() {
  return (
    <svg viewBox={`0 0 ${LOGO_MARK.side} ${LOGO_MARK.side}`} className="size-5.5 shrink-0" aria-hidden>
      <rect width={LOGO_MARK.side} height={LOGO_MARK.side} rx={LOGO_MARK.radius} fill={LOGO_MARK.blue} />
      <path d={LOGO_MARK.path} fill={LOGO_MARK.ink} />
    </svg>
  )
}
