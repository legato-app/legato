import { ListPlus, MicrophoneStage, Play, Shuffle } from '@phosphor-icons/react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useMemo, useState } from 'react'
import { notifyError } from '../../app/notifyError'
import { useStore } from '../../app/store'
import { api, type HomeItem, type ListRef, type Shelf } from '../../shared/api'
import { remoteArt } from '../../shared/art'
import { tr } from '../../shared/i18n/i18n'
import type { MenuEntry } from '../../shared/ui/ContextMenu'
import { Cover } from '../../shared/ui/Cover'
import { CardRow, MediaCard, Section } from '../../shared/ui/Section'
import { SourceIcon } from '../../shared/ui/SourceIcon'
import { PlayAll, SongList } from '../home/SongList'
import { trackMenu } from '../menus'
import { playWhenReady } from '../player/playWhenReady'
import { remoteTrack, usePlayer } from '../player/store'

/** Songs shown of a shelf that holds only songs. */
const ROW = 12

/** YouTube Music page of a list (Open in YouTube Music). */
function listUrl(l: ListRef) {
  if (l.type === 'radio') return l.videoId ? `https://music.youtube.com/watch?v=${l.videoId}&list=${l.playlistId}` : `https://music.youtube.com/playlist?list=${l.playlistId}`
  return l.id.startsWith('VL') ? `https://music.youtube.com/playlist?list=${l.id.slice(2)}` : `https://music.youtube.com/browse/${l.id}`
}

/** One shelf of YouTube Music's home (or an artist's page): songs as a list (Quick picks), lists as cards that load their songs first. */
export function YouTubeShelf({ shelf, menu }: { shelf: Shelf; menu?: () => MenuEntry[] }) {
  const play = usePlayer((s) => s.playTracks)
  const enqueue = usePlayer((s) => s.enqueue)
  const go = useStore((s) => s.go)
  const [busy, setBusy] = useState<number | null>(null)
  const songs = useMemo(() => shelf.items.flatMap((it) => (it.track ? [remoteTrack(it.track)] : [])), [shelf])
  const sub = (
    <>
      <SourceIcon source="youtube" size={12} /> {tr('From YouTube Music')}
    </>
  )
  if (songs.length === shelf.items.length)
    return (
      <Section title={shelf.title} sub={sub} menu={menu} action={<PlayAll tracks={songs} />}>
        <SongList tracks={songs.slice(0, ROW)} />
      </Section>
    )
  const load = async (i: number, list: ListRef) => {
    setBusy(i)
    try {
      return (await api.ytmList(list)).map(remoteTrack)
    } catch (e) {
      notifyError(e)
      return []
    } finally {
      setBusy((now) => (now === i ? null : now))
    }
  }
  const playList = (i: number, list: ListRef, shuffle = false) =>
    playWhenReady(load(i, list), (tracks) => {
      usePlayer.setState({ shuffle })
      play(tracks, shuffle ? Math.floor(Math.random() * tracks.length) : 0)
    })
  const card = (it: HomeItem, i: number) => {
    const art = <Cover title={it.title} art={it.art ? [remoteArt(it.art)] : []} size={176} />
    if (it.track) {
      const t = remoteTrack(it.track)
      const at = songs.findIndex((s) => s.id === t.id)
      return <MediaCard key={i} title={it.title} sub={it.subtitle} art={art} onOpen={() => play(songs, at)} onPlay={() => play(songs, at)} menu={() => trackMenu(t, { list: songs, index: at })} />
    }
    const { channel } = it
    if (channel) {
      const open = () => go({ name: 'artist', artist: it.title, channel })
      const face = <Cover artist title={it.title} art={it.art ? [remoteArt(it.art)] : []} size={176} />
      return <MediaCard key={i} round title={it.title} sub={it.subtitle} art={face} onOpen={open} menu={() => [{ label: tr('Go to artist'), icon: <MicrophoneStage size={16} />, onSelect: open }]} />
    }
    const list = it.list!
    const entries = (): MenuEntry[] => [
      { label: tr('Play'), icon: <Play size={16} />, onSelect: () => void playList(i, list) },
      { label: tr('Shuffle play'), icon: <Shuffle size={16} />, onSelect: () => void playList(i, list, true) },
      { label: tr('Add to queue'), icon: <ListPlus size={16} />, onSelect: () => void load(i, list).then((t) => t.length && enqueue(t, false)) },
      '-',
      { label: tr('Open in YouTube Music'), icon: <SourceIcon source="youtube" size={14} />, onSelect: () => void openUrl(listUrl(list)).catch(() => {}) },
    ]
    return <MediaCard key={i} title={it.title} sub={it.subtitle} art={art} busy={busy === i} onOpen={() => void playList(i, list)} onPlay={() => void playList(i, list)} menu={entries} />
  }
  return (
    <Section title={shelf.title} sub={sub} menu={menu}>
      <CardRow>{shelf.items.map(card)}</CardRow>
    </Section>
  )
}
