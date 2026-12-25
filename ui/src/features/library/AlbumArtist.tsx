import { Clock, DotsThree, DotsThreeVertical, Heart, MicrophoneStage, Play, Plus, Radio } from '@phosphor-icons/react'
import { ArrangePart } from '../../app/ArrangePart'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { waitFailed } from '../../shared/loadTimes'
import { CaretLeft } from '../../shared/ui/directional'
import { PlayingMark } from '../player/PlayingMark'
import { artistName } from '../../shared/artistName'
import { useShallow } from 'zustand/react/shallow'
import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useStore } from '../../app/store'
import { usePhone } from '../../shared/phone'
import { api, type AlbumInfo, type LibraryTrack, type ListRef, type Source, type Track, type YtmArtist } from '../../shared/api'
import { firstArt, remoteArt, trackArt } from '../../shared/art'
import { useCoverTint } from '../player/coverTint'
import { fold, formatCount, formatDuration, region } from '../../shared/format'
import { tr, trn } from '../../shared/i18n/i18n'
import { pop } from '../../shared/motion'
import { onMenu, openMenu, type MenuEntry } from '../../shared/ui/ContextMenu'
import { LedChip, RoundButton } from '../../shared/ui/controls'
import { Cover } from '../../shared/ui/Cover'
import { PageHeader } from '../../shared/ui/PageHeader'
import { CardRow, MediaCard } from '../../shared/ui/Section'
import { SourceIcon, sourceLabel } from '../../shared/ui/SourceIcon'
import { PageBoundary } from '../../app/PageBoundary'
import { YouTubeShelf } from '../../app/pages'
import { albumMenu, neverArtistItem, trackMenu, tracksMenu } from '../menus'
import { KeepButton, keepItem, KeptMark, KeptProgress } from '../offline/KeepOffline'
import { toggleLike, useLikedIds } from '../player/like'
import { startRadioFrom } from '../player/radio'
import { inFull, playWhenReady } from '../player/playWhenReady'
import { canPlay, remoteTrack, usePlayer } from '../player/store'
import { AddToPlaylist } from './AddToPlaylist'
import { ArtistAbout } from './ArtistAbout'
import { byPlace, placedRows, playAlbum, useAlbumPlaces } from './albumOrder'
import { albumRows } from './albumPage'
import { discography } from './discography'
import { albumKey, albumKeyOf, groupAlbums, primaryArtist, type AlbumGroup } from './filter'
import { photoOf, useArtistPicture } from './artistPicture'
import { ArtistLinks } from './ArtistLinks'
import { HiddenExplicit } from './HiddenVideos'
import { useExplicit } from './useExplicit'
import { isFollowed } from './followed'
import { AccountToggle } from '../ytm/AccountToggle'
import { NoAnswer, useAnswer } from '../ytm/answer'
import { subscribersText } from '../ytm/subscribers'
import { EmptyState } from '../../shared/ui/EmptyState'
import { usePageParts } from '../../shared/ui/usePageParts'
import { PlayAll, ShuffleRound, totalTime } from './LibraryView'
import { TrackTable } from './TrackTable'
import { notifyError } from '../../app/notifyError'

/** Titled block (Title L) with an optional link on the right (Show all's look). */
function Section({ title, side, children }: { title: ReactNode; side?: ReactNode; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3">
      <div className="flex items-end justify-between gap-4">
        <h2 className="flex items-center gap-4 text-[1.375rem] leading-tight font-bold">{title}</h2>
        {side}
      </div>
      {children}
    </section>
  )
}

function SideLink({ label, onClick }: { label: string; onClick: () => void }) {
  return (
    <button onClick={onClick} className="text-sm font-medium text-ink-2 transition-colors hover:text-ink">
      {label}
    </button>
  )
}

/**
 * A page with a band (PageHeader): from the pane's edges (-mx-6 -mt-5), one scroll for the band and what follows. The padding
 * is the inner box's: on the scroller, WebKitGTK counts it again after the band that covers it, a sideways scrollbar (Dec 2026).
 */
const BandPage = ({ children }: { children: ReactNode }) => (
  <div className="relative -mx-6 -mt-5 min-h-0 flex-1 overflow-y-auto phone:-mx-4 phone:-mt-3">
    <div className="flex min-h-full flex-col px-6 pt-5 pb-8 phone:px-4 phone:pt-3">{children}</div>
  </div>
)

