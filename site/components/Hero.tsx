'use client'

import { Code, Devices, ShieldSlash, Sparkle } from '@phosphor-icons/react'
import type { CSSProperties } from 'react'
import { useCopy } from './copy'
import { DeviceStill } from './DeviceScene'
import { useDownload } from './Download'
import { Logo } from './Logo'

// The band's icons, in `criteria`'s order (Figma « Landing concept »).
const CRITERIA_ICONS = [ShieldSlash, Devices, Sparkle, Code]

/** The hero's nth line to come in (globals.css › rise): a style sheet's animation, so the first screen never waits for the scripts. */
const nth = (order: number) => ({ '--rise': order }) as CSSProperties

/**
 * The hero, as Figma's « Landing concept »: the app icon, the headline, the lead, the visitor's download and the band of
 * what holds on every device. With motion, it stands over the 3D scene the scroll plays (Story.tsx, DeviceMove); without,
 * the scene's still sits in its flow.
 */
export function Hero() {
  const c = useCopy()
  const { href, label, Icon: SystemIcon, note } = useDownload()
  return (
    <div id="top" className="relative flex flex-col items-center gap-[clamp(12px,2.4vh,22px)] px-(--pad) pt-[clamp(32px,6vw,64px)] pb-10 text-center story:h-full story:pt-[calc(78px+min(4vh,48px))] story:pb-[clamp(16px,4vh,40px)]">
      {/* The scene's headphones and shadows reach under the band: they sink into the page there. */}
      <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 hidden h-[16%] bg-linear-to-t from-bg from-45% to-transparent pinned:block" />
      {/* On a short screen the devices take its room: the header holds the logo too. */}
      <div style={nth(0)} className="rise story:[@media(height<660px)]:hidden">
        <Logo tile className="size-[clamp(52px,9vh,96px)] drop-shadow-[0_10px_32px_rgb(124_184_255/0.45)]" />
      </div>
      <h1 className="text-[clamp(40px,min(6.4vw,8.4vh),76px)] leading-[1.08] font-bold tracking-[-0.025em] text-balance">
        {c.hero.lines.map((line, n) => (
          <span key={line}>
            {n > 0 && ' '}
            <span style={nth(n + 1)} className="rise inline-block">
              {line}
            </span>
          </span>
        ))}
      </h1>
      <p style={nth(3)} className="rise max-w-[700px] text-[clamp(16px,min(1.5vw,2.3vh),20px)] leading-[1.4] text-ink-2 text-balance">
        {c.hero.lead}
      </p>
      {/* data-hero-get: the text's last line, the scene's devices stand under it (Story.tsx, useHeroFit). */}
      <div data-hero-get style={nth(4)} className="rise flex flex-col items-center gap-2">
        <a href={href} className="inline-flex items-center gap-2 rounded-full bg-ink px-6 py-3 text-[15px] leading-5 font-semibold text-on-ink transition-transform hover:-translate-y-px motion-reduce:transition-none">
          <SystemIcon size={18} weight="fill" aria-hidden /> {label}
        </a>
        {note && <p className="text-[13px] text-ink-2">{note}</p>}
      </div>
      <div style={nth(5)} className="rise flex w-full justify-center story:hidden">
        <DeviceStill />
      </div>
      <ul data-hero-band style={nth(5)} className="rise relative flex flex-wrap justify-center gap-x-10 gap-y-2.5 text-[15px] font-medium story:mt-auto max-[600px]:grid max-[600px]:grid-cols-2 max-[600px]:gap-x-5 max-[600px]:text-left max-[600px]:text-[13px]">
        {c.hero.criteria.map((criterion, n) => {
          const Icon = CRITERIA_ICONS[n] ?? Sparkle
          return (
            <li key={criterion} className="flex items-center gap-2">
              <Icon aria-hidden size={18} className="shrink-0 text-accent" />
              {criterion}
            </li>
          )
        })}
      </ul>
    </div>
  )
}
