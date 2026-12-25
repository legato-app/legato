import { DotsThreeVertical, Play, SpinnerGap } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { tr } from '../i18n/i18n'
import { onMenu, openMenu, type MenuEntry } from './ContextMenu'
import { RoundButton } from './controls'

/**
 * Titled block of a page (Home, Search): Title L, a line under it, then on the right its actions, Show all and a ⋮ that
 * opens `menu` (a right-click on the head does too). `kicker`: a title that was one before, still reached by a theme's CSS for
 * `.kicker`. docs/design.md.
 */
export function Section({ title, sub, onAll, action, menu, kicker = false, className = '', children }: { title: string; sub?: ReactNode; onAll?: () => void; action?: ReactNode; menu?: () => MenuEntry[]; kicker?: boolean; className?: string; children: ReactNode }) {
  return (
    <section className={`group/section flex flex-col gap-3 ${className}`}>
      <div onContextMenu={menu && onMenu(menu)} className="flex items-end justify-between gap-4">
        <div className="flex min-w-0 flex-col gap-0.5">
          {/* The phone wraps the title and the line under it (two lines at most) instead of cutting them. */}
          <h2 className={`truncate ${kicker ? 'kicker' : ''} block-title phone:line-clamp-2 phone:whitespace-normal`}>{title}</h2>
          {/* Not a flex box: its text would not be cut with an ellipsis (right to left, cut at its beginning). An icon in it sits on the line. */}
          {sub && <p className="truncate text-[0.8125rem] text-ink-2 phone:line-clamp-2 phone:whitespace-normal [&_svg]:inline [&_svg]:align-[-0.125em]">{sub}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-3">
          {/* First in the row: unseen until the pointer or the keyboard comes, it leaves no hole at the line's end. Out of the
              line's height, as the action: titles keep one height and Show all stays on the line under them. */}
          {menu && (
            <RoundButton label={tr('Section options')} kind="plain" size="sm" className="-my-1.5 opacity-0 group-hover/section:opacity-100 focus-visible:opacity-100 group-focus-within/section:opacity-100 pointer-coarse:opacity-100 phone:opacity-100" onClick={(e) => openMenu(e, menu())}>
              <DotsThreeVertical size={16} weight="bold" />
            </RoundButton>
          )}
          {action && <span className="-my-1.5 flex items-center">{action}</span>}
          {onAll && (
            <button onClick={onAll} className="text-sm font-medium text-ink-2 transition-colors hover:text-ink">
              {tr('Show all')}
            </button>
          )}
        </div>
      </div>
      {children}
    </section>
  )
}

/** Cards side by side, scrolled sideways; their padding is the gap, so covers line up with the title. */
export function CardRow({ children }: { children: ReactNode }) {
  return <ul className="stagger -mx-3 -mt-2 flex snap-x overflow-x-auto">{children}</ul>
}

/** Media/Card: cover, title, line under; grey on hover with the sky blue play button on the cover. busy = loading its songs. fill = as wide as its grid's column, not a CardRow's 200 px. */
export function MediaCard({ title, sub, art, round, fill, onOpen, onPlay, menu, busy }: { title: string; sub: string; art: ReactNode; round?: boolean; fill?: boolean; onOpen: () => void; onPlay?: () => void; menu?: () => MenuEntry[]; busy?: boolean }) {
  return (
    <li onContextMenu={menu && onMenu(menu)} className={`group relative flex rounded-lg p-3 transition-colors hover:bg-raised ${fill ? 'min-w-0' : 'w-[200px] shrink-0 snap-start'}`}>
      <button data-result onClick={onOpen} className="flex min-w-0 flex-1 flex-col gap-2.5 text-start">
        <span className={`grid overflow-hidden ${fill ? 'aspect-square w-full *:size-full!' : 'size-[176px]'} ${round ? 'rounded-full' : 'rounded-cover'}`}>{art}</span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-base font-medium">{title}</span>
          <span className="line-clamp-2 text-[0.8125rem] text-ink-3">{sub}</span>
        </span>
      </button>
      {onPlay && (
        // Over the cover's bottom right, whatever the card's width.
        <span className="pointer-events-none absolute inset-x-3 top-3 aspect-square">
          <RoundButton label={tr('Play {title}', { title })} kind="primary" size="md" className={`pointer-events-auto absolute end-2.5 bottom-2.5 shadow-[0_8px_16px_rgb(0_0_0/0.3)] ${busy ? '' : 'translate-y-2 opacity-0 group-hover:translate-y-0 group-hover:opacity-100 focus:translate-y-0 focus:opacity-100'}`} onClick={onPlay}>
            {busy ? <SpinnerGap size={16} className="animate-spin" /> : <Play weight="fill" size={16} />}
          </RoundButton>
        </span>
      )}
    </li>
  )
}