/** Album card (Media/Card): a click opens the album, its play button plays it. */
function AlbumCard({ a, sub }: { a: AlbumGroup; sub: string }) {
  const go = useStore((s) => s.go)
  return <MediaCard title={a.album} sub={sub} art={<Cover title={a.album} art={firstArt(a.tracks)} size={176} />} onOpen={() => go({ name: 'album', album: a.album, artist: a.artist })} onPlay={() => playAlbum(a.tracks)} menu={() => albumMenu(a.tracks, [keepItem(a, a.album)])} />
}

// Album page columns, TrackTable's look (docs/design.md): #, title, artist, sources, plays, heart, time. The phone keeps
// #, title, a liked song's heart, time and the menu (PHONE_GRID: the others left the title no room), a finger's row height, and a tap plays.
const ALBUM_GRID = { gridTemplateColumns: '32px minmax(0,2fr) minmax(0,1fr) 76px 52px 32px 52px' }
const PHONE_GRID = 'phone:h-12 phone:gap-2 phone:px-0 phone:grid-cols-[minmax(24px,max-content)_minmax(0,1fr)]! phone:grid-flow-col phone:auto-cols-max'
const SOURCES: Source[] = ['spotify', 'youtube', 'apple', 'server', 'local']

function AlbumHead() {
  return (
    <div role="row" className="mb-1 grid h-9 items-center gap-4 border-b border-line px-2 text-xs text-ink-3 phone:hidden" style={ALBUM_GRID}>
      <span className="text-end">#</span>
      <span>{tr('Title')}</span>
      <span>{tr('Artist')}</span>
      <span>{tr('Sources')}</span>
      <span className="text-end">{tr('Plays')}</span>
      <span />
      <span className="flex justify-end" title={tr('Duration')}>
        <Clock size={14} />
      </span>
    </div>
  )
}

/** The phone's way to a song's menu, as in the other lists (TrackTable). */
function RowMenu({ list, i }: { list: LibraryTrack[]; i: number }) {
  return (
    <RoundButton label={tr('More')} kind="plain" size="md" onClick={(e) => (e.stopPropagation(), openMenu(e, trackMenu(list[i], { list, index: i })))}>
      <DotsThreeVertical size={18} weight="bold" />
    </RoundButton>
  )
}

/** A song of the album you have: track number or the playing mark (hovered: play), title, artist, sources, plays, heart, time. */
function AlbumRow({ list, i, number }: { list: LibraryTrack[]; i: number; number?: number }) {
  const t = list[i]
  const play = usePlayer((s) => s.playTracks)
  const on = usePlayer((s) => s.now?.trackId === t.id)
  const plays = useStore((s) => s.stats[t.id]?.[0])
  const liked = useLikedIds().has(t.id)
  const playable = canPlay(t)
  const phone = usePhone()
  return (
    <li onContextMenu={onMenu(() => trackMenu(t, { list, index: i }))} onClick={() => phone && playable && play(list, i)} onDoubleClick={() => playable && play(list, i)} className={`group grid h-10 items-center gap-4 rounded-md px-2 hover:bg-raised ${PHONE_GRID}`} style={ALBUM_GRID}>
      <span className="flex justify-end text-[0.8125rem] text-ink-3 tabular-nums">
        <span className={playable ? 'group-hover:hidden group-focus-within:hidden' : ''}>
          {on ? (
            <PlayingMark />
          ) : (
            (number ?? i + 1)
          )}
        </span>
        {playable && (
          <RoundButton label={tr('Play {title}', { title: t.title })} kind="plain" size="xs" className="absolute -my-1 -me-1.5 sr-only text-ink! group-hover:not-sr-only group-hover:grid group-focus-within:not-sr-only group-focus-within:grid" onClick={() => play(list, i)}>
            <Play weight="fill" size={12} />
          </RoundButton>
        )}
      </span>
      <span className="flex min-w-0 items-center gap-2 text-sm font-medium">
        <span className="truncate">{t.title}</span>
        <KeptMark item={t.ids.server} />
      </span>
      <span className="truncate text-sm text-ink-2 phone:hidden">{artistName(t.artist)}</span>
      <span className="flex items-center gap-2 text-ink-3 phone:hidden">
        {SOURCES.filter((s) => t.ids[s]).map((s) => (
          <SourceIcon key={s} source={s} size={13} />
        ))}
      </span>
      <span className="text-end text-xs text-ink-3 tabular-nums phone:hidden">{plays ? formatCount(plays) : ''}</span>
      {/* No hover on the phone: an unliked heart stays out of a finger's way (the menu likes it). */}
      <RoundButton label={liked ? tr('Remove from Liked Music') : tr('Add to Liked Music')} aria-pressed={liked} kind="plain" size="xs" className={liked ? 'text-ink!' : 'opacity-0 group-hover:opacity-100 focus:opacity-100 phone:hidden'} onClick={(e) => (e.stopPropagation(), void toggleLike(t), pop(e.currentTarget))}>
        <Heart size={15} weight={liked ? 'fill' : 'regular'} />
      </RoundButton>
      <span className="text-end text-[0.8125rem] text-ink-2 tabular-nums">{formatDuration(t.durationMs)}</span>
      {phone && <RowMenu list={list} i={i} />}
    </li>
  )
}

