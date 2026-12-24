import { MagnifyingGlass, type Icon } from '@phosphor-icons/react'
import type { InputHTMLAttributes, ReactNode } from 'react'

/**
 * The look of a text box or a drop-down (`input`, `select`): 36 px, 44 on the phone, on a page, a card or in a dialog. A `textarea` adds
 * `h-auto! py-2`. A class and not a component: each caller keeps its own element, type and handlers. No
 * `outline-none`: the keyboard's ring (styles.css) is what shows the focus.
 */
export const FIELD = 'h-9 min-w-0 rounded-md border border-edge bg-bg px-3 text-[0.8125rem] text-ink placeholder:text-ink-3 focus:border-ink aria-invalid:border-danger phone:h-11'

/**
 * A field that searches or opens an address: a pill as high as a Button, its icon first. `large`: a page's main field
 * (Add music). `children`: after the text, a button in it.
 */
export function SearchField({ icon: Glyph = MagnifyingGlass, large = false, className = '', children, ...input }: InputHTMLAttributes<HTMLInputElement> & { icon?: Icon; large?: boolean; children?: ReactNode }) {
  return (
    <label className={`flex min-w-0 items-center rounded-full border border-edge bg-bg outline-offset-2 outline-ink transition-colors focus-within:border-ink has-[input:focus-visible]:outline-2 ${large ? 'h-14 gap-3 ps-5 pe-2' : 'h-10 gap-2.5 px-4 phone:h-11'} ${className}`}>
      <Glyph size={large ? 22 : 16} className="shrink-0 text-ink-3" />
      <input {...input} className={`min-w-0 flex-1 bg-transparent text-ellipsis outline-none placeholder:text-ink-3 ${large ? 'text-base' : 'text-[0.8125rem]'}`} />
      {children}
    </label>
  )
}
