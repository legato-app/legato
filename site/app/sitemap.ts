import type { MetadataRoute } from 'next'
import { ALTERNATES, COPIES } from '@/components/copies'
import { addressOf } from '@/components/langs'
import { docAddress, source } from '@/lib/source'

export const dynamic = 'force-static'

/** Every page there is to find: the home page in each language, the docs. Not /l/ nor the 404, which ask not to be. */
export default function sitemap(): MetadataRoute.Sitemap {
  return [
    ...Object.keys(COPIES).map((code) => ({ url: addressOf(code), alternates: { languages: ALTERNATES } })),
    ...source.getPages().map((page) => ({ url: docAddress(page) })),
  ]
}