/** One song row: number (or the song playing; hovered: play), title, what else, duration. */
function SongRow({ list, i, cover, extra, sub, number }: { list: LibraryTrack[]; i: number; cover?: boolean; extra?: ReactNode; sub?: string; number?: number }) {
  const t = list[i]
  const play = usePlayer((s) => s.playTracks)
  const on = usePlayer((s) => s.now?.trackId === t.id)
  const playable = canPlay(t)
  const phone = usePhone()
  return (
    <li onContextMenu={onMenu(() => trackMenu(t, { list, index: i }))} onClick={() => phone && playable && play(list, i)} onDoubleClick={() => playable && play(list, i)} className="group flex min-h-13 items-center gap-4 rounded-md px-3 hover:bg-raised phone:gap-3 phone:px-0">
      <span className="flex min-w-6 shrink-0 justify-end text-xs text-ink-3 tabular-nums">
        <span className={playable ? 'group-hover:hidden group-focus-within:hidden' : ''}>{on ? <PlayingMark /> : (number ?? i + 1)}</span>
        {playable && (
          <button aria-label={tr('Play {title}', { title: t.title })} onClick={() => play(list, i)} className="sr-only text-ink group-hover:not-sr-only group-focus-within:not-sr-only">
            <Play size={13} weight="fill" />
          </button>
        )}
      </span>
      {cover && <Cover title={t.album ?? t.title} art={trackArt(t)} size={40} />}
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-[0.8125rem] font-semibold">{t.title}</span>
        {sub && <span className="truncate text-xs text-ink-2">{sub}</span>}
      </span>
      {extra}
      <span className="w-12 shrink-0 text-end text-xs text-ink-3 tabular-nums">{formatDuration(t.durationMs)}</span>
      {phone && <RowMenu list={list} i={i} />}
    </li>
  )
}

/** A song of the album you don't have: dimmed, plays its full version (found on YouTube), one click adds it. */
function MissingRow({ track, number }: { track: Track; number: number }) {
  const [busy, setBusy] = useState(false)
  const play = () => playWhenReady(inFull(track).then((song) => [song]))
  const add = async () => {
    setBusy(true)
    try {
      await api.addTrack(await api.resolveTrack(track).catch(() => track))
      await useStore.getState().refreshChanged()
    } catch (e) {
      notifyError(e)
    } finally {
      setBusy(false)
    }
  }
  const phone = usePhone()
  return (
    <li onClick={() => phone && void play()} onDoubleClick={() => void play()} className={`group grid h-10 items-center gap-4 rounded-md px-2 text-ink-3 hover:bg-raised ${PHONE_GRID}`} style={ALBUM_GRID}>
      <span className="flex justify-end text-[0.8125rem] tabular-nums">
        <span className="group-hover:hidden group-focus-within:hidden">{number}</span>
        <RoundButton label={tr('Play {title}', { title: track.title })} kind="plain" size="xs" className="absolute -my-1 -me-1.5 sr-only text-ink! group-hover:not-sr-only group-hover:grid group-focus-within:not-sr-only group-focus-within:grid" onClick={() => void play()}>
          <Play weight="fill" size={12} />
        </RoundButton>
      </span>
      <span className="truncate text-sm font-medium">{track.title}</span>
      <span className="truncate text-sm phone:hidden">{artistName(track.artist)}</span>
      <span className="col-span-2 truncate text-xs phone:hidden">{tr('Not in your library')}</span>
      <RoundButton label={tr('Add {title}', { title: track.title })} kind="plain" size="xs" disabled={busy} className="phone:order-last phone:size-10!" onClick={(e) => (e.stopPropagation(), void add())}>
        <Plus size={14} />
      </RoundButton>
      <span className="text-end text-[0.8125rem] tabular-nums">{formatDuration(track.durationMs)}</span>
    </li>
  )
}

