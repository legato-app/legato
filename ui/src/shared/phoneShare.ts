import type { Bridge } from './bridge'

/** Android's side of links (`Links.kt`, the app's own page only); none on a PC and in the demo. */
export const linksBridge = () => (globalThis as unknown as { LegatoLinks?: Bridge }).LegatoLinks
