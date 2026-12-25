import type { Icon } from '@phosphor-icons/react'
import { createContext, useContext, type ReactNode, type Ref } from 'react'

const InRows = createContext(false)
/** Drawn as a row of Add music (SourceRows), not as a card of the welcome. */
export const useInRows = () => useContext(InRows)

/** Add music's other ways in, as quiet rows of one list under a small title. */
export function SourceRows({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-sm font-semibold">{title}</h2>
      <div className="flex flex-col divide-y divide-line-soft border-y border-line-soft">
        <InRows value>{children}</InRows>
      </div>
    </section>
  )
}

/**
 * One way to add music: icon, name, what it does, then its controls. A card in the welcome (mt-auto on the controls keeps
 * them low), a row in Add music. `more`: what the way shows besides (folders found, a song being listened to).
 */
export function Card({ ref, icon: Glyph, title, sub, more, className = '', children }: { ref?: Ref<HTMLElement>; icon: Icon; title: string; sub?: ReactNode; more?: ReactNode; className?: string; children: ReactNode }) {
  if (useInRows())
    return (
      <section ref={ref} aria-label={title} className="flex min-h-15 gap-4 px-1 py-2.5">
        <Glyph size={20} className="mt-2.5 shrink-0 text-ink-2" />
        {/* The controls go under the words when the two don't fit on a line. */}
        <div className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4 gap-y-2.5">
          <div className="flex min-w-0 flex-[1_1_12rem] flex-col">
            <h3 className="text-sm font-medium">{title}</h3>
            {sub && <p className="text-xs text-ink-2">{sub}</p>}
          </div>
          <div className="flex max-w-full flex-wrap items-center gap-2">{children}</div>
          {more && <div className="flex basis-full flex-col gap-2.5 pb-1.5 empty:hidden">{more}</div>}
        </div>
      </section>
    )
  return (
    <section ref={ref} aria-label={title} className={`flex flex-col gap-3 rounded-lg border border-line p-4 ${className}`}>
      {/* The icon beside the title, not over it: the welcome's last button stays in sight in a window of the default size. */}
      <div className="flex items-start gap-3">
        <span className="grid size-10 shrink-0 place-items-center rounded-full bg-raised">
          <Glyph size={20} />
        </span>
        <div className="flex min-w-0 flex-col gap-1 pt-0.5">
          <h2 className="text-base font-medium">{title}</h2>
          {sub && <p className="text-[0.8125rem] text-ink-2">{sub}</p>}
        </div>
      </div>
      {more}
      {children}
    </section>
  )
}