/** Catalog details of an album (year, every song): asked again when your songs of it change. */
function useAlbumInfo(album: string, artist: string, ids: number[]) {
  const [info, setInfo] = useState<AlbumInfo | null>(null)
  const key = ids.join(',')
  useEffect(() => {
    let live = true
    api.albumInfo(artist, album, ids, region()).then((i) => live && setInfo(i), () => live && setInfo(null))
    return () => void (live = false)
  }, [album, artist, key]) // key = ids
  return info
}

/** An album read as an album: its songs by track number (the mockup's table), then more by the artist. */
export function AlbumView({ album, artist }: { album: string; artist: string }) {
  const { tracks: every, go } = useStore(useShallow(({ tracks, go }) => ({ tracks, go })))
  const clean = useExplicit(every)
  const tracks = clean.kept
  const mine = useMemo(() => tracks.filter((t) => albumKeyOf(t) === albumKey(album, artist)), [tracks, album, artist])
  const places = useAlbumPlaces(mine)
  const shown = useMemo(() => byPlace(mine, places ?? new Map()), [mine, places])
  const hiddenHere = useMemo(() => clean.hidden.filter((t) => albumKeyOf(t) === albumKey(album, artist)), [clean, album, artist])
  const more = useMemo(() => groupAlbums(tracks.filter((t) => fold(primaryArtist(t.artist)) === fold(artist) && !(t.album && fold(t.album) === fold(album)))).slice(0, 6), [tracks, album, artist])
  const toArtist = () => go({ name: 'artist', artist })
  // Asked for before the files are read: in the album's order all the same.
  const menu = () => (places ? tracksMenu : albumMenu)(ordered, [keepItem({ album, artist }, album), '-', { id: 'goToArtist', label: tr('Go to artist'), icon: <MicrophoneStage size={16} />, onSelect: toArtist }])
  const info = useAlbumInfo(album, artist, mine.map((t) => t.id))
  // The catalog's list, else the files' own numbers.
  const page = useMemo(() => (info?.slots.length ? albumRows(info, shown) : placedRows(shown, places ?? new Map())), [info, shown, places])
  const missing = page ? page.rows.filter((r) => 'missing' in r).length : 0
  const ordered = page?.ordered ?? shown
  // Where its songs come from (the mockup's line under the title).
  const from = SOURCES.filter((s) => shown.some((t) => t.ids[s]))
  const tint = useCoverTint(firstArt(shown)[0])
  const parts = usePageParts('album')
  const blocks: Record<string, ReactNode> = {
    tracks: (
      <>
        <AlbumHead />
        <HiddenExplicit tracks={hiddenHere} />
        {!places ? null : page ? (
          <>
            <ul className="flex flex-col">
              {page.rows.map((r, k) => (
                <Fragment key={k}>
                  {page.discs > 1 && (k === 0 || page.rows[k - 1].disc !== r.disc) && <li className="kicker group-title px-2 pt-4 pb-1">{tr('Disc {n}', { n: r.disc })}</li>}
                  {'mine' in r ? <AlbumRow list={ordered} i={ordered.indexOf(r.mine)} number={r.number} /> : <MissingRow track={r.missing} number={r.number} />}
                </Fragment>
              ))}
            </ul>
            {page.extras.length > 0 && (
              <div className="pt-6">
                <h2 className="kicker group-title px-2 pb-1">{tr('Also in your library')}</h2>
                <ul className="flex flex-col">
                  {page.extras.map((t) => (
                    <AlbumRow key={t.id} list={ordered} i={ordered.indexOf(t)} />
                  ))}
                </ul>
              </div>
            )}
          </>
        ) : (
          <ul className="flex flex-col">
            {shown.map((t, i) => (
              <AlbumRow key={t.id} list={shown} i={i} />
            ))}
          </ul>
        )}
      </>
    ),
    more: more.length > 0 && (
      // Moved above the songs, its room goes under it.
      <div className={parts[0] === 'more' ? 'pb-6' : 'pt-9'}>
        <Section title={tr('More by {artist}', { artist: artistName(artist) })} side={<SideLink label={tr('Go to artist')} onClick={toArtist} />}>
          <CardRow>
            {more.map((a) => (
              <AlbumCard key={a.album} a={a} sub={trn(a.tracks.length, '{n} song', '{n} songs')} />
            ))}
          </CardRow>
        </Section>
      </div>
    ),
  }
  return (
    <BandPage>
      <PageHeader
        onContextMenu={onMenu(menu)}
        art={(size) => <Cover title={album} art={firstArt(shown)} size={size} eager className="border-0" />}
        tint={tint}
        kicker={tr('Album')}
        title={album}
        sub={
          <span className="flex flex-col gap-1.5">
            <span className="flex min-w-0 items-center gap-1.5 phone:flex-wrap phone:gap-y-0.5">
              {/* The dot stays with the name: never first on a phone's second line. */}
              <span className="flex min-w-0 gap-1">
                <button onClick={toArtist} className="min-w-0 truncate font-semibold text-ink hover:underline">
                  {artistName(artist)}
                </button>
                ·
              </span>
              <span className="shrink-0">
                {info?.year && <>{info.year} · </>}{missing ? tr('{n} of {total} songs', { n: shown.length, total: shown.length + missing }) : trn(shown.length, '{n} song', '{n} songs')} · {totalTime(shown)}
              </span>
              {/* The phone: one line of detail; the sources are on each row's menu. */}
              <span className="ms-1 flex shrink-0 items-center gap-1.5 phone:hidden">
                {from.map((s) => (
                  <span key={s} role="img" aria-label={tr(sourceLabel[s])} title={tr(sourceLabel[s])}>
                    <SourceIcon source={s} size={14} />
                  </span>
                ))}
              </span>
            </span>
            <KeptProgress target={{ album, artist }} />
          </span>
        }
        actions={
          <>
            <PlayAll tracks={ordered} play={places ? undefined : playAlbum} />
            <ShuffleRound tracks={ordered} />
            <AddToPlaylist trackIds={ordered.map((t) => t.id)} label={tr('Add {n} songs to a playlist', { n: shown.length })} size="md" />
            <KeepButton target={{ album, artist }} name={album} />
            <RoundButton label={tr('More')} kind="plain" onClick={(e) => openMenu(e, menu())}>
              <DotsThree size={20} weight="bold" />
            </RoundButton>
          </>
        }
      />
      {parts.map((part) => (
        <ArrangePart key={part} owner="album" part={part}>
          {blocks[part]}
        </ArrangePart>
      ))}
    </BandPage>
  )
}

