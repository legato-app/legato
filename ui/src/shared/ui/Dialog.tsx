import { X } from '@phosphor-icons/react'
import { useEffect, useLayoutEffect, useRef, type ReactNode } from 'react'
import { RoundButton } from './controls'
import { tr } from '../i18n/i18n'
import { dropFocus } from './dropFocus'
import { holdLayer } from './layers'
import { dropRepeatedPress } from './repeatedPress'

const FOCUSABLE = 'input:not([disabled]), select:not([disabled]), textarea:not([disabled]), button:not([disabled]), [href], [tabindex]:not([tabindex="-1"])'

/** The foot is always in sight: focus on its buttons must not scroll a long question past its first lines. */
const focusOn = (el?: HTMLElement) => el?.focus({ preventScroll: !!el.closest('[data-foot]') })

/**
 * Modal panel: Escape or backdrop click closes. Focus goes in (first field, else first action, Close last), Tab stays
 * inside, focus comes back to where it was on close. wide: 720 px instead of 480 (a grid of cards). The phone: a sheet
 * from the bottom edge, as its menus (ContextMenu), its buttons in thumb's reach.
 */
export function Dialog({ title, kicker, onClose, wide = false, children }: { title: string; kicker?: string; onClose: () => void; wide?: boolean; children: ReactNode }) {
  const box = useRef<HTMLDivElement>(null)
  const close = useRef(onClose)
  useEffect(() => {
    close.current = onClose
  }, [onClose])
  // A field of the box lets go of the focus before the box is removed (dropFocus.ts, WebKitGTK).
  useLayoutEffect(() => dropFocus, [])
  useEffect(() => {
    const back = document.activeElement as HTMLElement | null
    const all = () => [...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? [])]
    const body = all().filter((el) => !el.closest('header'))
    focusOn(body.find((el) => el.matches('input, select, textarea')) ?? body.find((el) => el.matches('[data-default]')) ?? body[0] ?? all()[0])
    const onKey = (e: KeyboardEvent) => {
      // One open inside another (a card's own, in the welcome): the last one takes the keys.
      if ([...document.querySelectorAll('[data-modal]')].at(-1) !== box.current) return
      if (e.key === 'Escape') return close.current()
      if (e.key !== 'Tab') return
      const els = all()
      if (!els.length) return
      const i = els.indexOf(document.activeElement as HTMLElement)
      const next = e.shiftKey ? (i <= 0 ? els.length - 1 : i - 1) : i === els.length - 1 ? 0 : i + 1
      e.preventDefault()
      focusOn(els[next])
    }
    window.addEventListener('keydown', onKey)
    // Opened by a double click: its second half would answer the box, or close it from outside.
    dropRepeatedPress()
    // Android's Back closes the newest one (app/androidBack.ts).
    const leave = holdLayer(() => close.current())
    return () => {
      leave()
      window.removeEventListener('keydown', onKey)
      if (back?.isConnected) back.focus()
      dropRepeatedPress()
    }
  }, [])
  return (
    <div className="fade-in fixed inset-0 z-40 grid place-items-center bg-[var(--shadow)] p-6 phone:place-items-end phone:p-0 phone:pt-10" onClick={onClose}>
      <div ref={box} role="dialog" data-modal aria-modal aria-label={title} onClick={(e) => e.stopPropagation()} className={`dialog-in flex max-h-full w-full ${wide ? 'max-w-180' : 'max-w-120'} flex-col gap-5 overflow-y-auto has-[>[data-foot]]:scroll-pb-40 rounded-xl border border-line bg-panel p-6 shadow-[0_24px_64px_var(--shadow)] phone:max-w-none phone:rounded-b-none phone:rounded-t-2xl phone:border-x-0 phone:border-b-0 phone:px-5 phone:pb-[max(1.5rem,env(safe-area-inset-bottom))]`}>
        <header className="flex items-start justify-between gap-4">
          {/* A file name has no space to break at: it breaks anywhere rather than push Close out of the box. */}
          <div className="flex min-w-0 flex-col gap-1 wrap-anywhere">
            {kicker && <p className="kicker">{kicker}</p>}
            <h2 className="text-xl font-bold tracking-tight">{title}</h2>
          </div>
          <RoundButton label={tr('Close')} kind="plain" size="sm" onClick={onClose}>
            <X size={15} />
          </RoundButton>
        </header>
        {children}
      </div>
    </div>
  )
}

/**
 * The buttons a dialog ends with, its direct child: in a window too low for the whole box they stay in sight, over the
 * box's own bottom padding, while the rest scrolls and fades out above them. The padding around them is painted (a
 * shadow), not covered with negative margins: WebKitGTK counts the box's padding again after such a child, a sideways
 * scrollbar (Dec 2026).
 */
export function DialogFoot({ children, className = 'justify-end gap-2' }: { children: ReactNode; className?: string }) {
  return <div data-foot className={`sticky bottom-0 z-1 flex bg-panel shadow-[-1.5rem_0_var(--panel),1.5rem_0_var(--panel),0_1.5rem_var(--panel),-1.5rem_1.5rem_var(--panel),1.5rem_1.5rem_var(--panel)] after:absolute after:inset-x-0 after:top-full after:h-6 phone:shadow-none phone:after:hidden before:pointer-events-none before:absolute before:inset-x-0 before:bottom-full before:h-5 before:bg-linear-to-t before:from-panel phone:-mx-5 phone:-bottom-[max(1.5rem,env(safe-area-inset-bottom))] phone:-mb-[max(1.5rem,env(safe-area-inset-bottom))] phone:px-5 phone:pb-[max(1.5rem,env(safe-area-inset-bottom))] ${className}`}>{children}</div>
}
