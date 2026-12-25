import type { Merged } from '../../shared/api'
import { tr, trn } from '../../shared/i18n/i18n'

/** What a merge changed, counted in a few words; empty = nothing new. */
export function mergedChanges(m: Merged): string {
  return [
    m.playlists && trn(m.playlists, '{n} playlist', '{n} playlists'),
    m.songs && trn(m.songs, '{n} song', '{n} songs'),
    m.deleted + m.removed && trn(m.deleted + m.removed, '{n} deletion', '{n} deletions'),
    m.plays && trn(m.plays, '{n} listen', '{n} listens'),
    m.edits && trn(m.edits, '{n} Live Editor change', '{n} Live Editor changes'),
    m.settings && trn(m.settings, '{n} setting', '{n} settings'),
  ]
    .filter(Boolean)
    .join(', ')
}

/** A sync asked for, told: what it brought, or `upToDate`. */
export function syncedText(m: Merged, upToDate: string): string {
  return mergedText(m) ?? upToDate
}

/** What another device brought; null = nothing new. */
export function mergedText(m: Merged): string | null {
  const changes = mergedChanges(m)
  return changes ? tr('From your other device: {changes}', { changes }) : null
}

/** The device `name` whose file in the sync folder can't be read (the others still sync). */
export function unreadableText(name: string): string {
  return tr('The sync file of {name} can’t be read: its changes don’t arrive here. Open Legato there, in the same version as here, to write it again.', { name })
}
