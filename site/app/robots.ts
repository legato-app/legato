import type { MetadataRoute } from 'next'
import { SITE } from '@/components/langs'

export const dynamic = 'force-static'

// Search engines read robots.txt at the root of a host only: this one, in /legato/, counts once the site has a domain of
// its own. Until then the sitemap is given to them by hand (Google's and Bing's consoles).
export default function robots(): MetadataRoute.Robots {
  return { rules: { userAgent: '*', allow: '/' }, sitemap: `${SITE}sitemap.xml` }
}
