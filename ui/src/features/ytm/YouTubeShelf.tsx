import { useMemo } from 'react'
import { useStore } from '../../app/store'
import type { Shelf } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import type { MenuEntry } from '../../shared/ui/ContextMenu'
import { CardRow, Section } from '../../shared/ui/Section'
import { SourceIcon } from '../../shared/ui/SourceIcon'
import { PlayAll, SongList } from '../home/SongList'
import { remoteTrack } from '../player/store'
import { YouTubeCard } from './YouTubeCard'

/** Songs shown of a shelf that holds only songs. */
const ROW = 12

/** One shelf of YouTube Music's home (or an artist's page): songs as a list (Quick picks), albums and playlists as cards that open their page, their round button playing them. */
export function YouTubeShelf({ shelf, menu }: { shelf: Shelf; menu?: () => MenuEntry[] }) {
  const go = useStore((s) => s.go)
  const songs = useMemo(() => shelf.items.flatMap((it) => (it.track ? [remoteTrack(it.track)] : [])), [shelf])
  // Its whole list, a page of songs. The other links ("More" pages) wait for MoreView.
  const whole = shelf.more?.id.startsWith('VL') ? shelf.more.id : undefined
  const showAll = whole ? () => go({ name: 'ytmList', list: { type: 'browse', id: whole }, title: shelf.title }) : undefined
  const sub = (
    <>
      <SourceIcon source="youtube" size={12} /> {tr('From YouTube Music')}
    </>
  )
  if (songs.length === shelf.items.length)
    return (
      <Section title={shelf.title} sub={sub} menu={menu} onAll={showAll} action={<PlayAll tracks={songs} />}>
        <SongList tracks={songs.slice(0, ROW)} />
      </Section>
    )
  return (
    <Section title={shelf.title} sub={sub} menu={menu} onAll={showAll}>
      <CardRow>
        {shelf.items.map((item, i) => (
          <YouTubeCard key={i} item={item} songs={songs} />
        ))}
      </CardRow>
    </Section>
  )
}
