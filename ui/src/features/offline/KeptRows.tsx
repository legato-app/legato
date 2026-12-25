import { useEffect, useState } from 'react'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { playlistKey } from '../../shared/api'
import { formatBytes } from '../../shared/format'
import { msg, tr, trn } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { VirtualList } from '../../shared/ui/VirtualList'
import { grownRow, useTextZoom } from '../../shared/textZoom'
import { Row } from '../settings/SettingsRows'
import { readOffline, removeAllCopies, songsToKeep, stopKeeping, useOffline, type KeptTarget } from './offline'

const ENTRY_HEIGHT = 44

/** Settings › General › Storage: what is kept offline, its size, and a way out of each. `bytes`: the copies' folder. */
export function KeptRows({ bytes, onChanged }: { bytes: number | undefined; onChanged: () => void }) {
  const { keptPlaylists, keptAlbums } = useSettings((state) => state.settings)
  const playlists = useStore((state) => state.playlists)
  const status = useOffline((state) => state.status)
  const [busy, setBusy] = useState(false)
  const entryHeight = grownRow(ENTRY_HEIGHT, useTextZoom())
  useEffect(() => void readOffline().catch(() => {}), [])
  const sizes = new Map(status?.kept.map((song) => [song.item, song.bytes]))
  const entry = (target: KeptTarget, name: string) => {
    const items = [...new Set(songsToKeep(target).map((track) => track.ids.server!))]
    return { target, name, songs: items.length, bytes: items.reduce((total, item) => total + (sizes.get(item) ?? 0), 0) }
  }
  const entries = [
    ...keptPlaylists.flatMap((key) => {
      const playlist = playlists.find((p) => playlistKey(p) === key)
      return playlist ? [entry({ playlist: key }, playlist.name)] : []
    }),
    ...keptAlbums.map((album) => entry(album, album.album)),
  ]
  const removeAll = async () => {
    setBusy(true)
    await removeAllCopies().catch((error) => useStore.setState({ error: String(error) }))
    setBusy(false)
    onChanged()
  }
  return (
    <>
      <Row label={msg('Kept offline')} sub={tr('Songs from your music server copied to this device, to play without it')}>
        <span className="flex shrink-0 items-center gap-3">
          <span className="text-xs text-ink-2 tabular-nums">{bytes == null ? '…' : formatBytes(bytes)}</span>
          <Button variant="ghost" disabled={busy || (!bytes && !keptPlaylists.length && !keptAlbums.length)} onClick={() => void removeAll()}>
            {tr('Remove all')}
          </Button>
        </span>
      </Row>
      <Row setting="keepOverMobileData" label={msg('Copy over mobile data')} sub={tr('Songs kept offline are copied on Wi-Fi only, unless this is on')} toggle />
      {entries.length > 0 && (
        <div className="flex flex-col px-4 pb-2" style={{ height: Math.min(entries.length, 6) * entryHeight + 8 }}>
          <VirtualList items={entries} rowHeight={ENTRY_HEIGHT}>
            {(kept) => (
              <div role="listitem" className="flex h-full items-center gap-3 text-sm">
                <span className="min-w-0 flex-1 truncate">{kept.name}</span>
                <span className="shrink-0 text-xs text-ink-3 tabular-nums">
                  {trn(kept.songs, '{n} song', '{n} songs')} · {formatBytes(kept.bytes)}
                </span>
                <Button variant="ghost" aria-label={tr('Remove {name}', { name: kept.name })} onClick={() => stopKeeping(kept.target)}>
                  {tr('Remove')}
                </Button>
              </div>
            )}
          </VirtualList>
        </div>
      )}
    </>
  )
}
