import { createMDX } from 'fumadocs-mdx/next'
import type { NextConfig } from 'next'

// Static export for GitHub Pages: https://legato-app.github.io/legato/ (project page, hence the base path; the repo's name).
const config: NextConfig = {
  output: 'export',
  basePath: process.env.NODE_ENV === 'production' ? '/legato' : '',
  images: { unoptimized: true },
  trailingSlash: true,
  // Each language is its own root layout: none of them can hold the page of a wrong address (app/global-not-found.tsx).
  experimental: { globalNotFound: true },
}

// MDX for the docs: `defineDocs` in lib/source.ts is compiled by the bundler.
export default createMDX()(config)
