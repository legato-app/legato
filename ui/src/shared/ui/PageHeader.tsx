import { useContext, type MouseEvent, type ReactNode } from 'react'
import { isLow, isPhone, isShort, useLow, usePhone } from '../phone'
import { ART_GAP, BAND_AREAS, bandArtSize, bandTitleRoom } from './bandLayout'
import { EditableTitle } from './EditableTitle'
import { FitTitle } from './FitTitle'
import { PageLayout } from './pageLayout'

interface PageHeaderProps {
  /** The small line over the title: what kind of list it is. */
  kicker?: string
  title: string
  /** The name becomes a button that edits it in place (bands only). */
  onRename?: (name: string) => void
  /** One line of facts under the title. */
  sub?: ReactNode
  /** A legal line under the facts: a theme can't leave it out. */
  notice?: ReactNode
  /** The round play first, then the page's other buttons, rare ones in a ⋯. */
  actions?: ReactNode
  /** How the list is shown (sort, columns), at the band's far end. */
  side?: ReactNode
  /** Makes the header a band: draws the picture at the size the window or the theme gives. */
  art?: (size: number) => ReactNode
  /** The band's colours, from its cover (`useCoverTint`): the panel's until they are known, or without a cover. */
  tint?: Record<string, string>
  /** Drawn faintly behind the band (a playlist's wall of covers). */
  backdrop?: ReactNode
  onContextMenu?: (event: MouseEvent) => void
}

const roomNow = () => bandTitleRoom({ phone: isPhone(), low: isLow(), short: isShort() })

/**
 * Every page's header. With `art` it is the one band of a list (album, playlist, artist, mix, smart playlist, Songs), the
 * pane's full width from its top: the art, then the kind, the whole name, a line of facts and, on the band's foot, the
 * actions and `side`. Without, a title and its actions. A theme's layout (`pages.header`) moves or leaves out the art and
 * the small lines, and puts the actions beside the words.
 */
export function PageHeader({ kicker, title, onRename, sub, notice, actions, side, art, tint, backdrop, onContextMenu }: PageHeaderProps) {
  const choice = useContext(PageLayout).header
  const phone = usePhone()
  const low = useLow()
  const kickerLine = choice?.kicker !== false && kicker && <p className={`kicker short:hidden ${art ? 'truncate' : ''}`}>{kicker}</p>
  const shownSub = choice?.sub !== false && sub
  const subLine = (shownSub || notice) && (
    <div className="text-[0.8125rem] text-ink-2">
      {shownSub}
      {notice}
    </div>
  )
  if (art) {
    const place = choice?.art ?? 'start'
    const beside = choice?.actions === 'beside'
    return (
      // The page's px-6 / pt-5 undone (main pane's edges); a page that scrolls around it gives it the same room. Over the
      // list (z-10): what opens from the band covers it.
      <div className="@container/band relative z-10 -mx-6 -mt-5 mb-3 shrink-0 phone:-mx-4 phone:-mt-3">
        <header data-page-header="art" onContextMenu={onContextMenu} style={tint} className={`relative grid px-6 py-5 transition-colors duration-500 phone:px-4 phone:py-4 short:py-3 ${tint ? 'bg-bg' : 'bg-panel'} ${BAND_AREAS[place].under} ${beside ? BAND_AREAS[place].beside : ''}`}>
          {backdrop && (
            <div aria-hidden className="absolute inset-0 overflow-hidden">
              {backdrop}
            </div>
          )}
          {/* A low screen (a phone on its side) leaves the art out: the songs come first. */}
          {place !== 'none' && (
            <div data-header-art="" className={`relative flex self-end justify-self-start [grid-area:art] phone:self-start [@media(max-height:480px)]:hidden ${ART_GAP[place]}`}>
              {art(bandArtSize({ phone, low }, choice?.artSize))}
            </div>
          )}
          <div className={`relative flex min-w-0 flex-col gap-1.5 [grid-area:words] phone:justify-center ${beside ? '@5xl/band:self-end' : ''}`}>
            {kickerLine}
            <FitTitle level="h1" title={title} floor={18} room={roomNow} className="text-[3.5rem] leading-[1.07] font-black tracking-[-0.015em] phone:text-[1.625rem] low:text-[2.5rem] short:text-[1.75rem]">
              {onRename ? <EditableTitle key={title} name={title} onRename={onRename} /> : title}
            </FitTitle>
            {subLine}
          </div>
          {(actions || side) && (
            <div className={`relative mt-3 flex min-w-0 flex-wrap items-center gap-1 [grid-area:tools] phone:gap-0 ${beside ? '@5xl/band:ms-6 @5xl/band:mt-0 @5xl/band:self-end' : ''}`}>
              {/* One size for the icons, whoever draws the button. */}
              <div className="flex min-w-0 flex-wrap items-center gap-1 phone:gap-0 [&>button:first-child]:me-2 [&>button[aria-label]>svg]:size-5.5">{actions}</div>
              {side && <div className="ms-auto flex shrink-0 items-center gap-1">{side}</div>}
            </div>
          )}
        </header>
      </div>
    )
  }
  return (
    // Actions under the title when both don't fit on a line (Stats' recap and periods in a narrow window, the phone).
    <header data-page-header="plain" onContextMenu={onContextMenu} className={`flex shrink-0 gap-x-6 gap-y-3 pt-1 pb-4 phone:pb-3 ${choice?.actions === 'below' ? 'flex-col items-start' : 'flex-wrap items-end justify-between'}`}>
      <div className="flex min-w-0 flex-col gap-1">
        {kickerLine}
        {/* A page without a band (Albums, Stats…): 40 px, lighter than a band's Display L; the list starts higher. */}
        <h1 className="truncate pb-1 text-[2.5rem] leading-[1.1] font-black tracking-[-0.015em] phone:line-clamp-2 phone:text-[1.75rem] phone:whitespace-normal">{title}</h1>
        {subLine}
      </div>
      {actions && <div className="flex max-w-full shrink-0 flex-wrap items-center gap-2">{actions}</div>}
    </header>
  )
}
