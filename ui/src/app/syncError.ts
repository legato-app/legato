import { explain } from '../shared/errors'
import { tr } from '../shared/i18n/i18n'
import { sourceLabel } from '../shared/ui/SourceIcon'
import type { Source } from '../shared/api'

/** One line of a sync's report ("youtube \"Road trip\": …", crates/core sync.rs, src-tauri sources.rs) in plain words: what it is about, then why. */
export function syncError(line: string): string {
  const [, about, list, why] = /^(youtube|spotify|apple|server|Music server|Liked Music)(?: "([^]*)")?: ([^]*)$/.exec(line) ?? []
  if (!about) return explain(line).text
  const name = about in sourceLabel ? sourceLabel[about as Source] : about === 'Music server' ? sourceLabel.server : 'Liked Music'
  return `${tr(name)}${list ? ` “${list}”` : ''}: ${explain(why).text}`
}
