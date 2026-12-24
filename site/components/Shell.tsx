import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import og from '@/assets/og.jpg'
import { Motion } from './motion'
import { ALTERNATES, COPIES } from './copies'
import { addressOf } from './langs'
import { roboto } from './page'
import { pickSource } from './pick'
import '../app/globals.css'

export { VIEWPORT } from './page'

/** A language's page metadata: its title and line, the others as alternates. */
export function metadataOf(code: string): Metadata {
  const c = COPIES[code]
  return {
    metadataBase: new URL('https://legato-app.github.io'),
    title: c.title,
    description: c.hero.lead,
    alternates: { canonical: addressOf(code), languages: ALTERNATES },
    openGraph: { type: 'website', title: 'Legato', description: c.hero.lead, url: addressOf(code), images: [{ url: og.src, width: og.width, height: og.height }] },
    twitter: { card: 'summary_large_image' },
  }
}

/** The English root sends a visitor to their own language's page before the first paint (`pick`; nothing leaves the browser). */
const toTheirs = (codes: string[]) => `(function(){var t=${pickSource(codes)};if(t!=='en')location.replace(t+'/'+location.search+location.hash)})()`

/** html and body of a language's page (each language is its own root layout: its own html lang). `redirect` off: a page
 *  that exists in English only (a shared playlist's). */
export function Shell({ code, children, redirect = true }: { code: string; children: ReactNode; redirect?: boolean }) {
  const c = COPIES[code]
  return (
    <html lang={c.lang} className={roboto.variable}>
      <body>
        {code === 'en' && redirect && <script dangerouslySetInnerHTML={{ __html: toTheirs(Object.keys(COPIES)) }} />}
        <a href="#main" className="fixed -top-12 left-4 z-30 rounded-full bg-ink px-3.5 py-2 text-on-ink focus:top-4">
          {c.skip}
        </a>
        {/* No script: nothing brings in the sections after the story, which wait for the scroll (motion.tsx), nor plays the story: its first screen stays. */}
        <noscript>
          <style>{'#main > section ~ section [style*="opacity:0"] { opacity: 1 !important; transform: none !important } @media (prefers-reduced-motion: no-preference) { #main > section:first-child { height: 100svh !important } }'}</style>
        </noscript>
        <Motion>{children}</Motion>
      </body>
    </html>
  )
}
