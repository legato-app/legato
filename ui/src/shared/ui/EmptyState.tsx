import type { Icon } from '@phosphor-icons/react'
import type { ReactNode } from 'react'

/**
 * Nothing to show yet, or no answer: an icon, a short `title`, a line saying what fills the place, then what to do
 * (`children`, one Button). Centred where the content would be; the page hides its table's header and its filters.
 */
export function EmptyState({ icon: Glyph, title, text, children }: { icon: Icon; title?: ReactNode; text?: ReactNode; children?: ReactNode }) {
  return (
    <div className="mx-auto flex max-w-md flex-col items-center gap-3 px-4 py-14 text-center text-pretty">
      <Glyph size={32} className="text-ink-3" aria-hidden />
      {(title || text) && (
        <div className="flex flex-col gap-1">
          {title && <p className="text-base font-medium">{title}</p>}
          {text && <p className="text-[0.8125rem] text-ink-2">{text}</p>}
        </div>
      )}
      {children}
    </div>
  )
}
