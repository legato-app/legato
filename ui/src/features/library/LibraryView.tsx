import { CaretDown, DotsThree, Info, MagnifyingGlass, MicrophoneStage, MusicNotes, PencilSimple, Play, Plus, ShareNetwork, Shuffle, SlidersHorizontal, SortAscending, VinylRecord } from '@phosphor-icons/react'
import { ArrangePart } from '../../app/ArrangePart'
import { artistName } from '../../shared/artistName'
import { useShallow } from 'zustand/react/shallow'
import { lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { EmptyState } from '../../shared/ui/EmptyState'
import { LoadingMark } from '../../shared/ui/LoadingMark'
import { usePageParts } from '../../shared/ui/usePageParts'
import { useSettings } from '../../app/settings'
import { pageQuery, useStore } from '../../app/store'
import { api, playlistKey, type LibraryTrack, type YtmLibraryPart } from '../../shared/api'
import { formatCount } from '../../shared/format'
import { Button } from '../../shared/ui/Button'
import { Led, LedChip, RoundButton, Segmented, TOUCH } from '../../shared/ui/controls'
import { VirtualGrid } from '../../shared/ui/VirtualGrid'
import { VirtualList } from '../../shared/ui/VirtualList'
import { usePhone } from '../../shared/phone'
import { firstArt, trackArt } from '../../shared/art'
import { useCoverTint } from '../player/coverTint'
import { onMenu, openMenu, type MenuEntry } from '../../shared/ui/ContextMenu'
import { holdLayer } from '../../shared/ui/layers'
import { Cover } from '../../shared/ui/Cover'
import { albumMenu, playlistMenu, tracksMenu } from '../menus'
import { shufflePlay } from '../player/shufflePlay'
import { PageHeader } from '../../shared/ui/PageHeader'
import { KeepButton, keepItem, KeptProgress } from '../offline/KeepOffline'
import { SpotifyAttribution } from './SpotifyAttribution'
import { sourceLabel } from '../../shared/ui/SourceIcon'
import { startAutoDj } from '../player/autoDj'
import { isFull, notSearched, vias } from '../player/sources'
import { canPlay, usePlayer } from '../player/store'
import { FIT_FIELD, SongsThatFit } from './SongsThatFit'
import { PlaylistCover } from './PlaylistCover'
import { playAlbum } from './albumOrder'
import { albumKeyOf, artistKeyOf, countGroups, filterTracks, groupAlbums, groupArtists, groupStats, libraryStats, musicOnly, playlistShownCount, readsPlays, sortGroups as orderGroups, sortTracks, type Filter, type GroupSort, type Sort } from './filter'
import { DuplicatesButton } from './DuplicatesButton'
import { editPlaylistDetails } from './dialogs'
import { hasDetails } from '../ytm/playlistChange'
import { HiddenExplicit, HiddenVideos } from './HiddenVideos'
import { useScan } from './scanProgress'
import { useExplicit } from './useExplicit'
import { columnsMenu, TrackTable } from './TrackTable'
import { browse, inPicks } from './browse'
import { ColumnBrowser, SharePanel } from '../../app/pages'
import { browserEntry, useBrowse } from './browserPicks'
import { msg, tr, trn } from '../../shared/i18n/i18n'
import { withoutBooks } from '../books/books'
import { phoneApp } from '../../shared/platform'

// The playlist page's header is drawn on a wall of its covers (loaded with the page, not at launch).
const PlaylistBackdrop = lazy(() => import('./PlaylistBanner').then((m) => ({ default: m.PlaylistBackdrop })))

/** YouTube-like sort list, in groups. Manual only on playlists. */
const sortGroups: { id: Sort; label: string }[][] = [
  [{ id: 'manual', label: msg('Your order') }],
  [
    { id: 'added-new', label: msg('Date added (newest)') },
    { id: 'added-old', label: msg('Date added (oldest)') },
  ],
  [
    { id: 'most-played', label: msg('Most played') },
    { id: 'recently-played', label: msg('Recently played') },
    { id: 'rating', label: msg('Highest rated') },
  ],
  [
    { id: 'title', label: msg('Title (A–Z)') },
    { id: 'title-desc', label: msg('Title (Z–A)') },
    { id: 'artist', label: msg('Artist (A–Z)') },
    { id: 'album', label: msg('Album (A–Z)') },
  ],
  // Local files' tags: offered once a song has one.
  [
    { id: 'year', label: msg('Year (oldest first)') },
    { id: 'year-new', label: msg('Year (newest first)') },
    { id: 'genre', label: msg('Genre (A–Z)') },
    { id: 'bpm', label: msg('Tempo (slowest first)') },
    { id: 'bpm-fast', label: msg('Tempo (fastest first)') },
  ],
  [
    { id: 'duration', label: msg('Longest first') },
    { id: 'duration-short', label: msg('Shortest first') },
  ],
  [{ id: 'random', label: msg('Random') }],
]

export const totalTime = (tracks: LibraryTrack[]) => {
  const min = Math.round(tracks.reduce((s, t) => s + (t.durationMs ?? 0), 0) / 60_000)
  return min >= 60 ? tr('{h} hr {m} min', { h: Math.floor(min / 60), m: String(min % 60).padStart(2, '0') }) : tr('{m} min', { m: min })
}

/** Shuffle next to a page's round Play (songs, album, artist, playlist): a plain icon, as in the mockups. */
export function ShuffleRound({ tracks }: { tracks: LibraryTrack[] }) {
  if (!tracks.length) return null
  return (
    <RoundButton label={tr('Shuffle play')} kind="plain" onClick={() => shufflePlay(tracks)}>
      <Shuffle size={22} />
    </RoundButton>
  )
}

/** Auto-DJ from the list's songs (player autoDj.ts): picks by your rules, on and on. */
function AutoDjRound({ tracks }: { tracks: LibraryTrack[] }) {
  if (!tracks.length) return null
  return (
    <RoundButton label={tr('Auto-DJ')} kind="plain" onClick={() => startAutoDj(tracks)}>
      <VinylRecord size={22} />
    </RoundButton>
  )
}

/** How the list shows: columns, row size, covers (settings, also in Appearance); `extra`: the page's own. Sliders: the old columns icon read as pause. */
function ColumnsButton({ extra }: { extra?: () => MenuEntry[] }) {
  return (
    <RoundButton label={tr('Display options')} kind="plain" size="sm" onClick={(e) => openMenu(e, columnsMenu(extra?.()), { place: 'below' })}>
      <SlidersHorizontal size={18} className="phone:size-5" />
    </RoundButton>
  )
}

/** Round play button: starts first playable track of the list. Absent if none. */
export function PlayAll({ tracks, play }: { tracks: LibraryTrack[]; play?: (tracks: LibraryTrack[]) => void }) {
  const playTracks = usePlayer((s) => s.playTracks)
  const first = tracks.findIndex((t) => canPlay(t))
  if (first < 0) return null
  return (
    <RoundButton label={tr('Play all')} kind="primary" size="lg" onClick={() => (play ? play(tracks) : playTracks(tracks, first))}>
      <Play weight="fill" size={20} />
    </RoundButton>
  )
}

/** Dropdown like YouTube's: current sort on the button, list opens under it. */
function SortButton<T extends string>({ groups, value, onPick }: { groups: { id: T; label: string }[][]; value: T; onPick: (v: T) => void }) {
  const label = tr(groups.flat().find((x) => x.id === value)?.label ?? groups[0][0].label)
  const items: MenuEntry[] = groups.flatMap((g, i) => [i > 0 && '-', ...g.map((s) => ({ label: tr(s.label), checked: value === s.id, onSelect: () => onPick(s.id) }))])
  return (
    <button
      onClick={(e) => {
        const r = e.currentTarget.getBoundingClientRect()
        openMenu({ clientX: r.left, clientY: r.bottom + 6, target: e.currentTarget, preventDefault() {}, stopPropagation() {} } as unknown as MouseEvent, items)
      }}
      aria-haspopup="menu"
      title={label}
      // The phone (a finger's size) and a band without the room: the icon alone; the menu says which sort is on.
      className="flex h-8 shrink-0 items-center gap-2 rounded-full px-3 text-[0.8125rem] font-medium whitespace-nowrap text-ink-2 hover:bg-raised hover:text-ink phone:size-11 phone:justify-center phone:p-0 @max-4xl/band:w-8 @max-4xl/band:justify-center @max-4xl/band:p-0 phone:@max-4xl/band:w-11"
    >
      <SortAscending size={18} className="phone:size-5" /> <span className="phone:sr-only @max-4xl/band:sr-only">{label}</span> <CaretDown size={12} className="text-ink-3 phone:hidden @max-4xl/band:hidden" />
    </button>
  )
}

/** Songs sort. playlist = adds Manual. */
function SortMenu({ playlist = false }: { playlist?: boolean }) {
  const { sort, playlistSort, setSort, setPlaylistSort } = useStore(useShallow(({ sort, playlistSort, setSort, setPlaylistSort }) => ({ sort, playlistSort, setSort, setPlaylistSort })))
  const tracks = useStore((s) => s.tracks)
  const tagged = useMemo(() => tracks.some((t) => t.year || t.genre || t.bpm), [tracks])
  return <SortButton groups={sortGroups.filter((g) => (playlist || g[0].id !== 'manual') && (tagged || g[0].id !== 'year'))} value={playlist ? playlistSort : sort} onPick={playlist ? setPlaylistSort : setSort} />
}

const albumSorts: { id: GroupSort; label: string }[][] = [
  [
    { id: 'name', label: msg('Name (A–Z)') },
    { id: 'name-desc', label: msg('Name (Z–A)') },
    { id: 'artist', label: msg('Artist (A–Z)') },
  ],
  [
    { id: 'added-new', label: msg('Date added (newest)') },
    { id: 'added-old', label: msg('Date added (oldest)') },
  ],
  [
    { id: 'most-played', label: msg('Most played') },
    { id: 'recently-played', label: msg('Recently played') },
  ],
  [
    { id: 'songs', label: msg('Most songs') },
    { id: 'length', label: msg('Longest') },
  ],
  [{ id: 'random', label: msg('Random') }],
]
// Artists: no artist sort, Most albums next to Most songs.
const artistSorts: { id: GroupSort; label: string }[][] = albumSorts.map((g) => g.filter((x) => x.id !== 'artist').flatMap((x) => (x.id === 'songs' ? [x, { id: 'albums' as const, label: msg('Most albums') }] : [x])))

/** Source chips with counts, for a list of songs. keyOf: what the page counts (albums, artists), songs by default. */
function SourceChips({ tracks, value, onChange, keyOf }: { tracks: LibraryTrack[]; value: Filter; onChange: (f: Filter) => void; keyOf?: (t: LibraryTrack) => string | null }) {
  const stats = useMemo(() => libraryStats(tracks), [tracks])
  const groups = useMemo(() => keyOf && countGroups(tracks, keyOf), [tracks, keyOf])
  const count = (f: Filter, songs: number) => groups?.[f] ?? songs
  const chips: { id: Filter; label: string; count: number }[] = [
    { id: 'all', label: msg('All'), count: count('all', stats.total) },
    ...(['youtube', 'spotify', 'apple', 'server', 'local'] as const).filter((s) => stats.perSource[s]).map((s) => ({ id: s, label: sourceLabel[s], count: count(s, stats.perSource[s]) })),
    ...(stats.sources > 1 && stats.unlinked ? [{ id: 'unlinked' as const, label: msg('Unlinked'), count: count('unlinked', stats.unlinked) }] : []),
  ]
  return (
    // One row scrolled sideways, edge to edge (they took three rows), with room for a picked chip's glow.
    <div role="tablist" aria-label={tr('Filter by source')} className="no-scrollbar -mx-6 -my-2 flex min-w-0 shrink-0 gap-2 overflow-x-auto px-6 py-2 phone:-mx-4 phone:px-4">
      {chips.map((c) => (
        <LedChip key={c.id} on={value === c.id} label={tr(c.label)} count={formatCount(c.count)} onClick={() => onChange(c.id)} />
      ))}
    </div>
  )
}

/** Albums / Artists bar: source chips (counting albums or artists), how many songs you have of it, sort. */
function GroupBar({ page, tracks }: { page: 'albumView' | 'artistView'; tracks: LibraryTrack[] }) {
  const v = useStore((s) => s[page])
  const setGroupView = useStore((s) => s.setGroupView)
  return (
    <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-3.5">
      <SourceChips tracks={tracks} value={v.filter} onChange={(filter) => setGroupView(page, { filter })} keyOf={page === 'albumView' ? albumKeyOf : artistKeyOf} />
      <div className="flex items-center gap-2">
        <Segmented
          label={tr('How many songs')}
          value={v.size}
          onChange={(size) => setGroupView(page, { size })}
          options={[
            { value: 'all', label: tr('All') },
            { value: 'several', label: tr('2+ songs') },
            { value: 'one', label: tr('1 song') },
          ]}
        />
        <SortButton groups={page === 'albumView' ? albumSorts : artistSorts} value={v.sort} onPick={(sort) => setGroupView(page, { sort })} />
      </div>
    </div>
  )
}

/** "Find versions": YouTube match for tracks that only preview or don't play. 1 search each. */
function FindVersions({ tracks }: { tracks: LibraryTrack[] }) {
  const { refreshChanged, notify } = useStore(useShallow(({ refreshChanged, notify }) => ({ refreshChanged, notify })))
  const [busy, setBusy] = useState(false)
  if (!tracks.length) return null
  const run = async () => {
    setBusy(true)
    try {
      const r = await api.findVersions(tracks.map((t) => t.id))
      await refreshChanged()
      notify(tr('Full versions found: {found} of {total}', { found: r.found, total: r.found + r.missing }))
    } catch (e) {
      useStore.setState({ error: String(e) })
    } finally {
      setBusy(false)
    }
  }
  return (
    <Button variant="ghost" className="ms-auto py-1! text-xs!" disabled={busy} onClick={run}>
      <MagnifyingGlass size={13} className="shrink-0" /> {busy ? tr('Searching…') : tr('Find full versions ({n})', { n: formatCount(Math.min(tracks.length, 150)) })}
    </Button>
  )
}

/** What plays in full, what only previews, what can't play: a pill after the facts, the detail on click. */
function Playability({ tracks, note }: { tracks: LibraryTrack[]; note?: string }) {
  const [open, setOpen] = useState(false)
  // Android's Back closes it first (app/androidBack.ts).
  useEffect(() => (open ? holdLayer(() => setOpen(false)) : undefined), [open])
  const full = tracks.filter((t) => isFull(t)).length
  const missing = tracks.filter((t) => !isFull(t))
  const preview = missing.filter((t) => vias(t).length > 0).length
  // An import that was stopped, or that YouTube refused, leaves its songs unsearched: they wait here for the button.
  const notFound = useStore((s) => s.notFound)
  const waiting = notSearched(missing, notFound)
  if (!tracks.length) return null
  const parts = [trn(full, '{n} song playable in full', '{n} songs playable in full'), preview > 0 && trn(preview, '{n} as 30 s preview', '{n} as 30 s preview'), missing.length > preview && trn(missing.length - preview, '{n} with no playable source', '{n} with no playable source'), waiting.length > 0 && trn(waiting.length, '{n} not searched on YouTube yet', '{n} not searched on YouTube yet')].filter((x): x is string => !!x)
  return (
    <>
      {/* The LED and the i only (the phone since U1, the PC too since U2: calmer); the words in its tooltip and
          in the box it opens. */}
      <button aria-expanded={open} title={parts.join(' · ')} onClick={() => setOpen(!open)} className={`relative flex shrink-0 items-center gap-1.5 rounded-full bg-raised px-2 py-1 text-xs text-ink-2 hover:text-ink ${TOUCH}`}>
        <Led on={missing.length === 0} />
        <span className="sr-only">
          {parts[0]}
          {parts.length > 1 && ` · ${parts.length - 1 === 1 ? parts[1] : `+${formatCount(missing.length)}`}`}
        </span>
        <Info size={13} className="shrink-0" />
      </button>
      {open && (
        <>
          <div className="fixed inset-0 z-40" onClick={() => setOpen(false)} />
          <div className="absolute start-0 top-[calc(100%+6px)] z-50 flex w-80 max-w-full flex-col gap-2 rounded-xl border border-line bg-panel p-3.5 text-xs shadow-pop">
            {parts.map((p, i) => (
              <span key={p} className="flex items-center gap-2">
                <Led on={i === 0} /> {p}
              </span>
            ))}
            <span className="text-ink-2">{tr('Local file first, then the official YouTube player, then the Apple Music preview.')}</span>
            {note && <span className="text-ink-2">{note}</span>}
            <FindVersions tracks={waiting} />
          </div>
        </>
      )}
    </>
  )
}

/** A band's line of facts, then what plays in full of `tracks`; its detail opens under the line, as wide at most.
 *  `note`: what else the page has to say of the list, in the detail (a phone has no tooltip). */
export function Facts({ tracks, note, children }: { tracks: LibraryTrack[]; note?: string; children: ReactNode }) {
  return (
    <span className="relative flex min-w-0 items-center gap-2.5">
      <span className="min-w-0 truncate phone:whitespace-normal">{children}</span>
      <Playability tracks={tracks} note={note} />
    </span>
  )
}

export function SongsView() {
  const { tracks, filter, setFilter, sort, setSort, go, stats: allPlays, seed } = useStore(useShallow(({ tracks, filter, setFilter, sort, setSort, go, stats, seed }) => ({ tracks, filter, setFilter, sort, setSort, go, stats, seed })))
  const plays = readsPlays(sort) ? allPlays : undefined
  const query = useStore(pageQuery)
  const browser = useSettings((s) => s.settings.columnBrowser)
  const picks = useBrowse()
  const stats = useMemo(() => libraryStats(tracks), [tracks])
  const reading = useScan((s) => s.progress)
  const clean = useExplicit(tracks)
  const music = useMemo(() => musicOnly(clean.kept), [clean])
  const found = useMemo(() => filterTracks(music.kept, query, filter), [music, query, filter])
  // Column browser: its panes over what the search and the chips found; the list = what they picked.
  const browsed = useMemo(() => (browser && tracks.length ? browse(found, picks) : null), [browser, tracks.length, found, picks])
  // The fold follows the search, the source chips and the panes too.
  const hidden = useMemo(() => {
    const h = filterTracks(music.hidden, query, filter)
    return browsed ? inPicks(h, browsed) : h
  }, [music, query, filter, browsed])
  const shown = useMemo(() => sortTracks(browsed ? browsed.songs : found, sort, { stats: plays, seed }), [browsed, found, sort, plays, seed])
  const parts = usePageParts('songs')
  // A pane's double-click or Enter: its songs in the list's order.
  const playSorted = useCallback((list: LibraryTrack[]) => usePlayer.getState().playTracks(sortTracks(list, sort, { stats: plays, seed }), 0), [sort, plays, seed])

  const blocks: Record<string, ReactNode> = {
    toolbar: (
      <div className="flex shrink-0 flex-col pb-3">
        <SourceChips tracks={tracks} value={filter} onChange={setFilter} />
      </div>
    ),
    browser: browsed && <ColumnBrowser b={browsed} play={playSorted} />,
    list: (
      <>
        <HiddenVideos tracks={hidden} />
        <HiddenExplicit tracks={filterTracks(clean.hidden, query, filter)} />
        <TrackTable
          tracks={shown}
          sort={sort}
          onSort={setSort}
          askedFor={JSON.stringify([query, filter, sort, seed, browser && picks])}
          empty={
            tracks.length === 0 ? (
              <div className="flex flex-col items-center gap-3">
                <p className="text-base text-ink">{tr('Your library is empty')}</p>
                <p>{tr('Import your YouTube Music playlists: sign in with Google in Accounts, they come in on their own.')}</p>
                <Button onClick={() => go({ name: 'settings', section: 'sources' })}>{tr('Import from YouTube Music')}</Button>
                <p className="text-xs">{phoneApp ? tr('Or add a music folder in Accounts, paste a YouTube or Spotify playlist link, or search in Add music.') : tr('Or add a music folder in Accounts, paste a YouTube or Spotify playlist link (Ctrl+V), or search in Add music.')}</p>
              </div>
            ) : (
              tr('No matching songs.')
            )
          }
        />
      </>
    ),
  }

  return (
    <>
      <PageHeader
        // The sidebar's tile, at the band's size.
        art={(size) => (
          <span aria-hidden className="grid place-items-center rounded-cover bg-ink text-bg" style={{ width: size, height: size }}>
            <MusicNotes weight="fill" size={size * 0.4} />
          </span>
        )}
        kicker={tr('Library')}
        title={tr('Songs')}
        sub={
          <Facts tracks={shown}>
            {reading ? (
              tr('Reading your files… {done} of {total}', { done: formatCount(reading[0]), total: formatCount(reading[1]) })
            ) : (
              <>
                {trn(shown.length, '{n} song', '{n} songs')} · {totalTime(shown)}
                {stats.sources > 1 && <span className="phone:hidden"> · {tr('{pct}% linked', { pct: stats.linkedPct })}</span>}
              </>
            )}
          </Facts>
        }
        actions={
          <>
            <PlayAll tracks={shown} />
            <ShuffleRound tracks={shown} />
            <AutoDjRound tracks={shown} />
            <DuplicatesButton />
          </>
        }
        side={
          <>
            <SortMenu />
            <ColumnsButton extra={() => [browserEntry()]} />
          </>
        }
      />
      {parts.map((part) => (
        <ArrangePart key={part} owner="songs" part={part}>
          {blocks[part]}
        </ArrangePart>
      ))}
    </>
  )
}

export function PlaylistView({ id }: { id: number }) {
  const { playlists, playlistTracks, playlistReading, playlistSort, setPlaylistSort, editPlaylist, stats: allPlays, seed } = useStore(useShallow(({ playlists, playlistTracks, playlistReading, playlistSort, setPlaylistSort, editPlaylist, stats, seed }) => ({ playlists, playlistTracks, playlistReading, playlistSort, setPlaylistSort, editPlaylist, stats, seed })))
  const stats = readsPlays(playlistSort) ? allPlays : undefined
  const query = useStore(pageQuery)
  const playlist = playlists.find((p) => p.id === id)
  const ytOn = useStore((s) => s.status.youtube.connected)
  const newestFirst = playlist?.newestFirst ?? false
  // Your own playlists show what you put in them (their rows are edited by position); imports set non-music aside,
  // and explicit songs when asked.
  const clean = useExplicit(playlistTracks)
  const music = useMemo(() => (playlist?.custom ? { kept: clean.kept, hidden: [] } : musicOnly(clean.kept)), [clean, playlist?.custom])
  const hidden = useMemo(() => filterTracks(music.hidden, query, 'all'), [music, query])
  const shown = useMemo(() => sortTracks(filterTracks(music.kept, query, 'all'), playlistSort, { stats, seed, positional: true, newestFirst }), [music, query, playlistSort, stats, seed, newestFirst])
  const sharing = useStore((s) => s.sharing === id)
  const closeShare = useCallback(() => useStore.setState({ sharing: null }), [])
  // Band in the tint of the first song's cover (the playlist's own picture aside).
  const tint = useCoverTint(playlistTracks[0] && trackArt(playlistTracks[0])[0])
  if (!playlist) return null
  // Add songs: to the panel under the list, its field ready.
  const addSongs = () => {
    const field = document.getElementById(FIT_FIELD)
    field?.scrollIntoView({ behavior: 'smooth', block: 'center' })
    field?.focus({ preventScroll: true })
  }
  return (
    <>
      <PageHeader
        onContextMenu={onMenu(() => playlistMenu(playlist))}
        art={(size) => <PlaylistCover p={playlist} size={size} big />}
        tint={tint}
        backdrop={
          <Suspense fallback={null}>
            <PlaylistBackdrop p={playlist} />
          </Suspense>
        }
        kicker={playlist.custom ? tr('Your playlist') : tr('Playlist · {source} · imported', { source: tr(sourceLabel[playlist.source]) })}
        title={playlist.name}
        onRename={playlist.custom ? (name) => void editPlaylist({ type: 'rename', id, name }) : undefined}
        sub={
          <span className="flex flex-col gap-1">
            <Facts tracks={playlistTracks}>{`${trn(playlistShownCount(playlist.trackCount, playlistTracks.length, music.kept.length), '{n} song', '{n} songs')} · ${totalTime(music.kept)}`}</Facts>
            <KeptProgress target={{ playlist: playlistKey(playlist) }} />
          </span>
        }
        // Spotify's policy: a theme can't leave it out.
        notice={playlist.source === 'spotify' && !playlist.custom && <SpotifyAttribution sourceId={playlist.sourceId} />}
        actions={
          <>
            <PlayAll tracks={shown} />
            <ShuffleRound tracks={shown} />
            {playlist.custom && (
              // The phone, or a narrow band with Keep offline after it: the icon alone, so the row holds on one line.
              <Button variant="ghost" title={tr('Add songs')} className="phone:border-transparent! phone:px-2! phone:text-ink-2 @max-3xl/band:has-[+[aria-pressed]]:border-transparent! @max-3xl/band:has-[+[aria-pressed]]:px-2!" onClick={addSongs}>
                <Plus size={15} className="phone:size-5.5 @max-3xl/band:in-[:has(+[aria-pressed])]:size-5.5" /> <span className="phone:sr-only @max-3xl/band:in-[:has(+[aria-pressed])]:sr-only">{tr('Add songs')}</span>
              </Button>
            )}
            <KeepButton target={{ playlist: playlistKey(playlist) }} name={playlist.name} />
            <RoundButton label={tr('Share playlist')} kind="plain" onClick={() => useStore.setState({ sharing: id })} disabled={!playlistTracks.length}>
              <ShareNetwork size={17} />
            </RoundButton>
            {/* The phone: in the menu alone, the row is full. */}
            {ytOn && hasDetails(playlist) && (
              <RoundButton label={tr('Edit on YouTube Music…')} kind="plain" className="phone:hidden" onClick={() => editPlaylistDetails(id)}>
                <PencilSimple size={17} />
              </RoundButton>
            )}
            {/* Export, duplicate, rename, delete: the playlist's own menu, as on a right-click. */}
            <RoundButton label={tr('More')} kind="plain" onClick={(e) => openMenu(e, playlistMenu(playlist))}>
              <DotsThree size={20} weight="bold" />
            </RoundButton>
          </>
        }
        side={
          <>
            <SortMenu playlist />
            <ColumnsButton />
          </>
        }
      />
      <HiddenVideos tracks={hidden} />
      <HiddenExplicit tracks={filterTracks(clean.hidden, query, 'all')} />
      {sharing && <SharePanel id={id} name={playlist.name} onClose={closeShare} />}
      <TrackTable tracks={shown} sort={playlistSort} onSort={setPlaylistSort} askedFor={JSON.stringify([query, playlistSort, seed])} empty={playlistReading ? <LoadingMark kind="playlist" /> : playlist.custom ? tr('Empty playlist: add songs below, or from Songs with the “Add to playlist” button.') : tr('No songs.')} editId={playlist.custom && !query && playlistSort === 'manual' && !clean.hidden.length ? id : undefined} playlistId={id} footer={playlist.custom && <SongsThatFit id={id} songs={playlistTracks} />} />
    </>
  )
}

/** The account's own albums or artists on YouTube Music. */
function SavedOnYouTube({ part }: { part: YtmLibraryPart }) {
  const signedIn = useStore((s) => s.status.youtube.connected)
  return signedIn && <Button variant="ghost" onClick={() => useStore.getState().go({ name: 'ytmLibrary', part })}>{tr('Saved on YouTube Music')}</Button>
}

export function AlbumsView() {
  const { tracks, go, albumView: v, stats, seed } = useStore(useShallow(({ tracks, go, albumView, stats, seed }) => ({ tracks, go, albumView, stats, seed })))
  const query = useStore(pageQuery)
  const all = useMemo(() => withoutBooks(tracks).filter((t) => t.album), [tracks])
  const plays = readsPlays(v.sort) ? stats : undefined
  const albums = useMemo(() => orderGroups(groupAlbums(filterTracks(all, query, v.filter)).map((g) => ({ ...g, name: g.album })), v.sort, { size: v.size, stats: plays, seed }), [all, query, v, plays, seed])
  const parts = usePageParts('albums')
  const phone = usePhone()
  const blocks: Record<string, ReactNode> = {
    toolbar: <GroupBar page="albumView" tracks={all} />,
    list:
      albums.length === 0 ? (
        <EmptyState icon={VinylRecord} title={all.length ? tr('No matching albums.') : tr('No albums yet.')} />
      ) : (
        // Media/Card in a grid: the cards' padding is the gap, covers line up with the title.
        <VirtualGrid
          items={albums}
          itemKey={(a) => `${a.album}\u0000${a.artist}`}
          // The phone: two columns, not one cover a screen wide.
          min={phone ? 160 : 200}
          gapX={0}
          gapY={0}
          className="-mx-3 pb-6"
          render={(a) => (
            <div onContextMenu={onMenu(() => albumMenu(a.tracks, [keepItem(a, a.album), '-', { id: 'goToArtist', label: tr('Go to artist'), icon: <MicrophoneStage size={16} />, onSelect: () => go({ name: 'artist', artist: a.artist }) }]))} className="group relative rounded-lg p-3 transition-colors hover:bg-raised">
              <button onClick={() => go({ name: 'album', album: a.album, artist: a.artist })} className="flex w-full flex-col gap-2.5 text-start">
                <span className="relative aspect-square w-full">
                  <Cover title={a.album} art={firstArt(a.tracks)} size={176} className="size-full! text-[1.75rem]!" />
                </span>
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="truncate text-base font-medium">{a.album}</span>
                  <span className="truncate text-[0.8125rem] text-ink-3">
                    {artistName(a.artist)} · {trn(a.tracks.length, '{n} track', '{n} tracks')}
                  </span>
                </span>
              </button>
              {/* Over the cover's bottom right, whatever the card's width. */}
              <span className="pointer-events-none absolute inset-x-3 top-3 aspect-square">
                <RoundButton label={tr('Play {title}', { title: a.album })} kind="primary" size="md" className="pointer-events-auto absolute end-2.5 bottom-2.5 translate-y-2 opacity-0 shadow-[0_8px_16px_rgb(0_0_0/0.3)] group-hover:translate-y-0 group-hover:opacity-100 focus:translate-y-0 focus:opacity-100" onClick={() => playAlbum(a.tracks)}>
                  <Play weight="fill" size={16} />
                </RoundButton>
              </span>
            </div>
          )}
        />
      ),
  }
  return (
    <>
      <PageHeader title={tr('Albums')} sub={trn(albums.length, '{n} album', '{n} albums')} actions={<SavedOnYouTube part="albums" />} />
      {parts.map((part) => (
        <ArrangePart key={part} owner="albums" part={part}>
          {blocks[part]}
        </ArrangePart>
      ))}
    </>
  )
}

export function ArtistsView() {
  const { tracks, go, artistView: v, stats, seed } = useStore(useShallow(({ tracks, go, artistView, stats, seed }) => ({ tracks, go, artistView, stats, seed })))
  const query = useStore(pageQuery)
  const all = useMemo(() => withoutBooks(tracks), [tracks])
  const plays = readsPlays(v.sort) ? stats : undefined
  const artists = useMemo(() => orderGroups(groupArtists(filterTracks(all, query, v.filter)).map((g) => ({ ...g, name: g.artist })), v.sort, { size: v.size, stats: plays, seed }), [all, query, v, plays, seed])
  const parts = usePageParts('artists')
  const blocks: Record<string, ReactNode> = {
    toolbar: <GroupBar page="artistView" tracks={all} />,
    list: (
      <>
      {artists.length === 0 && <EmptyState icon={MicrophoneStage} title={tr('No matching artists.')} />}
      <VirtualList items={artists} rowHeight={57} className="-mx-2 px-2 pb-6">
        {(a, i) => (
          <div role="listitem" key={a.artist} onContextMenu={onMenu(() => tracksMenu(a.tracks))} className="h-full">
            <button onClick={() => go({ name: 'artist', artist: a.artist })} className="flex h-full w-full items-center gap-4 rounded-md px-2 text-start transition-colors hover:bg-raised">
              <span className="min-w-8 text-end text-[0.8125rem] text-ink-3 tabular-nums">{i + 1}</span>
              <Cover artist title={a.artist} art={trackArt(a.cover)} size={40} className="rounded-full!" />
              {/* The counts leave the name no room (a phone, a large text): they go under it. */}
              <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-4">
                <span className="grow basis-14 truncate text-sm font-medium">{artistName(a.artist)}</span>
                <span className="text-[0.8125rem] text-ink-3">
                  {trn(a.count, '{n} track', '{n} tracks')} · {trn(a.albums, '{n} album', '{n} albums')}
                  {v.sort === 'most-played' && ` · ${trn(groupStats(a, stats).plays, '{n} play', '{n} plays')}`}
                </span>
              </span>
            </button>
          </div>
        )}
      </VirtualList>
      </>
    ),
  }
  return (
    <>
      <PageHeader title={tr('Artists')} sub={trn(artists.length, '{n} artist', '{n} artists')} actions={<SavedOnYouTube part="artists" />} />
      {parts.map((part) => (
        <ArrangePart key={part} owner="artists" part={part}>
          {blocks[part]}
        </ArrangePart>
      ))}
    </>
  )
}