/** Followed on the account or not: only once the account has said so, so never signed out. */
function FollowButton({ page, followId }: { page: YtmArtist; followId: string }) {
  const signedIn = useStore((s) => s.status.youtube.connected)
  const [followed, setFollowed] = useState<boolean>()
  useEffect(() => {
    let live = true
    setFollowed(undefined)
    if (signedIn) api.ytmFollowed().then((list) => live && setFollowed(isFollowed(list, page)), () => {})
    return () => void (live = false)
  }, [signedIn, page])
  if (followed === undefined) return null
  return <AccountToggle on={followed} yes={tr('Following')} no={tr('Follow')} change={(on) => api.ytmFollow(followId, on)} />
}

const NONE: LibraryTrack[] = []

/**
 * An artist in sections: your most played, YouTube Music's top songs (every song on demand), the discography (albums,
 * singles and EPs), then the artist's YouTube Music shelves: albums, videos, playlists they're on, their own playlists,
 * and the artists their fans like. `channel`: their YouTube Music page's id when the way here knew it, asked with no
 * search; a name alone is searched, and the page found must show one of the songs you have (two artists can share it).
 */
function ArtistPage({ artist, channel }: { artist: string; channel?: string }) {
  const { tracks: every, stats } = useStore(useShallow(({ tracks, stats }) => ({ tracks, stats })))
  const clean = useExplicit(every)
  const tracks = clean.kept
  // Every song: yours, or YouTube Music's (its list, loaded on demand).
  const [all, setAll] = useState<'mine' | 'youtube' | null>(null)
  const [everySong, setEverySong] = useState<LibraryTrack[] | null>(null)
  const [kind, setKind] = useState<'albums' | 'singles'>('albums')
  const shown = useMemo(() => tracks.filter((t) => fold(primaryArtist(t.artist)) === fold(artist)), [tracks, artist])
  // The most played first: the songs most likely on the artist's own page.
  const byName = () =>
    api.ytmArtist(
      artist,
      [...shown].sort((a, b) => (stats[b.id]?.[0] ?? 0) - (stats[a.id]?.[0] ?? 0)).slice(0, 12).map((t) => t.title),
      // An uploader has no page to find by name: one of their songs leads to it.
      shown.find((t) => t.ids.youtube)?.ids.youtube,
    )
  // undefined = loading, null = no page there.
  const { answer: yt, error, retry } = useAnswer(channel ?? `name:${artist}`, () => (channel ? api.ytmChannel(channel) : byName()))
  const { kept: ytSongs, hidden: ytHidden } = useExplicit(useMemo(() => (yt?.songs ?? []).map(remoteTrack), [yt]))
  const { kept: everyKept } = useExplicit(everySong ?? NONE)
  const hiddenHere = useMemo(() => clean.hidden.filter((t) => fold(primaryArtist(t.artist)) === fold(artist)), [clean, artist])
  const top = useMemo(() => [...shown].sort((a, b) => (stats[b.id]?.[0] ?? 0) - (stats[a.id]?.[0] ?? 0)).slice(0, 5), [shown, stats])
  const disco = useMemo(() => discography(tracks, artist), [tracks, artist])
  const releases = kind === 'singles' && disco.singles.length ? disco.singles : disco.albums.length ? disco.albums : disco.singles
  // Not in your library: YouTube Music's songs play.
  const playable = shown.length ? shown : ytSongs
  const openEvery = (list: ListRef) => {
    setAll('youtube')
    setEverySong(null)
    api.ytmList(list).then(
      (t) => setEverySong(t.map(remoteTrack)),
      // Your own songs opened since: they stay.
      (e) => (waitFailed('artistSongs'), notifyError(e), setAll((shown) => (shown === 'youtube' ? null : shown))),
    )
  }
  // The same picture as the round one beside the name on the big title; else the first song's cover, or YouTube Music's own.
  const picture = useArtistPicture(artist, yt?.art)
  const own = yt?.art ? [remoteArt(yt.art)] : []
  // Opened by its channel: that page's picture, never the one kept for the name (a namesake's).
  const photo = channel ? (own.length ? own : firstArt(shown)) : photoOf(picture, shown.length ? firstArt(shown) : own)
  const tint = useCoverTint(photo[0])
  const parts = usePageParts('artist')
  // Only an artist of the library has a walk (it follows what you listen to together).
  const walk: MenuEntry[] = shown.length ? ['-', { label: tr('Walk to another artist…'), icon: <MicrophoneStage size={16} />, onSelect: () => void import('./artistWalk').then((m) => m.walkFrom(artist)) }, neverArtistItem(artist)] : [neverArtistItem(artist)]
  const facts = [
    ...(shown.length ? [trn(shown.length, '{n} song', '{n} songs'), trn(disco.albums.length + disco.singles.length, '{n} album', '{n} albums'), totalTime(shown)] : []),
    subscribersText(yt?.subscribers),
    ytHidden.length > 0 && trn(ytHidden.length, '{n} explicit song hidden', '{n} explicit songs hidden'),
  ].filter(Boolean)
  const header = (
    <PageHeader
      onContextMenu={onMenu(() => tracksMenu(playable, walk))}
      art={(size) => <Cover artist title={artist} art={photo} size={size} eager className="rounded-full! border-0" />}
      tint={tint}
      kicker={tr('Artist')}
      title={artistName(artist)}
      // Each fact whole on its line, its dot after it.
      sub={facts.map((fact, at) => (
        <Fragment key={at}>
          <span className="inline-block">
            {fact}
            {at < facts.length - 1 && ' ·'}
          </span>{' '}
        </Fragment>
      ))}
      actions={
        <>
          <PlayAll tracks={playable} />
          <ShuffleRound tracks={playable} />
          {playable.length > 0 && (
            <RoundButton label={tr('Radio')} kind="plain" onClick={() => void startRadioFrom(playable, artistName(artist))}>
              <Radio size={22} />
            </RoundButton>
          )}
          {yt?.followId && <FollowButton key={yt.followId} page={yt} followId={yt.followId} />}
          <RoundButton label={tr('More')} kind="plain" onClick={(e) => openMenu(e, tracksMenu(playable, walk))}>
            <DotsThree size={20} weight="bold" />
          </RoundButton>
        </>
      }
    />
  )
  const blocks: Record<string, ReactNode> = {
    mostPlayed: top.length > 0 && (
      <Section title={tr('Your most played')} side={shown.length > top.length && <SideLink label={tr('All {n} songs', { n: formatCount(shown.length) })} onClick={() => setAll('mine')} />}>
        <ul className="-mt-1 flex flex-col">
          {top.map((t, i) => (
            <SongRow key={t.id} list={top} i={i} cover extra={<span className="hidden w-56 truncate text-xs text-ink-2 md:block">{t.album}</span>} sub={stats[t.id]?.[0] ? trn(stats[t.id][0], '{n} play', '{n} plays') : undefined} />
          ))}
        </ul>
      </Section>
    ),
    topSongs: ytSongs.length > 0 && (
      <Section
        title={
          <>
            <SourceIcon source="youtube" size={18} /> {tr('Top songs')}
          </>
        }
        side={yt?.allSongs && <SideLink label={tr('Show all')} onClick={() => openEvery(yt.allSongs!)} />}
      >
        <ul className="-mt-1 flex flex-col">
          {ytSongs.map((t, i) => (
            <SongRow key={t.id} list={ytSongs} i={i} cover extra={<span className="hidden w-56 truncate text-xs text-ink-2 md:block">{t.album}</span>} sub={artistName(t.artist)} />
          ))}
        </ul>
      </Section>
    ),
    discography: releases.length > 0 && (
      <Section
        title={
          <>
            {tr('Discography')}
            {disco.albums.length > 0 && disco.singles.length > 0 && (
              <span role="tablist" className="flex gap-2 text-xs font-normal tracking-normal">
                <LedChip on={releases === disco.albums} label={tr('Albums')} onClick={() => setKind('albums')} />
                <LedChip on={releases === disco.singles} label={tr('Singles and EPs')} onClick={() => setKind('singles')} />
              </span>
            )}
          </>
        }
      >
        <CardRow>
          {releases.map((a) => (
            <AlbumCard key={a.album} a={a} sub={trn(a.tracks.length, '{n} song', '{n} songs')} />
          ))}
        </CardRow>
      </Section>
    ),
    about: yt?.about && (
      <Section title={tr('About {artist}', { artist: artistName(artist) })}>
        <ArtistAbout text={yt.about} />
      </Section>
    ),
    links: <ArtistLinks artist={artist} />,
    shelves: <PageBoundary fallback={null}>{yt?.shelves.map((s) => <YouTubeShelf key={s.title} shelf={s} of={artistName(artist)} />)}</PageBoundary>,
    fans: yt && yt.fans.length > 0 && (
      <PageBoundary fallback={null}>
        <YouTubeShelf shelf={{ title: tr('Fans might also like'), items: yt.fans, more: null }} />
      </PageBoundary>
    ),
  }
  if (all)
    return (
      <>
        {header}
        <button onClick={() => setAll(null)} className="mb-2 flex w-fit items-center gap-1 text-xs font-semibold text-ink-2 hover:text-ink">
          <CaretLeft size={11} weight="bold" /> {tr('Back to {artist}', { artist: artistName(artist) })}
        </button>
        {all === 'mine' ? <TrackTable tracks={shown} empty={tr('No songs.')} /> : <TrackTable tracks={everyKept} empty={everySong ? tr('No songs.') : <LoadingMark kind="artistSongs" />} />}
      </>
    )
  return (
    <BandPage>
      {header}
      <div className="flex flex-1 flex-col gap-9 pt-3 phone:gap-7">
        <HiddenExplicit tracks={hiddenHere} />
        {parts.map((part) => (
          <ArrangePart key={part} owner="artist" part={part}>
            {blocks[part]}
          </ArrangePart>
        ))}
        {/* None of their songs here: nothing under the name until YouTube Music's page is in. */}
        {!shown.length && !error && yt === undefined && <LoadingMark kind="ytm" />}
        {error && <NoAnswer error={error} retry={retry} />}
        {!playable.length && (yt === null || yt?.shelves.length === 0) && <EmptyState icon={MicrophoneStage} text={tr('No songs.')} />}
      </div>
    </BandPage>
  )
}

/** One artist's page leads to another's: a list opened on the last one doesn't stay under the new name. */
export const ArtistView = (artist: { artist: string; channel?: string }) => <ArtistPage key={artist.channel ?? artist.artist} {...artist} />
