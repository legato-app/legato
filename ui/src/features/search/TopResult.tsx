import { FolderSimple, Play, Shuffle } from '@phosphor-icons/react'
import type { ReactNode } from 'react'
import { playlistSongs, useStore } from '../../app/store'
import type { LibraryTrack } from '../../shared/api'
import { remoteArt, trackArt } from '../../shared/art'
import { artistName } from '../../shared/artistName'
import { tr, trn } from '../../shared/i18n/i18n'
import { onMenu, type MenuEntry } from '../../shared/ui/ContextMenu'
import { RoundButton } from '../../shared/ui/controls'
import { Cover } from '../../shared/ui/Cover'
import { Section } from '../../shared/ui/Section'
import { PlaylistCover } from '../library/PlaylistCover'
import { hitMenu, playlistMenu, trackMenu, tracksMenu } from '../menus'
import { playWhenReady } from '../player/playWhenReady'
import { shufflePlay } from '../player/shufflePlay'
import { usePlayer } from '../player/store'
import { isAlbum } from '../ytm/lists'
import { itemMenu, pageOf, songsOf } from '../ytm/YouTubeCard'
import { rowOf, songOf, type Found, type Top } from './rank'
import { lineOf } from './results'
import { addHit } from './searchPage'

/** What a top result shows and does, whatever its kind. */
interface Shown {
  name: string
  line: string
  art: ReactNode
  yours: boolean
  play: () => void
  shuffle?: () => void
  /** Its page; a song has none. */
  open?: () => void
  menu: () => MenuEntry[]
}

const ART = 96
const songCount = (n: number) => trn(n, '{n} song', '{n} songs')

/** Your artist's or album's songs, played from here. */
const playing = (tracks: LibraryTrack[]) => ({
  yours: true,
  play: () => usePlayer.getState().playTracks(tracks, 0),
  shuffle: () => shufflePlay(tracks),
  menu: () => tracksMenu(tracks),
})

function shownOf(top: Top, playSong: (found: Found) => void): Shown {
  const { go } = useStore.getState()
  if ('artist' in top) {
    const { artist, tracks, count, cover } = top.artist
    return { ...playing(tracks), name: artistName(artist), line: `${tr('Artist')} · ${songCount(count)}`, art: <Cover artist title={artist} art={trackArt(cover)} size={ART} className="rounded-full!" />, open: () => go({ name: 'artist', artist }) }
  }
  if ('album' in top) {
    const { album, artist, tracks } = top.album
    return { ...playing(tracks), name: album, line: `${tr('Album')} · ${artistName(artist)}`, art: <Cover title={album} art={trackArt(tracks[0])} size={ART} />, open: () => go({ name: 'album', album, artist }) }
  }
  if ('playlist' in top) {
    const { playlist } = top
    return {
      name: playlist.name,
      line: `${tr('Playlist')} · ${songCount(playlist.trackCount)}`,
      art: <PlaylistCover p={playlist} size={ART} big />,
      yours: true,
      play: () => void playWhenReady(playlistSongs(playlist.id)),
      shuffle: () => void playWhenReady(playlistSongs(playlist.id), shufflePlay),
      open: () => go({ name: 'playlist', id: playlist.id }),
      menu: () => playlistMenu(playlist),
    }
  }
  if ('item' in top) {
    const { item } = top
    const kind = item.channel ? tr('Artist') : item.list && isAlbum(item.list) ? tr('Album') : tr('Playlist')
    return {
      name: item.title,
      line: [kind, lineOf(item)].filter(Boolean).join(' · '),
      art: <Cover artist={!!item.channel} title={item.title} art={item.art ? [remoteArt(item.art)] : []} size={ART} className={item.channel ? 'rounded-full!' : ''} />,
      yours: false,
      play: () => void playWhenReady(songsOf(item)),
      open: pageOf(item),
      menu: () => itemMenu(item),
    }
  }
  const { song: found, line } = top
  const song = songOf(found)
  const id = rowOf(found)
  const play = () => playSong(found)
  return {
    name: song.title,
    line: `${line ? tr('“{line}”', { line }) : tr('Song')} · ${artistName(song.artist)}`,
    art: <Cover title={song.album ?? song.title} art={trackArt({ ...song, id })} size={ART} />,
    yours: !!id,
    play,
    menu: () => (found.own ? trackMenu(found.own) : hitMenu(found.hit, () => void addHit(found.hit), false, play)),
  }
}

/** The answer: cover, name, what it is, play. `waits`: its place kept, empty, while YouTube Music may still name another. */
export function TopResult({ top, onPlay, waits }: { top: Top; onPlay: (found: Found) => void; waits: boolean }) {
  const { name, line, art, yours, play, shuffle, open, menu } = shownOf(top, onPlay)
  const display = 'truncate text-start text-[2rem] leading-[2.375rem] font-bold tracking-[-0.01em] phone:text-xl phone:leading-7'
  return (
    <Section title={tr('Top result')} className="w-[300px] shrink-0 phone:w-full">
      {/* The phone: one row (cover, name, play), not a third of the screen. */}
      <div aria-busy={waits} onContextMenu={waits ? undefined : onMenu(menu)} className={`flex flex-col gap-3.5 rounded-lg bg-raised p-5 phone:grid phone:grid-cols-[auto_minmax(0,1fr)_auto] phone:items-center phone:gap-3 phone:p-3 phone:*:first:size-16! ${waits ? '*:invisible' : ''}`}>
        {art}
        <div className="flex min-w-0 flex-col gap-1">
          {open ? (
            <button onClick={open} className={`${display} hover:underline`}>
              {name}
            </button>
          ) : (
            <p className={display}>{name}</p>
          )}
          <p className="truncate text-sm text-ink-2">{line}</p>
        </div>
        <div className="flex items-center gap-2">
          {yours && (
            <span className="flex items-center gap-2 text-xs font-medium text-ink-2 phone:sr-only">
              <FolderSimple size={16} /> {tr('In your library')}
            </span>
          )}
          <span className="ms-auto flex items-center gap-2">
            {shuffle && (
              <RoundButton label={tr('Shuffle play')} onClick={shuffle}>
                <Shuffle size={16} />
              </RoundButton>
            )}
            <RoundButton label={tr('Play {title}', { title: name })} kind="primary" size="lg" onClick={play}>
              <Play size={22} weight="fill" />
            </RoundButton>
          </span>
        </div>
      </div>
    </Section>
  )
}
