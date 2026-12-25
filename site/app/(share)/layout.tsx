import type { Metadata } from 'next'
import type { ReactNode } from 'react'
import { en } from '@/components/content'
import { pictureOf } from '@/components/page'
import { Shell, VIEWPORT } from '@/components/Shell'

// A shared playlist's page: its own root layout, so the English root's send-off to the visitor's language never runs
// here (there is no /l/ under a language). Not for search engines: the page is empty without a link's fragment.
const title = 'A playlist shared with Legato'
export const metadata: Metadata = {
  metadataBase: new URL('https://legato-app.github.io'),
  title,
  robots: { index: false },
  openGraph: { type: 'website', title, images: pictureOf(en) },
  twitter: { card: 'summary_large_image' },
}
export const viewport = VIEWPORT

export default function ShareLayout({ children }: { children: ReactNode }) {
  return (
    <Shell code="en" redirect={false}>
      {children}
    </Shell>
  )
}
