import type { View } from './store'

/** Pages that say something true before the library's first read: it isn't what they show. */
const WITHOUT_LIBRARY = new Set<View['name']>(['add', 'addons', 'settings', 'search', 'radio', 'podcasts', 'ytmList', 'ytmMore', 'explore', 'ytmLibrary'])

/**
 * Whether the page waits for the library: before its first read an empty one would be drawn ("Your library is empty").
 * `over`: the launch's reads ended, failed ones included, so no page stays waiting.
 */
export const waitsForLibrary = (page: View['name'], read: boolean, over: boolean) => !read && !over && !WITHOUT_LIBRARY.has(page)
