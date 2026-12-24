'use client'

import { List, Translate } from '@phosphor-icons/react'
import { useMotionValueEvent, useScroll } from 'motion/react'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { GITHUB } from './content'
import { useCopy, useLangs } from './copy'
import { LANGS, pageOf, rootOf } from './langs'
import { useDownload } from './Download'
import { Logo } from './Logo'
import { Brand } from './Sections'
import { siGithub } from 'simple-icons'
import { SAVED } from './pick'

/** The page's code among LANGS ('pt' for pt-BR, 'zh' for zh-Hans). */
const codeOf = (lang: string) => lang.split('-')[0]

/** A language picked here wins over the browser's at the next visit of the root (`pick`). */
const save = (code: string) => {
  try {
    localStorage.setItem(SAVED, code)
  } catch {
    // Storage blocked: the browser's languages decide.
  }
}

/** A button that drops a panel under it: the browser's own, so it opens before any script; Escape, a click elsewhere or a link in it closes it. */
function Drop({ label, button, className = '', children }: { label: string; button: ReactNode; className?: string; children: ReactNode }) {
  const details = useRef<HTMLDetailsElement>(null)
  useEffect(() => {
    const close = () => details.current?.removeAttribute('open')
    const onClick = (event: MouseEvent) => {
      const at = event.target as Element
      if (!details.current?.contains(at) || at.closest('a')) close()
    }
    const onKey = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || !details.current?.open) return
      if (details.current.contains(document.activeElement)) details.current.querySelector('summary')?.focus()
      close()
    }
    addEventListener('click', onClick)
    addEventListener('keydown', onKey)
    return () => {
      removeEventListener('click', onClick)
      removeEventListener('keydown', onKey)
    }
  }, [])
  return (
    // Tab out closes it. No new focus is a click (Safari focuses no link): the listener above has it.
    <details ref={details} onBlur={({ currentTarget, relatedTarget }) => relatedTarget && !currentTarget.contains(relatedTarget) && currentTarget.removeAttribute('open')} className={`relative ${className}`}>
      <summary aria-label={label} title={label} className="flex h-9 min-w-9 cursor-pointer list-none items-center justify-center gap-1.5 rounded-full text-sm font-medium text-ink-2 transition-colors hover:text-ink [&::-webkit-details-marker]:hidden">
        {button}
      </summary>
      <div className="absolute right-0 mt-3 max-h-[70vh] w-56 overflow-y-auto overscroll-contain rounded-xl border border-line bg-bg p-1.5 shadow-lg">{children}</div>
    </details>
  )
}

const entry = 'block rounded-lg px-3 py-2 text-sm text-ink-2 hover:bg-panel hover:text-ink aria-[current=page]:font-medium aria-[current=page]:text-ink'

/** On the page at first; a solid bar once the page scrolls under it. */
export function Header({ base = '' }: { base?: string }) {
  const c = useCopy()
  const { scrollY } = useScroll()
  const [solid, setSolid] = useState(false)
  useMotionValueEvent(scrollY, 'change', (y) => setSolid(y > 16))
  const { href } = useDownload(base)
  const here = codeOf(c.lang)
  const langs = useLangs()
  const links = [
    [c.nav.why, `${base}#why`],
    [c.nav.features, `${base}#features`],
    [c.nav.privacy, `${base}#privacy`],
    [c.nav.faq, `${base}#faq`],
    [c.nav.docs, base ? './' : `${rootOf(c.lang)}docs/`],
  ]
  const icon = 'hidden size-9 place-items-center rounded-full text-ink-2 transition-colors hover:bg-panel hover:text-ink sm:grid'
  // Every language's page, by its own name.
  const languages = (
    <ul>
      {LANGS.filter((l) => langs.includes(l.code)).map((l) => (
        <li key={l.code}>
          <a href={base + pageOf(here, l.code)} onClick={() => save(l.code)} hrefLang={l.code} lang={l.code} aria-current={l.code === here ? 'page' : undefined} className={entry}>
            {l.name}
          </a>
        </li>
      ))}
    </ul>
  )
  return (
    <header id="site-header" className={`sticky top-0 z-20 border-b transition-[background-color,border-color,transform] duration-200 ${solid ? 'border-line-soft bg-bg/85 backdrop-blur-xl' : 'border-transparent'}`}>
      <div className="mx-auto flex h-[78px] max-w-[1440px] items-center justify-between gap-6 px-(--pad)">
        <a href={`${base}#top`} aria-label={c.nav.top} className="flex items-center gap-2.5 text-[28px] leading-none font-black tracking-[-0.02em]">
          <Logo className="size-8" />
          Legato
        </a>
        <nav aria-label={c.nav.sections} className="flex items-center gap-2 sm:gap-3">
          {links.map(([label, to]) => (
            // Longer words than English's: the links wait for a wider window.
            <a key={to} href={to} className={`mr-4 hidden text-sm font-medium whitespace-nowrap text-ink-2 transition-colors hover:text-ink ${here === 'en' ? 'lg:inline' : 'xl:inline'}`}>
              {label}
            </a>
          ))}
          <a href={GITHUB} aria-label="GitHub" title="GitHub" className={icon}>
            <Brand path={siGithub.path} />
          </a>
          {/* A phone's header has no room for it: its menu holds the languages too. */}
          <Drop
            label={c.nav.language}
            className="max-sm:hidden"
            button={
              <>
                <Translate size={18} aria-hidden />
                <span className="uppercase">{here}</span>
              </>
            }
          >
            {languages}
          </Drop>
          {/* Quiet while the hero's own button is on screen, the page's main button once it has gone. */}
          <a href={href} className={`rounded-full border px-[18px] py-2 text-sm leading-5 font-medium whitespace-nowrap transition-colors duration-200 ${solid || base ? 'border-ink bg-ink text-on-ink' : 'border-line hover:border-ink'}`}>
            {c.nav.download}
          </a>
          <Drop label={c.nav.sections} className={here === 'en' ? 'lg:hidden' : 'xl:hidden'} button={<List size={22} aria-hidden />}>
            <ul>
              {links.map(([label, to]) => (
                <li key={to}>
                  <a href={to} className={entry}>
                    {label}
                  </a>
                </li>
              ))}
            </ul>
            <div className="mt-1.5 border-t border-line pt-1.5 sm:hidden">
              <p className="flex items-center gap-2 px-3 py-2 text-[13px] text-ink-2">
                <Translate size={16} aria-hidden /> {c.nav.language}
              </p>
              {languages}
            </div>
          </Drop>
        </nav>
      </div>
    </header>
  )
}
