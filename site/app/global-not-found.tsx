import type { Metadata } from 'next'
import { COPIES } from '@/components/copies'
import { addressOf } from '@/components/langs'
import { Logo } from '@/components/Logo'
import { roboto } from '@/components/page'
import { pickSource } from '@/components/pick'
import './globals.css'

// A title for every language: the tab's would come back in English once React wakes up.
export const metadata: Metadata = { title: '404 · Legato' }
export { VIEWPORT as viewport } from '@/components/page'

// One file for every wrong address: it holds each language, English shown first (all there is without scripts). The
// address's language wins (/fr/…), then the visitor's.
const inTheirs = (codes: string[]) =>
  `(function(){var c=${JSON.stringify(codes)},t=location.pathname.split('/').filter(function(p){return c.indexOf(p)>=0})[0]||${pickSource(codes)},` +
  `e=document.getElementById('en'),b=document.getElementById(t);e.hidden=true;b.hidden=false;document.documentElement.lang=b.lang})()`

const other = 'rounded-full border border-line px-6 py-3 transition-colors hover:border-ink'

/** GitHub Pages' 404.html, at any depth of the site: its links are whole addresses. */
export default function NotFound() {
  return (
    // The script below sets the language before React wakes up.
    <html lang="en" className={roboto.variable} suppressHydrationWarning>
      <body className="flex min-h-svh flex-col">
        <header className="mx-auto flex h-[78px] w-full max-w-[1440px] shrink-0 items-center px-(--pad)">
          <a href={addressOf('en')} data-brand className="flex items-center gap-2.5 text-[28px] leading-none font-black tracking-[-0.02em]">
            <Logo className="size-8" />
            Legato
          </a>
        </header>
        <main className="mx-auto flex w-full max-w-[1440px] grow flex-col justify-center px-(--pad) pt-8 pb-[78px]">
          <p aria-hidden className="mb-6 text-[clamp(96px,17vw,240px)] leading-[0.8] font-black tracking-[-0.05em] tabular-nums">
            404
          </p>
          {Object.entries(COPIES).map(([code, { lang, nav, notFound }]) => (
            <div key={code} id={code} lang={lang} hidden={code !== 'en'} suppressHydrationWarning>
              <h1 className="text-[clamp(30px,3.4vw,46px)] leading-[1.05] font-black tracking-[-0.025em] text-balance">{notFound.title}</h1>
              <p className="mt-4 max-w-[560px] text-[clamp(15px,1.2vw,17px)] leading-relaxed text-ink-2">{notFound.text}</p>
              <p className="mt-8 flex flex-wrap gap-3 text-[15px] font-semibold">
                <a href={addressOf(code)} className="rounded-full border border-ink bg-ink px-6 py-3 text-on-ink">
                  {notFound.home}
                </a>
                <a href={`${addressOf(code)}#start`} className={other}>
                  {nav.download}
                </a>
                <a href={`${addressOf('en')}docs/`} className={other}>
                  {nav.docs}
                </a>
              </p>
            </div>
          ))}
        </main>
        <script dangerouslySetInnerHTML={{ __html: inTheirs(Object.keys(COPIES)) }} />
      </body>
    </html>
  )
}
