import { Play, Shuffle } from '@phosphor-icons/react'
import { useEffect, useRef, type ReactNode } from 'react'
import { playlistSongs, useStore } from '../../app/store'
import type { LibraryTrack } from '../../shared/api'
import { remoteArt, trackArt } from '../../shared/art'
import { artistName } from '../../shared/artistName'
import { tr, trn } from '../../shared/i18n/i18n'
import { isPhone } from '../../shared/phone'
import { useTextZoom } from '../../shared/textZoom'
import { onMenu, type MenuEntry } from '../../shared/ui/ContextMenu'
import { RoundButton } from '../../shared/ui/controls'
import { Cover } from '../../shared/ui/Cover'
import { PlaylistCover } from '../library/PlaylistCover'
import { albumMenu, hitMenu, playlistMenu, trackMenu, tracksMenu } from '../menus'
import { playAlbum } from '../library/albumOrder'
import { playWhenReady } from '../player/playWhenReady'
import { shufflePlay } from '../player/shufflePlay'
import { usePlayer } from '../player/store'
import { isAlbum } from '../ytm/lists'
import { itemMenu, pageOf, songsOf } from '../ytm/YouTubeCard'
import { rowOf, songOf, type Found, type Top } from './rank'
import { lineOf } from './results'
import { offerFocus } from './moves'
import { takeFocus } from './searchPage'
import { KeepButton, useAdd } from './SongRow'

/** What a top result shows and does, whatever its kind. */
interface Shown {
  name: string
  line: string
  art: ReactNode
  /** An artist's picture. */
  round?: boolean
  play: () => void
  shuffle?: () => void
  /** Its page; a song has none. */
  open?: () => void
  menu: () => MenuEntry[]
}

/** Drawn as big as it gets, shown at its box's size. */
const ART = 144
const songCount = (n: number) => trn(n, '{n} song', '{n} songs')

/** Your artist's or album's songs, played from here. */
const playing = (tracks: LibraryTrack[]) => ({
  play: () => usePlayer.getState().playTracks(tracks, 0),
  shuffle: () => shufflePlay(tracks),
  menu: () => tracksMenu(tracks),
})

function shownOf(top: Top, playSong: (found: Found) => void, { add, busy }: ReturnType<typeof useAdd>): Shown {
  const { go } = useStore.getState()
  if ('artist' in top) {
    const { artist, tracks, count, cover } = top.artist
    return { ...playing(tracks), name: artistName(artist), line: `${tr('Artist')} · ${songCount(count)}`, round: true, art: <Cover artist title={artist} art={trackArt(cover)} size={ART} />, open: () => go({ name: 'artist', artist }) }
  }
  if ('album' in top) {
    const { album, artist, tracks } = top.album
    return { ...playing(tracks), play: () => playAlbum(tracks), menu: () => albumMenu(tracks), name: album, line: `${tr('Album')} · ${artistName(artist)}`, art: <Cover title={album} art={trackArt(tracks[0])} size={ART} />, open: () => go({ name: 'album', album, artist }) }
  }
  if ('playlist' in top) {
    const { playlist } = top
    return {
      name: playlist.name,
      line: `${tr('Playlist')} · ${songCount(playlist.trackCount)}`,
      art: <PlaylistCover p={playlist} size={ART} big />,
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
      art: <Cover artist={!!item.channel} title={item.title} art={item.art ? [remoteArt(item.art)] : []} size={ART} />,
      round: !!item.channel,
      play: () => void playWhenReady(songsOf(item)),
      open: pageOf(item),
      menu: () => itemMenu(item),
    }
  }
  const { song: found, line } = top
  const song = songOf(found)
  const play = () => playSong(found)
  return {
    name: song.title,
    line: `${line ? tr('“{line}”', { line }) : tr('Song')} · ${artistName(song.artist)}`,
    art: <Cover title={song.album ?? song.title} art={trackArt({ ...song, id: rowOf(found) })} size={ART} />,
    play,
    menu: () => (found.own ? trackMenu(found.own) : hitMenu(found.hit, add, busy, play)),
  }
}

const BOX = 'flex min-w-0 items-center gap-4 rounded-lg bg-raised p-3 pe-4 phone:gap-3 @4xl/results:flex-col @4xl/results:items-stretch @4xl/results:p-5'
const ART_BOX = 'size-18 shrink-0 overflow-hidden phone:size-16 @4xl/results:size-36'

/**
 * The answer: a band over the songs, a card beside them once the page is wide. Its play button takes the focus after a
 * search, so Enter plays it: type, Enter, Enter. `pickButton`: Find this song's, instead of the tick or shuffle.
 */
export function TopResult({ top, onPlay, pickButton }: { top: Top; onPlay: (found: Found) => void; pickButton?: ReactNode }) {
  const song = 'song' in top ? top.song : undefined
  const adding = useAdd(song?.hit)
  const { name, line, art, round, play, shuffle, open, menu } = shownOf(top, onPlay, adding)
  // The answer's name is never cut to one word: a large text gets more lines.
  const large = useTextZoom() >= 1.5
  const box = useRef<HTMLElement>(null)
  useEffect(() => {
    // Once a search, and only when nothing else has it: never taken from a field, a menu or a dialog. A phone has no Enter to offer.
    const waited = takeFocus()
    const play = box.current?.querySelector<HTMLElement>('[data-result]')
    if (waited !== undefined && play && document.activeElement === document.body && !isPhone()) offerFocus(play, waited)
  }, [])
  const beside = song ? (
    <KeepButton found={song} {...adding} size={22} />
  ) : shuffle ? (
    <RoundButton label={tr('Shuffle play')} kind="plain" onClick={shuffle}>
      <Shuffle size={20} />
    </RoundButton>
  ) : (
    <span />
  )
  return (
    <section ref={box} data-top aria-label={tr('Top result')} onContextMenu={onMenu(menu)} onClick={(e) => !(e.target as HTMLElement).closest('button') && (open ?? play)()} className={`${BOX} cursor-default`}>
      <div className={`${ART_BOX} *:size-full! ${round ? 'rounded-full *:rounded-full!' : 'rounded-cover'}`}>{art}</div>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5 @4xl/results:flex-none">
        <h2 title={name} className={`${large ? 'line-clamp-4' : 'line-clamp-2'} text-xl leading-[1.2] font-bold text-balance phone:text-lg @4xl/results:text-[1.75rem] @4xl/results:leading-[1.15]`}>
          {open ? (
            <button onClick={open} className="text-start hover:underline">
              {name}
            </button>
          ) : (
            name
          )}
        </h2>
        <p title={line} className={`text-sm text-ink-2 ${large ? 'line-clamp-3' : 'line' in top ? 'line-clamp-2' : 'truncate'}`}>
          {line}
        </p>
      </div>
      <div className="flex shrink-0 items-center gap-2 phone:gap-1 @4xl/results:mt-auto @4xl/results:justify-between">
        {pickButton || beside}
        <RoundButton data-result label={tr('Play {title}', { title: name })} kind="primary" size="lg" onClick={play}>
          <Play size={22} weight="fill" />
        </RoundButton>
      </div>
    </section>
  )
}

/** Its place, while nobody can tell yet. */
export const WaitingTop = () => (
  <div aria-hidden data-wait className={BOX}>
    <span className={`${ART_BOX} rounded-cover bg-recess/60`} />
    <span className="flex h-13 flex-1 flex-col justify-center gap-2.5">
      <span className="h-4 w-2/5 rounded bg-recess/60" />
      <span className="h-3 w-1/4 rounded bg-recess/60" />
    </span>
  </div>
)
