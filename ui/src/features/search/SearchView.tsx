import { FolderSimple, Play, Plus, Shuffle, SlidersHorizontal } from '@phosphor-icons/react'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { ArrowLeft } from '../../shared/ui/directional'
import { artistName } from '../../shared/artistName'
import { useShallow } from 'zustand/react/shallow'
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useSettings } from '../../app/settings'
import { playlistSongs, useStore, type VersionPick } from '../../app/store'
import { api, type HomeItem, type LibraryPlaylist, type LibraryTrack, type LyricHit, type Origin, type SearchHit, type Track } from '../../shared/api'
import { remoteArt, trackArt } from '../../shared/art'
import { explain } from '../../shared/errors'
import { formatCount, formatDuration } from '../../shared/format'
import { msg, tr, trn } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { onMenu, openMenu, type MenuEntry } from '../../shared/ui/ContextMenu'
import { usePhone } from '../../shared/phone'
import { LedChip, RoundButton, Toggle } from '../../shared/ui/controls'
import { Cover } from '../../shared/ui/Cover'
import { PageHeader } from '../../shared/ui/PageHeader'
import { CardRow, MediaCard, Section } from '../../shared/ui/Section'
import { SourceIcon } from '../../shared/ui/SourceIcon'
import { kindLabel, unofficial, videoKind } from '../add/kind'
import { AddToPlaylist } from '../library/AddToPlaylist'
import { filterTracks, groupAlbums, groupArtists, type AlbumGroup, type ArtistGroup } from '../library/filter'
import { HiddenExplicit, HiddenFold } from '../library/HiddenVideos'
import { useExplicit } from '../library/useExplicit'
import { PlaylistCover } from '../library/PlaylistCover'
import { TrackTable } from '../library/TrackTable'
import { hitMenu, playlistMenu, trackMenu, tracksMenu } from '../menus'
import { playSong } from '../player/playSong'
import { inFull, playWhenReady } from '../player/playWhenReady'
import { shufflePlay } from '../player/shufflePlay'
import { remoteTrack, usePlayer } from '../player/store'
import { isTextQuery } from '../welcome/firstRun'
import { NoAnswer } from '../ytm/answer'
import { itemMenu, pageOf, songsOf, YouTubeCard } from '../ytm/YouTubeCard'
import { parseCriteria } from './criteria'
import { EndlessGrid } from './EndlessGrid'
import { allFailed, beyondLibrary, countBy, errorOf, isSong, isVideo, itemKey, libraryMatches, topOf, type Kind, type LibraryMatches } from './results'
import { answerRequest, cardsOf, foundNothing, inYouTubeMusic, lookIn, markAdded, markFoundAdded, openKind, readMore, useSearchPage, type From } from './searchPage'
import { Correction, KindEnd, YouTubeMusicRow } from './YouTubeMusicResults'
import { withoutBooks } from '../books/books'

const order = ['youtube', 'apple', 'spotify', 'local'] as const
/** Rows and cards a section shows before its See all. */
const FEW = 5
const ROW = 6
const CARD_WIDTH = 200
/** How far from its end a kind's list asks for its next page, in px. */
const NEAR_END = 600
/** Card grids (Albums, Artists, Playlists tabs): past this, the library page takes over. */
const MANY = 120

function Badge({ children }: { children: string }) {
  return <span className="rounded-[3px] border border-line px-1.5 text-[0.625rem] text-ink-3">{children}</span>
}

/** The catalog track of a hit (no UI fields). */
const trackOf = (h: SearchHit): Track => ({ title: h.title, artist: h.artist, album: h.album, durationMs: h.durationMs, isrc: h.isrc, ids: h.ids, art: h.art })

/**
 * Media/SongRow (56 px, taller with larger text): cover that plays on a click, title over artist · album, where it comes from, time, then
 * `right` (add, or in your library). Double-click plays too. The phone keeps the title its room: no sources, no time.
 */
function ResultRow({ title, sub, art, badges, sources, ms, onPlay, menu, right }: { title: string; sub: string; art: ReactNode; badges?: ReactNode; sources: ReactNode; ms: number | null; onPlay: () => void; menu: () => ReturnType<typeof tracksMenu>; right: ReactNode }) {
  return (
    <li onContextMenu={onMenu(menu)} onDoubleClick={onPlay} className="group flex min-h-14 items-center gap-4 rounded-md px-4 py-1 transition-colors hover:bg-raised phone:gap-3 phone:px-0">
      <button aria-label={tr('Play {title}', { title })} title={tr('Play {title}', { title })} onClick={onPlay} className="relative shrink-0">
        {art}
        <span aria-hidden className="absolute inset-0 grid place-items-center rounded-cover bg-black/45 text-white opacity-0 group-hover:opacity-100">
          <Play weight="fill" size={16} />
        </span>
      </button>
      <div className="min-w-0 flex-1">
        <p className="flex items-center gap-2 text-sm font-medium">
          <span className="truncate">{title}</span>
          {badges}
        </p>
        <p className="truncate text-[0.8125rem] text-ink-2">{sub}</p>
      </div>
      <span className="flex items-center gap-2 text-ink-3 phone:hidden">{sources}</span>
      <span className="w-11 text-end text-sm text-ink-3 tabular-nums phone:hidden">{formatDuration(ms)}</span>
      {right}
    </li>
  )
}

