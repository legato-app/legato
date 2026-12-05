import { ArrowCircleDown, CheckCircle } from '@phosphor-icons/react'
import { useSettings } from '../../app/settings'
import type { LibraryTrack } from '../../shared/api'
import { explain } from '../../shared/errors'
import { formatCount } from '../../shared/format'
import { tr } from '../../shared/i18n/i18n'
import type { MenuEntry } from '../../shared/ui/ContextMenu'
import { RoundButton } from '../../shared/ui/controls'
import { isKept, songsToKeep, toggleKeep, useOffline, useSongsToKeep, type KeptTarget } from './offline'

/** A playlist's or an album's Keep offline switch: only where there is something to copy, or it is already kept. */
export function KeepButton({ target, name }: { target: KeptTarget; name: string }) {
  const kept = useSettings((state) => isKept(state.settings, target))
  const songs = useSongsToKeep(target)
  if (!songs.length && !kept) return null
  return (
    <RoundButton label={kept ? tr('Kept offline') : tr('Keep offline')} aria-pressed={kept} kind="plain" onClick={() => toggleKeep(target, name)}>
      {kept ? <CheckCircle size={19} weight="fill" /> : <ArrowCircleDown size={19} />}
    </RoundButton>
  )
}

/** The same switch in a right-click menu. */
export function keepItem(target: KeptTarget, name: string): MenuEntry | false {
  const kept = isKept(useSettings.getState().settings, target)
  if (!kept && !songsToKeep(target).length) return false
  return { id: 'keepOffline', label: kept ? tr('Remove offline copies') : tr('Keep offline'), icon: kept ? <CheckCircle size={16} /> : <ArrowCircleDown size={16} />, onSelect: () => toggleKeep(target, name) }
}

/** Under a kept page's title: how many songs have their copy, and why the others don't. */
export function KeptProgress({ target }: { target: KeptTarget }) {
  const kept = useSettings((state) => isKept(state.settings, target))
  const songs = useSongsToKeep(target)
  const copies = useOffline((state) => state.copies)
  const stopped = useOffline((state) => state.status?.stopped)
  const waiting = useOffline((state) => state.status?.waiting)
  if (!kept || !songs.length) return null
  const items = new Set(songs.map((track: LibraryTrack) => track.ids.server!))
  const done = [...items].filter((item) => copies.has(item)).length
  return (
    <span role="status" className="text-xs text-ink-3">
      {tr('{kept} of {n} kept offline', { kept: formatCount(done), n: formatCount(items.size) })}
      {done < items.size && (waiting ? <> · {tr('Waiting for Wi-Fi')}</> : stopped && <> · {explain(stopped).text}</>)}
    </span>
  )
}

/** A row's mark: this song has its copy on this device. */
export function KeptMark({ item }: { item?: string }) {
  const kept = useOffline((state) => !!item && state.copies.has(item))
  if (!kept) return null
  return (
    <span role="img" aria-label={tr('Kept offline')} title={tr('Kept offline')} className="inline-flex shrink-0 text-ink-3">
      <ArrowCircleDown size={13} weight="fill" />
    </span>
  )
}
