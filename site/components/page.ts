import type { Viewport } from 'next'
import localFont from 'next/font/local'
import og from '@/assets/og.jpg'
import type { Copy } from './content'

/** What every root layout shares, the docs' too: no style sheet comes with it. */
// Served from here (OFL, public/roboto-LICENSE.txt): no font host sees the visitors.
export const roboto = localFont({ src: '../app/fonts/roboto.woff2', weight: '100 900', variable: '--font-roboto', display: 'swap' })

/** What a shared link shows: the app's Songs page (scripts/landing/social.mjs), the same screen as the first chapter's picture. */
export const pictureOf = (c: Copy) => ({ url: og.src, width: og.width, height: og.height, type: 'image/jpeg', alt: c.chapters[0].alt })

export const VIEWPORT: Viewport = {
  colorScheme: 'light dark',
  themeColor: [
    { media: '(prefers-color-scheme: light)', color: '#ffffff' },
    { media: '(prefers-color-scheme: dark)', color: '#131313' },
  ],
}