/** Where the add button would be: the folder of the mockup's "In your library". */
const InLibrary = () => (
  <span role="img" aria-label={tr('Already in your library')} title={tr('Already in your library')} className="grid size-8 shrink-0 place-items-center text-ink-3">
    <FolderSimple size={16} />
  </span>
)

/** Songs not found › Find this song: what replaces Add on each result. */
function PickButton({ onPick, className = '' }: { onPick: () => Promise<void>; className?: string }) {
  const [busy, setBusy] = useState(false)
  const pick = () => {
    setBusy(true)
    void onPick().finally(() => setBusy(false))
  }
  return (
    <Button variant="ghost" className={`h-8 shrink-0 px-3 ${className}`} disabled={busy} onClick={pick}>
      {tr('Use this version')}
    </Button>
  )
}

function HitRow({ hit, onAdded, onPlay, extra, onPick }: { hit: SearchHit; onAdded: (id: number) => void; onPlay: () => void; extra?: ReactNode; onPick?: () => Promise<void> }) {
  const [busy, setBusy] = useState(false)
  const kind = hit.ids.youtube && !hit.ids.apple ? videoKind(hit.title) : null
  const add = async () => {
    setBusy(true)
    try {
      onAdded(await api.addTrack(trackOf(hit)))
      await useStore.getState().refreshChanged()
    } catch (e) {
      useStore.setState({ error: String(e) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <ResultRow
      title={hit.title}
      sub={[hit.artist, hit.album].filter(Boolean).join(' · ')}
      art={<Cover title={hit.album ?? hit.title} art={trackArt({ ...hit, id: hit.libraryId ?? undefined })} size={40} />}
      badges={
        <>
          {kind && <Badge>{tr(kindLabel[kind])}</Badge>}
          {hit.musicness === 'notMusic' && <Badge>{tr('NOT MUSIC?')}</Badge>}
        </>
      }
      sources={order.filter((s) => hit.ids[s]).map((s) => (
        <SourceIcon key={s} source={s} size={13} brand />
      ))}
      ms={hit.durationMs}
      onPlay={onPlay}
      menu={() => hitMenu(hit, add, busy, onPlay)}
      right={
        <>
          {extra}
          {onPick ? (
            <PickButton onPick={onPick} />
          ) : hit.libraryId ? (
            <InLibrary />
          ) : (
            <RoundButton label={tr('Add {title}', { title: hit.title })} kind="soft" size="sm" disabled={busy} onClick={add}>
              <Plus size={14} />
            </RoundButton>
          )}
        </>
      }
    />
  )
}

/** A library song among the results: plays the matching songs from there. `sub`: its second line instead of artist · album. */
function LibraryRow({ list, i, onPick, sub }: { list: LibraryTrack[]; i: number; onPick?: (t: LibraryTrack) => Promise<void>; sub?: string }) {
  const t = list[i]
  return (
    <ResultRow
      title={t.title}
      sub={sub ?? [t.artist, t.album].filter(Boolean).join(' · ')}
      art={<Cover title={t.album ?? t.title} art={trackArt(t)} size={40} />}
      sources={order.filter((s) => t.ids[s]).map((s) => (
        <SourceIcon key={s} source={s} size={13} brand />
      ))}
      ms={t.durationMs}
      onPlay={() => void playSong(list, i)}
      menu={() => trackMenu(t, { list, index: i })}
      right={onPick ? <PickButton onPick={() => onPick(t)} /> : <InLibrary />}
    />
  )
}

const addHit = (hit: SearchHit, onAdded: (id: number) => void) => void api.addTrack(trackOf(hit)).then(async (id) => (onAdded(id), await useStore.getState().refreshChanged()), (e) => useStore.setState({ error: String(e) }))

/** YouTube result as a 16:9 card (thumbnails are 4:3 with bars: the crop drops them); grey on hover like Media/Card. */
function VideoCard({ hit, onPlay, onAdded, onPick }: { hit: SearchHit; onPlay: () => void; onAdded: (id: number) => void; onPick?: () => Promise<void> }) {
  const src = trackArt({ ...hit, id: hit.libraryId ?? undefined })[0]
  return (
    <li onContextMenu={onMenu(() => hitMenu(hit, () => addHit(hit, onAdded), false, onPlay))} className="min-w-0">
      <button onClick={onPlay} className="flex w-full flex-col gap-2.5 rounded-lg p-3 text-start transition-colors hover:bg-raised">
        <span className="relative block aspect-video overflow-hidden rounded-cover border border-line-soft bg-recess">
          {src && <img src={src} alt="" loading="lazy" crossOrigin="anonymous" className="size-full object-cover" />}
          {hit.durationMs && <span className="absolute end-1.5 bottom-1.5 rounded bg-black/80 px-1.5 text-[0.6875rem] text-white tabular-nums">{formatDuration(hit.durationMs)}</span>}
        </span>
        <span className="flex min-w-0 flex-col gap-0.5">
          <span className="line-clamp-2 text-sm font-medium">{hit.title}</span>
          <span className="truncate text-[0.8125rem] text-ink-3">{artistName(hit.artist)}</span>
        </span>
      </button>
      {onPick && <PickButton onPick={onPick} className="mx-3" />}
    </li>
  )
}

/** Titles of the views behind each section's Show all. */
const KINDS: Record<Exclude<Kind, 'all'>, string> = { songs: msg('Songs'), videos: msg('Videos'), albums: msg('Albums'), artists: msg('Artists'), playlists: msg('Playlists') }

const NONE: LibraryMatches = { songs: [], artists: [], albums: [], playlists: [] }

/**
 * Results of the top bar's search (the only search field): your library and the catalogs (YouTube, YouTube Music,
 * Apple Music), by type. Your library alone = no network. The line under the tabs says which services answered.
 */
export function SearchView() {
  const request = useStore((s) => s.search)
  const { tracks: every, playlists, orders, stats, go } = useStore(useShallow(({ tracks, playlists, orders, stats, go }) => ({ tracks, playlists, orders, stats, go })))
  const clean = useExplicit(every)
  const tracks = useMemo(() => withoutBooks(clean.kept), [clean])
  const play = usePlayer((s) => s.playTracks)
  const rememberSearches = useSettings((s) => s.settings.rememberSearches)
  const hideExplicit = useSettings((s) => s.settings.hideExplicit)
  const q = request?.q ?? ''
  const { scope, kind, only, hideCovers, results: res, busy, youtubeMusic, found, added, adding } = useSearchPage()
  const [scroller, setScroller] = useState<HTMLElement | null>(null)
  const setHideCovers = (hideCovers: boolean) => useSearchPage.setState({ hideCovers })
  const phone = usePhone()
  const everywhere = scope === 'everywhere'

  // Before the paint: the last search's chips never show on a new one. The page stays as it was for a request already answered.
  const arriving = useRef(true)
  useLayoutEffect(() => {
    if (request) answerRequest(request, { arriving: arriving.current, remember: rememberSearches })
    arriving.current = false
  }, [request?.n]) // once per ask

  const groups = useMemo(() => ({ artists: groupArtists(tracks), albums: groupAlbums(tracks) }), [tracks])
  const lib = useMemo(() => {
    const linked = added?.q === q ? tracks.find((t) => t.id === added.id) : undefined
    return linked ? { ...NONE, songs: [linked] } : libraryMatches(tracks, playlists, q, groups, stats, orders)
  }, [tracks, playlists, orders, q, groups, stats, added])
  // Your songs whose lyrics, cached when they were shown, hold the text: "In the lyrics". Local, in both scopes.
  const [sung, setSung] = useState<{ q: string; hits: LyricHit[] }>()
  useEffect(() => {
    // Lyrics know nothing of a song's playlist or year: with criteria typed, they are left out.
    if (!q.trim() || !isTextQuery(q) || parseCriteria(q).found) return
    let live = true
    api.searchLyrics(q).then(
      (hits) => live && setSung({ q, hits }),
      () => {},
    )
    return () => {
      live = false
    }
  }, [q])
  // Not twice: a song whose name matched stays under "In your library".
  const inLyrics = useMemo(() => {
    if (sung?.q !== q) return []
    const named = new Set(lib.songs.map((t) => t.id))
    const byId = new Map(tracks.map((t) => [t.id, t]))
    return sung.hits.flatMap((h) => {
      const t = byId.get(h.trackId)
      return t && !named.has(t.id) ? [{ t, line: h.line }] : []
    })
  }, [sung, q, lib, tracks])
  const results = res?.q === q ? res.r : undefined
  const beyond = youtubeMusic?.q === q && inYouTubeMusic({ scope, only }) ? youtubeMusic : undefined
  // The songs or videos of the kind opened, page by page: after the catalogs' own hits.
  const paged = useMemo(() => {
    const items = (kind === 'songs' || kind === 'videos' ? beyond?.lists[kind]?.items : undefined) ?? []
    if (!items.length) return []
    const owned = new Map(every.flatMap((t) => (t.ids.youtube ? [[t.ids.youtube, t.id] as const] : [])))
    return items.flatMap(({ track }): SearchHit[] => (track ? [{ ...track, libraryId: owned.get(track.ids.youtube!) ?? null, from: ['ytmusic'] }] : []))
  }, [beyond, kind, every])
  const hiddenIds = useMemo(() => new Set(clean.hidden.map((t) => t.id)), [clean])
  const isExplicit = (h: SearchHit) => (h.libraryId ? hiddenIds.has(h.libraryId) : hideExplicit && !!h.explicit)
  const wanted = (h: SearchHit) => !(hideCovers && h.ids.youtube && !h.ids.apple && unofficial(videoKind(h.title)))
  const fromCatalogs = (results?.hits ?? []).filter((h) => (!only || h.from.includes(only)) && wanted(h))
  const known = new Set(fromCatalogs.filter((h) => (kind === 'videos' ? isVideo(h) : isSong(h)) || h.musicness === 'notMusic' || isExplicit(h)).map((h) => h.ids.youtube))
  const next = paged.filter((h) => wanted(h) && !known.has(h.ids.youtube))
  const explicit = [...fromCatalogs, ...next].filter(isExplicit)
  const kept = fromCatalogs.filter((h) => !isExplicit(h))
  const music = kept.filter((h) => h.musicness !== 'notMusic')
  const others = kept.filter((h) => h.musicness === 'notMusic')
  const nextMusic = next.filter((h) => !isExplicit(h) && h.musicness !== 'notMusic')
  const songs = [...music.filter(isSong), ...(kind === 'songs' ? nextMusic : [])]
  const videos = [...music.filter(isVideo), ...(kind === 'videos' ? nextMusic : [])]
  const counts = countBy(results?.hits ?? [])

  const identified = useMemo(() => {
    if (!found) return null
    const same = (h: SearchHit) => (found.isrc && h.isrc === found.isrc) || (found.ids.apple && h.ids.apple === found.ids.apple)
    const hit = results?.hits.find(same)
    return hit ? { ...hit, libraryId: hit.libraryId ?? found.libraryId } : found
  }, [found, results])
  // Library id of the identified song, added on the way when needed (Add to playlist).
  const identifiedIds = async () => {
    if (identified?.libraryId) return [identified.libraryId]
    const id = await api.addTrack(trackOf(identified!))
    markFoundAdded(id)
    await useStore.getState().refreshChanged()
    return [id]
  }

  // Results play as a queue, added or not (session-only items, like Home's recommendations). A hit with no YouTube
  // version gets one first (one search, nothing written) so it plays in full.
  const playHit = (h: SearchHit, list: SearchHit[]) => {
    const queue = list.map((x) => tracks.find((t) => t.id === x.libraryId) ?? remoteTrack(trackOf(x)))
    const i = list.indexOf(h)
    // The words as they are now: the page may be left while a version is looked up.
    const start = (songs: LibraryTrack[]) => void playSong(songs, i, { text: q })
    if (tracks.includes(queue[i]) || h.ids.youtube) return start(queue)
    void playWhenReady(inFull(trackOf(h)).then((full) => queue.map((t, k) => (k === i ? full : t))), start)
  }
  // Songs not found › Find this song: the picked result becomes that song's version (a library song merges into it).
  const pick = request?.pick
  const endPick = () => {
    const s = useStore.getState().search
    useStore.setState({ search: s && { ...s, pick: undefined } })
    go({ name: 'notFound' })
  }
  const picked = (p: VersionPick, done: Promise<void>) =>
    done.then(
      async () => {
        endPick()
        await useStore.getState().refreshChanged()
        useStore.getState().notify(tr('“{title}” plays from the version you picked', { title: p.title }))
      },
      (e) => useStore.setState({ error: String(e) }),
    )
  const pickHit = pick ? (h: SearchHit) => () => picked(pick, api.pickVersion(pick.id, trackOf(h))) : undefined
  const pickOwn = pick ? (t: LibraryTrack) => picked(pick, t.id === pick.id ? Promise.resolve() : api.mergeTracks(pick.id, [t.id])) : undefined
  const hitRow = (h: SearchHit, list: SearchHit[]) => <HitRow key={Object.values(h.ids).join('|')} hit={h} onAdded={(id) => markAdded(h, id)} onPlay={() => playHit(h, list)} onPick={pickHit?.(h)} />
  const hitRows = (list: SearchHit[]) => list.map((h) => hitRow(h, list))

  // A catalog's chip shows that catalog alone: your library's matches step aside.
  const mine = only ? NONE : lib
  const artistCard = (a: ArtistGroup, fill = false) => <MediaCard key={a.artist} round fill={fill} title={artistName(a.artist)} sub={trn(a.count, '{n} song', '{n} songs')} art={<Cover artist title={a.artist} art={trackArt(a.cover)} size={176} className="rounded-full!" />} onOpen={() => go({ name: 'artist', artist: a.artist })} onPlay={() => play(a.tracks, 0)} menu={() => tracksMenu(a.tracks)} />
  const albumCard = (a: AlbumGroup, fill = false) => <MediaCard key={`${a.album}\u0000${a.artist}`} fill={fill} title={a.album} sub={artistName(a.artist)} art={<Cover title={a.album} art={trackArt(a.tracks[0])} size={176} />} onOpen={() => go({ name: 'album', album: a.album, artist: a.artist })} onPlay={() => play(a.tracks, 0)} menu={() => tracksMenu(a.tracks)} />
  const playlistCard = (p: LibraryPlaylist, fill = false) => <MediaCard key={p.id} fill={fill} title={p.name} sub={trn(p.trackCount, '{n} song', '{n} songs')} art={<PlaylistCover p={p} size={176} big />} onOpen={() => go({ name: 'playlist', id: p.id })} onPlay={() => void playWhenReady(playlistSongs(p.id))} menu={() => playlistMenu(p)} />
  // YouTube Music's own, under yours and never twice: a few of each, more once a kind is opened.
  // Held until the catalogs have answered: their songs and videos stand above, and would push these down.
  const settled = !busy || !!results
  const [beyondArtists, beyondAlbums, beyondPlaylists] = useMemo(
    () => (['artists', 'albums', 'playlists'] as const).map((of) => (settled ? beyondLibrary(cardsOf(beyond, of, kind), mine) : [])),
    [beyond, kind, mine, settled],
  )
  // Library page filtered by the same text (its own token on).
  const openPage = (name: 'songs' | 'albums' | 'artists') => {
    go({ name })
    useStore.getState().setQuery(q)
  }
  const tooMany = (n: number, name: 'albums' | 'artists') =>
    n > MANY && (
      <button onClick={() => openPage(name)} className="mt-4 text-sm font-medium text-ink-2 hover:text-ink">
        {tr('See all {n} in {page}', { n: formatCount(n), page: tr(name === 'albums' ? 'Albums' : 'Artists') })}
      </button>
    )

  // Top result (mockup): an artist or a song of yours, else YouTube Music's own, else the first song; cover, name in
  // Display M, "In your library", play.
  const best = topOf(mine, q)
  const topArtist = best && 'artist' in best ? best.artist : undefined
  const topSong = best && 'song' in best ? best.song : null
  const remoteTop = best || (beyond?.topTaken && (songs.length || videos.length)) ? undefined : (beyond?.mixed?.top ?? undefined)
  const topItem = remoteTop && !remoteTop.track ? remoteTop : undefined
  const topVideo = remoteTop?.track?.ids.youtube
  const topHit = best || topItem ? null : ((topVideo && [...songs, ...videos].find((h) => h.ids.youtube === topVideo)) || songs[0] || videos[0] || null)
  // YouTube Music may still name an artist or an album: the card keeps its place, empty, a moment (TOP_WAITS), rather than change under a click.
  const topWaits = !best && !!beyond?.busy && !beyond.mixed && !beyond.topTaken
  const display = 'truncate text-start text-[2rem] leading-[2.375rem] font-bold tracking-[-0.01em] phone:text-xl phone:leading-7'
  const topCard = (cover: ReactNode, name: ReactNode, line: string, own: boolean, menu: () => MenuEntry[], buttons: ReactNode) => (
    <Section title={tr('Top result')} className="w-[300px] shrink-0 phone:w-full">
      {/* The phone: one row (cover, name, play), not a third of the screen. */}
      <div aria-busy={topWaits} onContextMenu={topWaits ? undefined : onMenu(menu)} className={`flex flex-col gap-3.5 rounded-lg bg-raised p-5 phone:grid phone:grid-cols-[auto_minmax(0,1fr)_auto] phone:items-center phone:gap-3 phone:p-3 phone:*:first:size-16! ${topWaits ? '*:invisible' : ''}`}>
        {cover}
        <div className="flex min-w-0 flex-col gap-1">
          {name}
          <p className="truncate text-sm text-ink-2">{line}</p>
        </div>
        <div className="flex items-center gap-2">
          {own && (
            <span className="flex items-center gap-2 text-xs font-medium text-ink-2 phone:sr-only">
              <FolderSimple size={16} /> {tr('In your library')}
            </span>
          )}
          <span className="ms-auto flex items-center gap-2">{buttons}</span>
        </div>
      </div>
    </Section>
  )
  const top = topArtist
    ? topCard(
        <Cover artist title={topArtist.artist} art={trackArt(topArtist.cover)} size={96} className="rounded-full!" />,
        <button onClick={() => go({ name: 'artist', artist: topArtist.artist })} className={`${display} hover:underline`}>
          {artistName(topArtist.artist)}
        </button>,
        `${tr('Artist')} · ${trn(topArtist.count, '{n} song', '{n} songs')}`,
        true,
        () => tracksMenu(topArtist.tracks),
        <>
          <RoundButton label={tr('Shuffle play')} onClick={() => shufflePlay(topArtist.tracks)}>
            <Shuffle size={16} />
          </RoundButton>
          <RoundButton label={tr('Play {title}', { title: topArtist.artist })} kind="primary" size="lg" onClick={() => play(topArtist.tracks, 0)}>
            <Play size={22} weight="fill" />
          </RoundButton>
        </>,
      )
    : topItem
      ? topCard(
          <Cover artist={!!topItem.channel} title={topItem.title} art={topItem.art ? [remoteArt(topItem.art)] : []} size={96} className={topItem.channel ? 'rounded-full!' : ''} />,
          <button onClick={pageOf(topItem)} className={`${display} hover:underline`}>
            {topItem.title}
          </button>,
          topItem.subtitle,
          false,
          () => itemMenu(topItem),
          <RoundButton label={tr('Play {title}', { title: topItem.title })} kind="primary" size="lg" onClick={() => void playWhenReady(songsOf(topItem))}>
            <Play size={22} weight="fill" />
          </RoundButton>,
        )
    : (topSong || topHit) &&
      (() => {
        const t = (topSong ?? topHit)!
        const start = () => (topSong ? void playSong(mine.songs, 0) : playHit(topHit!, songs.length ? songs : videos))
        return topCard(
          <Cover title={t.album ?? t.title} art={trackArt(topSong ?? { ...topHit!, id: topHit!.libraryId ?? undefined })} size={96} />,
          <p className={display}>{t.title}</p>,
          `${tr('Song')} · ${artistName(t.artist)}`,
          !!topSong || !!topHit?.libraryId,
          () => (topSong ? trackMenu(topSong, { list: mine.songs, index: 0 }) : hitMenu(topHit!, () => addHit(topHit!, (id) => markAdded(topHit!, id)), false, start)),
          <RoundButton label={tr('Play {title}', { title: t.title })} kind="primary" size="lg" onClick={start}>
            <Play size={22} weight="fill" />
          </RoundButton>,
        )
      })()

  const sungMine = only ? [] : inLyrics
  const sungList = sungMine.map((x) => x.t)
  const sungRows = (n: number) => sungMine.slice(0, n).map((x, i) => <LibraryRow key={x.t.id} list={sungList} i={i} onPick={pickOwn} sub={`${tr('“{line}”', { line: x.line })} · ${artistName(x.t.artist)}`} />)
  const libSongs = mine.songs.slice(0, everywhere ? 2 : FEW)
  const songsList = (
    <ul className="min-w-0">
      {libSongs.map((t, i) => (
        <LibraryRow key={t.id} list={mine.songs} i={i} onPick={pickOwn} />
      ))}
      {everywhere && hitRows(songs.slice(0, FEW - libSongs.length))}
    </ul>
  )
  const anySongs = mine.songs.length > 0 || (everywhere && songs.length > 0)
  const blank = adding !== q && !anySongs && !sungMine.length && !videos.length && !others.length && !mine.artists.length && !mine.albums.length && !mine.playlists.length && !identified && !explicit.length && !beyondArtists.length && !beyondAlbums.length && !beyondPlaylists.length && !(settled && topItem)
  const nothing = !busy && !beyond?.busy && blank && foundNothing(q, scope, results)
  // Offline, or every catalog refused: "No results" would be a lie.
  const failure = nothing && everywhere && results && allFailed(results.errors, only) ? (beyond?.error ?? explain(errorOf(results.errors, only ?? 'ytmusic')!).text) : undefined

  const explicitFold = everywhere && (
    <HiddenFold key={`explicit-${request?.n}`} count={explicit.length} text={trn(explicit.length, '{n} explicit song hidden', '{n} explicit songs hidden')}>
      <ul>{hitRows(explicit)}</ul>
    </HiddenFold>
  )

  const all = (
    <div className="flex flex-col gap-8">
      {identified && (
        <Section title={request?.found ? tr('Identified by AudD') : tr('Songs')}>
          <ul>
            <HitRow hit={identified} onAdded={markFoundAdded} onPlay={() => playHit(identified, [identified])} extra={<AddToPlaylist trackIds={identifiedIds} label={tr('Add {title} to a playlist', { title: identified.title })} />} />
          </ul>
        </Section>
      )}
      {((top && settled) || anySongs) && (
        <div className="flex flex-wrap items-start gap-6">
          {top}
          {anySongs && (
            <Section title={tr('Songs')} onAll={() => openKind('songs')} className="min-w-0 flex-1 basis-[22rem]">
              {songsList}
            </Section>
          )}
        </div>
      )}
      {sungMine.length > 0 && (
        <Section title={tr('In the lyrics')}>
          <ul>{sungRows(10)}</ul>
        </Section>
      )}
      {everywhere && videos.length > 0 && (
        <Section title={tr('Videos')} onAll={() => openKind('videos')}>
          {/* One row, as many cards as fit the width (the rest wait behind Show all); their padding is the gap. */}
          <ul className="-mx-3 -mt-2 grid auto-rows-[0] grid-cols-[repeat(auto-fill,minmax(220px,1fr))] grid-rows-[auto] overflow-hidden">
            {videos.slice(0, 8).map((h) => (
              <VideoCard key={Object.values(h.ids).join('|')} hit={h} onPlay={() => playHit(h, videos)} onAdded={(id) => markAdded(h, id)} onPick={pickHit?.(h)} />
            ))}
          </ul>
        </Section>
      )}
      {mine.artists.length > 0 && (
        <Section title={tr('Artists')} onAll={() => openKind('artists')}>
          <CardRow>{mine.artists.slice(0, ROW).map((a) => artistCard(a))}</CardRow>
        </Section>
      )}
      {mine.albums.length > 0 && (
        <Section title={tr('Albums')} onAll={() => openKind('albums')}>
          <CardRow>{mine.albums.slice(0, ROW).map((a) => albumCard(a))}</CardRow>
        </Section>
      )}
      {mine.playlists.length > 0 && (
        <Section title={tr('Playlists')} onAll={() => openKind('playlists')}>
          <CardRow>{mine.playlists.slice(0, ROW).map((p) => playlistCard(p))}</CardRow>
        </Section>
      )}
      <YouTubeMusicRow title={tr('Artists')} items={beyondArtists} onAll={() => openKind('artists')} />
      <YouTubeMusicRow title={tr('Albums')} items={beyondAlbums} onAll={() => openKind('albums')} />
      <YouTubeMusicRow title={tr('Playlists')} items={beyondPlaylists} onAll={() => openKind('playlists')} />
      {everywhere && (
        <HiddenFold key={request?.n} count={others.length}>
          <ul>{hitRows(others)}</ul>
        </HiddenFold>
      )}
      {explicitFold}
    </div>
  )

  const shown = kind === 'videos' && !everywhere ? 'all' : kind
  const songRows = (list: SearchHit[]) => scroller && <EndlessGrid scroller={scroller} items={list} render={(h) => hitRow(h, list)} />
  // One kind of cards: yours, then YouTube Music's own, page after page.
  const cards = (own: ReactNode[], items: HomeItem[], rest?: ReactNode) => {
    const yours = own.length > 0 && (
      <div>
        <ul className="-mx-3 grid grid-cols-[repeat(auto-fill,minmax(min(200px,50%),1fr))]">{own}</ul>
        {rest}
      </div>
    )
    if (!beyond) return yours
    return (
      <div className="flex flex-col gap-6">
        {yours && <Section title={tr('In your library')}>{yours}</Section>}
        {items.length > 0 && scroller && (
          <Section title={tr('From YouTube Music')}>
            <div className="-mx-3">
              <EndlessGrid scroller={scroller} items={items} cardWidth={CARD_WIDTH} render={(item) => <YouTubeCard key={itemKey(item)} item={item} fill />} />
            </div>
          </Section>
        )}
      </div>
    )
  }
  const listed = { all: 1, songs: mine.songs.length + sungMine.length + songs.length, videos: videos.length, artists: mine.artists.length + beyondArtists.length, albums: mine.albums.length + beyondAlbums.length, playlists: mine.playlists.length + beyondPlaylists.length }[shown]
  const from: From = !everywhere ? 'library' : (only ?? 'all')
  // A catalog's chip: its count, or why it's missing (tooltip).
  const chip = (o: Origin, name: string) => {
    const error = results && errorOf(results.errors, o)
    return <LedChip key={o} on={from === o} label={name} title={error} count={error ? tr('Failed') : results ? formatCount(counts[o]) : busy ? '…' : undefined} onClick={() => lookIn(o)} />
  }

  if (!request)
    return (
      <>
        <PageHeader kicker={tr('Search results')} title={tr('Search')} />
        <p className="py-10 text-center text-ink-2">{tr('Type in the search bar above, then press Enter.')}</p>
      </>
    )

  // No page title (mockup): the text is in the search bar; chips pick where to look.
  return (
    <>
      {/* The phone: the chips in one row scrolled sideways, the switch in a menu at its end (they took four rows). */}
      <div className="flex shrink-0 items-center justify-between gap-4 pb-4.5 phone:gap-1 phone:pb-3">
        <div role="tablist" aria-label={tr('Search in')} className="no-scrollbar flex flex-wrap items-center gap-2 phone:min-w-0 phone:flex-1 phone:flex-nowrap phone:overflow-x-auto">
          <LedChip on={from === 'all'} label={tr('All')} onClick={() => lookIn('all')} />
          <LedChip on={from === 'library'} label={tr('Library')} count={formatCount(lib.songs.length)} onClick={() => lookIn('library')} />
          {/* Signed out too: YouTube Music's public catalog (search_catalogs). */}
          {chip('ytmusic', 'YouTube Music')}
          {chip('youtube', 'YouTube')}
          {chip('apple', 'Apple Music')}
        </div>
        {everywhere && !phone && (
          <label className="flex shrink-0 items-center gap-2 text-xs text-ink-2">
            {tr('Hide covers and karaoke')} <Toggle label={tr('Hide covers and karaoke')} checked={hideCovers} onChange={setHideCovers} />
          </label>
        )}
        {everywhere && phone && (
          <RoundButton label={tr('Display options')} kind="plain" size="sm" onClick={(e) => openMenu(e, [{ label: tr('Hide covers and karaoke'), checked: hideCovers, onSelect: () => setHideCovers(!hideCovers) }], { place: 'below' })}>
            <SlidersHorizontal size={18} />
          </RoundButton>
        )}
      </div>
      {/* The words read another way: by your library (nothing spelled so, results.ts), then by YouTube Music. Its line is
          kept from the start: that answer comes last, and must not push the results down. */}
      {(shown === 'all' || mine.corrected) && (
        <div role="status" className="-mt-2.5 mb-2 flex h-5 shrink-0 phone:-mt-1.5 items-center gap-4 text-[0.8125rem] text-ink-2">
          {mine.corrected && <p className="min-w-0 truncate">{tr('In your library: results for “{q}”', { q: mine.corrected })}</p>}
          {shown === 'all' && beyond?.mixed?.corrected && <Correction corrected={beyond.mixed.corrected} />}
        </div>
      )}
      {pick && (
        <div className="mb-4 flex shrink-0 items-center justify-between gap-4 rounded-lg border border-line bg-raised px-4 py-3">
          <p className="min-w-0 text-[0.8125rem] text-ink-2">{tr('Pick the version of “{title}” by {artist}: the playlists that hold it will play it.', { title: pick.title, artist: artistName(pick.artist) })}</p>
          <Button variant="ghost" className="shrink-0" onClick={endPick}>
            {tr('Cancel')}
          </Button>
        </div>
      )}
      {/* Behind a section's Show all: its title, and the way back. */}
      {shown !== 'all' && (
        <div className="flex shrink-0 items-center gap-2 pb-3">
          <RoundButton label={tr('Search results')} kind="plain" size="sm" className="nudge-l" onClick={() => openKind('all')}>
            <ArrowLeft size={18} />
          </RoundButton>
          <h2 className="text-[1.375rem] leading-7 font-bold">{tr(KINDS[shown])}</h2>
        </div>
      )}

      {q && <HiddenExplicit tracks={filterTracks(clean.hidden, q, 'all')} />}
      {!everywhere && shown === 'songs' ? (
        <TrackTable tracks={lib.songs} empty={tr('No results.')} />
      ) : everywhere && ((busy && !results) || beyond?.busy) && blank ? (
        <LoadingMark kind="search" />
      ) : (
        <div
          key={shown}
          ref={setScroller}
          onScroll={({ currentTarget: box }) => box.scrollHeight - box.scrollTop - box.clientHeight < NEAR_END && void readMore(shown)}
          className="-mx-3 min-h-0 flex-1 overflow-y-auto px-3 pb-8"
        >
          {shown === 'all' && all}
          {shown === 'songs' && (
            <div className="flex flex-col gap-6">
              {mine.songs.length > 0 && (
                <Section title={tr('In your library')} onAll={mine.songs.length > 10 ? () => lookIn('library') : undefined}>
                  <ul>
                    {mine.songs.slice(0, 10).map((t, i) => (
                      <LibraryRow key={t.id} list={mine.songs} i={i} onPick={pickOwn} />
                    ))}
                  </ul>
                </Section>
              )}
              {sungMine.length > 0 && (
                <Section title={tr('In the lyrics')}>
                  <ul>{sungRows(sungMine.length)}</ul>
                </Section>
              )}
              {songs.length > 0 && (
                <Section title={tr('Catalogs')}>
                  {songRows(songs)}
                </Section>
              )}
              {explicitFold}
            </div>
          )}
          {shown === 'videos' && (
            <div className="flex flex-col gap-3">
              {songRows(videos)}
              <HiddenFold key={request?.n} count={others.length}>
                <ul>{hitRows(others)}</ul>
              </HiddenFold>
              {explicitFold}
            </div>
          )}
          {shown === 'artists' && cards(mine.artists.slice(0, MANY).map((a) => artistCard(a, true)), beyondArtists, tooMany(mine.artists.length, 'artists'))}
          {shown === 'albums' && cards(mine.albums.slice(0, MANY).map((a) => albumCard(a, true)), beyondAlbums, tooMany(mine.albums.length, 'albums'))}
          {shown === 'playlists' && cards(mine.playlists.map((p) => playlistCard(p, true)), beyondPlaylists)}
          {shown !== 'all' && beyond && <KindEnd kind={shown} none={!listed} />}
          {nothing && !(shown !== 'all' && beyond) && (failure ? <NoAnswer error={failure} retry={() => useStore.getState().searchFor(q, request.found, pick)} /> : <p className="py-8 text-center text-ink-2">{tr('No results.')}</p>)}
          {busy && !results && shown !== 'all' && <p className="py-8 text-center text-ink-2">{tr('Searching…')}</p>}
          {/* Who else was asked, quietly at the bottom. */}
          {everywhere && shown === 'all' && (
            <p className="flex flex-wrap items-center gap-x-4 gap-y-1 pt-8 text-xs text-ink-3">
              <span>Spotify · {tr('Search closed without Premium')}</span>
              {beyond?.error && !failure && <span>{beyond.error}</span>}
            </p>
          )}
        </div>
      )}
    </>
  )
}
