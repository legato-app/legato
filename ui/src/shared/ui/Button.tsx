import type { ButtonHTMLAttributes } from 'react'
import { TOUCH } from './controls'

const variants = {
  primary: 'border border-transparent bg-ink text-bg font-semibold hover:opacity-85',
  accent: 'glow border border-transparent bg-accent text-on-accent font-semibold hover:brightness-110',
  ghost: 'border border-edge text-ink hover:bg-raised',
  link: 'text-ink font-semibold underline-offset-4 hover:underline px-0! py-0!',
}

export type ButtonVariant = keyof typeof variants
type Props = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant }

/**
 * Text pill, for actions that need words (Connect, Apply). Playback uses RoundButton. 40 px high whatever its kind (every
 * kind has a border); `py-1.5!` 36, `py-1!` 32 in a toolbar or a row.
 * A smaller text needs its `!` too (`text-xs!`).
 */
export function Button({ variant = 'primary', className = '', ...props }: Props) {
  return <button type="button" className={`relative inline-flex ${TOUCH} items-center justify-center gap-2 rounded-full px-4 py-2 text-[0.8125rem] leading-[22px] transition disabled:pointer-events-none disabled:opacity-40 ${variants[variant]} ${className}`} {...props} />
}
