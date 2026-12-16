import { tr } from '../../shared/i18n/i18n'
import { phoneApp } from '../../shared/platform'
import { exportifySteps, type ExportifyPicture } from '../sources/guides'

/**
 * Exportify's way, one picture a step. Our own schematics with no word in them, never a screenshot of Exportify's or
 * Spotify's page: theme colors only (no accent, that is playback's), nothing to click.
 */
export function ExportifyGuide() {
  return (
    <ol className="grid w-full grid-cols-2 gap-3">
      {exportifySteps.map((step, index) => (
        <li key={step.picture} className="flex flex-col gap-1">
          <Picture picture={step.picture} />
          <p className="text-xs text-ink-3">
            {index + 1}. {tr((phoneApp && step.phoneText) || step.text)}
          </p>
        </li>
      ))}
    </ol>
  )
}

/** The step drawn in a phone's screen, or in a computer's window: Exportify's in front of Legato's, Legato's alone at the end. */
function Picture({ picture }: { picture: ExportifyPicture }) {
  const content = <Content picture={picture} />
  return (
    // A phone's frame is narrow: its own box only, or two columns at 375 px leave it a third of its column.
    <svg viewBox={phoneApp ? '44 0 72 100' : '0 0 160 100'} aria-hidden="true" data-frame={phoneApp ? 'phone' : 'desktop'} className="w-full">
      {phoneApp ? (
        <>
          <rect x="50" y="2" width="60" height="96" rx="9" className="fill-raised stroke-ink-3" />
          <line x1="72" y1="92" x2="88" y2="92" strokeWidth="2" strokeLinecap="round" className="stroke-ink-4" />
          <g transform="translate(54 33) scale(0.52)">{content}</g>
        </>
      ) : picture === 'pick' ? (
        <g transform="translate(23 8)">
          <rect x="2" y="2" width="110" height="80" rx="6" className="fill-panel stroke-line" />
          <g transform="translate(7 10)">{content}</g>
        </g>
      ) : (
        <>
          <rect x="2" y="2" width="110" height="80" rx="6" className="fill-panel stroke-line" />
          <rect x="40" y="14" width="116" height="82" rx="6" className="fill-raised stroke-ink-3" />
          <line x1="40" y1="24" x2="156" y2="24" className="stroke-line" />
          <circle cx="148" cy="19" r="2" className="fill-ink-4" />
          <circle cx="141" cy="19" r="2" className="fill-ink-4" />
          <g transform="translate(46 27)">{content}</g>
        </>
      )}
    </svg>
  )
}

/** What a step shows, in a box of 100 × 64. */
function Content({ picture }: { picture: ExportifyPicture }) {
  switch (picture) {
    // A page with one big button.
    case 'open':
      return (
        <>
          <rect x="8" y="6" width="56" height="5" rx="2" className="fill-ink-4" />
          <rect x="8" y="15" width="80" height="3" rx="1.5" className="fill-line" />
          <rect x="8" y="21" width="70" height="3" rx="1.5" className="fill-line" />
          <rect x="26" y="36" width="48" height="14" rx="7" className="fill-ink" />
        </>
      )
    // Two fields and a button.
    case 'signIn':
      return (
        <>
          <circle cx="50" cy="9" r="5" className="fill-ink-4" />
          <rect x="18" y="20" width="64" height="9" rx="3" className="fill-none stroke-ink-3" />
          <rect x="18" y="33" width="64" height="9" rx="3" className="fill-none stroke-ink-3" />
          <rect x="18" y="48" width="64" height="10" rx="5" className="fill-ink" />
        </>
      )
    // What is asked, line by line, then yes or no.
    case 'accept':
      return (
        <>
          <rect x="10" y="6" width="50" height="5" rx="2" className="fill-ink-4" />
          <path d="M12 20 l3 3 l6 -6" strokeWidth="2" className="fill-none stroke-ink-3" />
          <rect x="26" y="18" width="60" height="3" rx="1.5" className="fill-line" />
          <path d="M12 31 l3 3 l6 -6" strokeWidth="2" className="fill-none stroke-ink-3" />
          <rect x="26" y="29" width="52" height="3" rx="1.5" className="fill-line" />
          <rect x="54" y="46" width="36" height="11" rx="5.5" className="fill-ink" />
          <rect x="12" y="46" width="36" height="11" rx="5.5" className="fill-none stroke-line" />
        </>
      )
    // The lists. A phone ticks them and imports; on a computer they all come in, nothing left to press.
    case 'pick':
      return (
        <>
          <rect x="8" y="6" width="7" height="7" rx="1.5" className="fill-ink" />
          <rect x="8" y="18" width="7" height="7" rx="1.5" className="fill-ink" />
          <rect x="8" y="30" width="7" height="7" rx="1.5" className={phoneApp ? 'fill-none stroke-ink-3' : 'fill-ink'} />
          <rect x="20" y="8" width="54" height="3" rx="1.5" className="fill-line" />
          <rect x="20" y="20" width="46" height="3" rx="1.5" className="fill-line" />
          <rect x="20" y="32" width="58" height="3" rx="1.5" className="fill-line" />
          {phoneApp && <rect x="58" y="47" width="34" height="11" rx="5.5" className="fill-ink" />}
        </>
      )
  }
}
