import { loader } from 'fumadocs-core/source'
import { defineDocs } from 'fumadocs-mdx/macro'
import { SITE } from '@/components/langs'

const docs = defineDocs({ dir: 'content/docs' })

/** The docs' pages (content/docs), under /docs/. */
export const source = loader({ baseUrl: '/docs', source: docs.toFumadocsSource() })

/** A docs page, whole. */
export const docAddress = ({ url }: { url: string }) => `${SITE}${url.slice(1).replace(/\/?$/, '/')}`
