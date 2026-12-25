import { ListPlus, MicrophoneStage, Play, Shuffle, VinylRecord } from '@phosphor-icons/react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useState } from 'react'
import { notifyError } from '../../app/notifyError'
import { useStore } from '../../app/store'
import { api, type HomeItem, type LibraryTrack } from '../../shared/api'
import { remoteArt } from '../../shared/art'
import { tr } from '../../shared/i18n/i18n'
import type { MenuEntry } from '../../shared/ui/ContextMenu'
import { Cover } from '../../shared/ui/Cover'
import { MediaCard } from '../../shared/ui/Section'
import { SourceIcon } from '../../shared/ui/SourceIcon'
import { trackMenu } from '../menus'
import { playWhenReady } from '../player/playWhenReady'
import { remoteTrack, usePlayer } from '../player/store'
import { listUrl } from './lists'
import { subscribersText } from './subscribers'

/** The page of an artist, an album or a playlist; none for a song, nor for a radio, made up as it plays. */
export function pageOf({ title, art, list, channel }: HomeItem): (() => void) | undefined {
  const { go } = useStore.getState()
  if (channel) return () => go({ name: 'artist', artist: title, channel })
  if (list?.type === 'browse') return () => go({ name: 'ytmList', list, title, art: art ?? undefined })
}

/** The songs behind it (an artist's: the top ones), asked when it is played. */
export async function songsOf({ list, channel }: HomeItem): Promise<LibraryTrack[]> {
  const tracks = channel ? (await api.ytmChannel(channel))?.songs : list && (await api.ytmList(list))
  return (tracks ?? []).map(remoteTrack)
}

/** The right-click menu of an artist, an album, a playlist or a radio. `load`: its songs, none when they couldn't be read. */
export function itemMenu(item: HomeItem, load = () => songsOf(item).catch((error): LibraryTrack[] => (notifyError(error), []))): MenuEntry[] {
  const open = pageOf(item)
  if (item.channel) return [{ label: tr('Go to artist'), icon: <MicrophoneStage size={16} />, onSelect: open! }]
  return [
    open && { label: tr('Open'), icon: <VinylRecord size={16} />, onSelect: open },
    { label: tr('Play'), icon: <Play size={16} />, onSelect: () => playList(load()) },
    { label: tr('Shuffle play'), icon: <Shuffle size={16} />, onSelect: () => playList(load(), true) },
    { label: tr('Add to queue'), icon: <ListPlus size={16} />, onSelect: () => void load().then((tracks) => tracks.length && usePlayer.getState().enqueue(tracks, false)) },
    '-',
    { label: tr('Open in YouTube Music'), icon: <SourceIcon source="youtube" size={14} />, onSelect: () => void openUrl(listUrl(item.list!)).catch(() => {}) },
  ]
}

const playList = (songs: Promise<LibraryTrack[]>, shuffle = false) => void playWhenReady(songs, (tracks) => usePlayer.getState().playTracks(tracks, shuffle ? Math.floor(Math.random() * tracks.length) : 0, undefined, shuffle))

/** An artist, album, playlist, radio or song of YouTube Music. `songs`: the queue a song plays in; `fill`: MediaCard's; `sub`: its line instead of YouTube Music's, always in English. */
export function YouTubeCard({ item, songs = [], fill, sub = item.subtitle }: { item: HomeItem; songs?: LibraryTrack[]; fill?: boolean; sub?: string }) {
  const play = usePlayer((s) => s.playTracks)
  const [busy, setBusy] = useState(false)
  const art = <Cover artist={!!item.channel} title={item.title} art={item.art ? [remoteArt(item.art)] : []} size={176} />
  const card = { title: item.title, sub, art, fill }
  if (item.track) {
    const t = remoteTrack(item.track)
    const at = songs.findIndex((s) => s.id === t.id)
    return <MediaCard {...card} onOpen={() => play(songs, at)} onPlay={() => play(songs, at)} menu={() => trackMenu(t, { list: songs, index: at })} />
  }
  const open = pageOf(item)
  if (item.channel) return <MediaCard {...card} sub={subscribersText(item.subtitle) ?? sub} round onOpen={open!} menu={() => itemMenu(item)} />
  const load = async () => {
    setBusy(true)
    try {
      return await songsOf(item)
    } catch (e) {
      notifyError(e)
      return []
    } finally {
      setBusy(false)
    }
  }
  return <MediaCard {...card} busy={busy} onOpen={open ?? (() => playList(load()))} onPlay={() => playList(load())} menu={() => itemMenu(item, load)} />
}
