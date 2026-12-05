import { useMemo } from 'react'
import { create } from 'zustand'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, type LibraryTrack, type OfflineStatus } from '../../shared/api'
import { reportError } from '../../shared/diag'
import { formatBytes } from '../../shared/format'
import { tr, trn } from '../../shared/i18n/i18n'
import type { KeptAlbum, Settings } from '../../shared/theme/theme'
import { ask } from '../../shared/ui/Ask'
import { albumKey } from '../library/filter'
import { albumSongsToKeep, offlineSender, playlistSongsToKeep, wantedItems } from './wanted'

/** Keep offline: the app's side of it. Which playlists and albums are kept is a setting of this device; Rust copies the
 *  songs of the list sent to it (`offline.rs`). */
export type KeptTarget = { playlist: number } | KeptAlbum

/** How the copying stands, and the server items that have a copy. */
export const useOffline = create<{ status: OfflineStatus | null; copies: Set<string> }>(() => ({ status: null, copies: new Set() }))

let poll: ReturnType<typeof setTimeout> | undefined

/** Read again every 2 s while songs are being copied, every 10 s while waiting for Wi-Fi. */
export async function readOffline() {
  clearTimeout(poll)
  const status = await api.offlineStatus()
  useOffline.setState({ status, copies: new Set(status.kept.map((song) => song.item)) })
  if (status.running) poll = setTimeout(() => void readOffline().catch(() => {}), status.waiting ? 10_000 : 2000)
}

const loaded = () => useSettings.getState().read && useStore.getState().libraryRead

/** A kept playlist that left the library is forgotten: SQLite may give its id to the next playlist made, which nobody
 *  asked to keep. */
function forgetGonePlaylists() {
  const { settings, update } = useSettings.getState()
  const known = new Set(useStore.getState().raw.playlists.map((playlist) => playlist.id))
  const still = settings.keptPlaylists.filter((id) => known.has(id))
  if (still.length < settings.keptPlaylists.length) update({ keptPlaylists: still })
}

const send = offlineSender({
  loaded,
  wanted: () => {
    const { tracks, orders } = useStore.getState()
    const { keptPlaylists, keptAlbums } = useSettings.getState().settings
    return wantedItems(tracks, orders, keptPlaylists, keptAlbums)
  },
  mobileData: () => useSettings.getState().settings.keepOverMobileData,
  send: (items, mobileData) => api.offlineSync(items, mobileData).then(readOffline),
})

const sync = () => {
  if (loaded()) forgetGonePlaylists()
  void send().catch((error) => reportError('library', error, 'The songs to keep offline were not sent'))
}

/** After the first screen: the list goes now, and again when the library or what is kept changes. */
export async function startOffline(): Promise<() => void> {
  let later: ReturnType<typeof setTimeout> | undefined
  const soon = () => {
    clearTimeout(later)
    later = setTimeout(sync, 2000)
  }
  const offs = [
    useStore.subscribe((state, before) => void ((state.tracks !== before.tracks || state.orders !== before.orders) && soon())),
    useSettings.subscribe((state, before) => void ((state.settings.keptPlaylists !== before.settings.keptPlaylists || state.settings.keptAlbums !== before.settings.keptAlbums || state.settings.keepOverMobileData !== before.settings.keepOverMobileData) && soon())),
  ]
  sync()
  return () => {
    clearTimeout(later)
    clearTimeout(poll)
    offs.forEach((off) => off())
  }
}

const sameAlbum = (one: KeptAlbum, other: KeptAlbum) => albumKey(one.album, one.artist) === albumKey(other.album, other.artist)

export const isKept = (settings: Settings, target: KeptTarget) => ('playlist' in target ? settings.keptPlaylists.includes(target.playlist) : settings.keptAlbums.some((album) => sameAlbum(album, target)))

function songsOf(tracks: LibraryTrack[], orders: Record<number, number[]>, target: KeptTarget) {
  return 'playlist' in target ? playlistSongsToKeep(new Map(tracks.map((track) => [track.id, track])), orders[target.playlist]) : albumSongsToKeep(tracks, target)
}

/** The songs of a playlist or an album that can be kept, followed as the library changes. */
export function useSongsToKeep(target: KeptTarget) {
  const tracks = useStore((state) => state.tracks)
  const orders = useStore((state) => state.orders)
  const [playlist, album, artist] = 'playlist' in target ? [target.playlist, '', ''] : [0, target.album, target.artist]
  return useMemo(() => songsOf(tracks, orders, playlist ? { playlist } : { album, artist }), [tracks, orders, playlist, album, artist])
}

/** The songs to keep now (a menu being built). */
export const songsToKeep = (target: KeptTarget) => songsOf(useStore.getState().tracks, useStore.getState().orders, target)

function setKept(target: KeptTarget, kept: boolean) {
  const { settings, update } = useSettings.getState()
  if ('playlist' in target) {
    const others = settings.keptPlaylists.filter((id) => id !== target.playlist)
    update({ keptPlaylists: kept ? [...others, target.playlist] : others })
  } else {
    const others = settings.keptAlbums.filter((album) => !sameAlbum(album, target))
    update({ keptAlbums: kept ? [...others, { album: target.album, artist: target.artist }] : others })
  }
}

export const stopKeeping = (target: KeptTarget) => setKept(target, false)

/** The size is asked first: what it takes, and what is free here. */
async function keep(target: KeptTarget, name: string) {
  const items = songsToKeep(target).map((track) => track.ids.server!)
  const estimate = await api.offlineEstimate(items)
  // No server of theirs is signed in.
  if (!estimate.songs) throw new Error('Your music server isn’t signed in')
  const size = !estimate.unknown ? formatBytes(estimate.bytes) : estimate.bytes ? tr('at least {size}', { size: formatBytes(estimate.bytes) }) : tr('size unknown')
  const body = [trn(estimate.songs, '{n} song', '{n} songs'), size, tr('{size} free on this device', { size: formatBytes(estimate.free) })].join(' · ')
  if (await ask({ title: tr('Keep “{name}” offline?', { name }), body, ok: tr('Keep offline') })) setKept(target, true)
}

export function toggleKeep(target: KeptTarget, name: string) {
  if (isKept(useSettings.getState().settings, target)) stopKeeping(target)
  else void keep(target, name).catch((error) => useStore.getState().notify(String(error), { kind: 'error' }))
}

/** Settings › General › Storage: nothing kept any more, every copy gone. */
export async function removeAllCopies() {
  useSettings.getState().update({ keptPlaylists: [], keptAlbums: [] })
  await api.clearStorage('offline')
  await readOffline()
}
