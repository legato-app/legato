import { ArrowDown, ArrowUp, CaretDown, CaretUp, Clock, DotsThreeVertical, Heart, ListPlus, Play, Queue, X } from '@phosphor-icons/react'
import { PlayingMark } from '../player/PlayingMark'
import { artistName } from '../../shared/artistName'
import { useShallow } from 'zustand/react/shallow'
import { useVirtualizer } from '@tanstack/react-virtual'
import { Fragment, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'
import { PageLayout } from '../../shared/ui/pageLayout'
import { orderColumns } from '../../shared/theme/layout'
import { COLUMN_NAMES } from '../../shared/ui/columnNames'
import { ArrangePart } from '../../app/ArrangePart'
import { usePlaysOnClick } from '../../app/oneClick'
import { useSettings } from '../../app/settings'
import type { LibraryTrack, Source } from '../../shared/api'
import { formatCount, formatDuration } from '../../shared/format'
import { COLUMNS, type Column } from '../../shared/theme/theme'
import type { Sort } from './filter'
import { RoundButton } from '../../shared/ui/controls'
import { trackArt } from '../../shared/art'
import { onMenu, openMenu, type MenuEntry } from '../../shared/ui/ContextMenu'
import { trackMenu, tracksMenu } from '../menus'
import { Cover } from '../../shared/ui/Cover'
import { SourceIcon } from '../../shared/ui/SourceIcon'
import { Stars } from '../../shared/ui/Stars'
import { useStore } from '../../app/store'
import { isFull } from '../player/sources'
import { playSong } from '../player/playSong'
import { canPlay, isRemote, usePlayer } from '../player/store'
import { toggleLike, useIsLiked } from '../player/like'
import { AddToPlaylist } from './AddToPlaylist'
import { removeRows, removeTrackFromPlaylist } from './edits'
import { libraryRows } from './libraryRows'
import { rowsHolding } from './holding'
import { dragSource, landing, useDrag, useDropTarget } from '../../shared/ui/drag'
import { all, follow, NONE, pick, picked, pickedRows, rowsTakeKey, step, type Selection } from './selection'
import { tr, trn, dateLocale } from '../../shared/i18n/i18n'
import { pop } from '../../shared/motion'
import { usePhone, useShort } from '../../shared/phone'
import { numberColumn, useTextZoom } from '../../shared/textZoom'
import { fitColumns } from './fitColumns'
import { KeptMark } from '../offline/KeepOffline'

const ROW = { compact: 40, comfort: 52, airy: 64 }
const PHONE_ROW = 60
const HEADING = 44
const order: Source[] = ['spotify', 'youtube', 'apple', 'server', 'local']
const onControl = (e: React.MouseEvent) => e.target instanceof Element && !!e.target.closest('button, a, input, [role="menu"], [role="slider"]')
// Title, artist and album share the room 2:1:1, so a narrow window never squeezes the title out.
const width: Record<Column, string> = { album: 'minmax(0,1fr)', year: '44px', genre: 'minmax(0,0.6fr)', bpm: '44px', key: '44px', sources: '76px', plays: '52px', rating: '72px', added: '92px', duration: '52px' }
/** Header click sorts: first click → first sort, again → the second (reverse). Sources can't sort. */
/** "23 Oct", "12 Mar 2025"; nothing when unknown (added before the app kept dates). */
const addedDate = (at?: number | null) => {
  if (!at) return ''
  const d = new Date(at * 1000)
  return d.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short', year: d.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}
/** Columns button and right-click on a list's header: columns, row size, covers; `extra`: the page's own. */
export function columnsMenu(extra: MenuEntry[] = []): MenuEntry[] {
  const { settings: s, update } = useSettings.getState()
  const toggle = (c: Column) => update({ columns: s.columns.includes(c) ? s.columns.filter((x) => x !== c) : COLUMNS.filter((x) => x === c || s.columns.includes(x)) })
  return [
    ...COLUMNS.map((c) => ({ label: tr(COLUMN_NAMES[c]), checked: s.columns.includes(c), onSelect: () => toggle(c) })),
    '-',
    {
      label: tr('Density'),
      items: (['compact', 'comfort', 'airy'] as const).map((d) => ({ label: tr({ compact: 'Compact', comfort: 'Comfortable', airy: 'Airy' }[d]), checked: s.density === d, onSelect: () => update({ density: d }) })),
    },
    { label: tr('Covers in lists'), checked: s.listCovers, onSelect: () => update({ listCovers: !s.listCovers }) },
    ...extra,
  ]
}
const headSorts: Partial<Record<Column | 'title', [Sort, Sort]>> = { title: ['title', 'title-desc'], album: ['album', 'album'], year: ['year', 'year-new'], genre: ['genre', 'genre'], bpm: ['bpm', 'bpm-fast'], plays: ['most-played', 'most-played'], rating: ['rating', 'rating'], added: ['added-new', 'added-old'], duration: ['duration', 'duration-short'] }

/**
 * Virtualized: only visible rows hit the DOM, so 50k tracks stay smooth. editId = custom playlist shown unfiltered
 * (positions = indexes); playlistId = the playlist shown however it is sorted (removing songs from it, by song then). rowActions = extra hover buttons;
 * rowActionCount = the most of them a row has when they are icons: a column as wide on every row and on the header.
 * Like a file list: Ctrl+click / Shift+click pick several songs (a bar offers what to do with them), the list is one
 * tab stop (↑ ↓ Home End Page↑ Page↓ move, Shift extends, Enter plays, Ctrl+A all, Esc clears, Delete removes from a
 * custom playlist). Songs drag to a playlist in the sidebar, or to another row of the custom playlist shown.
 * askedFor = what the user asked the page to list (text, filter, sort…), as one string: while it stays the same, a
 * refreshed list keeps its selection. Without it, any new list starts with none.
 * headings = a line of words over some rows, by row (the days of a history): one map per list, not a new one per render.
 */
export function TrackTable({ tracks, headings, empty, editId, playlistId = editId, rowActions, rowActionCount = 0, sort, onSort, askedFor, footer }: { tracks: LibraryTrack[]; headings?: Map<number, string>; empty: React.ReactNode; editId?: number; playlistId?: number; rowActions?: (t: LibraryTrack) => React.ReactNode; rowActionCount?: number; sort?: Sort; onSort?: (s: Sort) => void; askedFor?: string; footer?: React.ReactNode }) {
  const scroller = useRef<HTMLDivElement>(null)
  const { density, columns, listCovers } = useSettings(useShallow((s) => ({ density: s.settings.density, columns: s.settings.columns, listCovers: s.settings.listCovers })))
  // Rows are laid out in px: they grow with a text made larger from outside (the system's), or its lines would run into the next row.
  const zoom = useTextZoom()
  const play = playSong
  const editPlaylist = useStore((s) => s.editPlaylist)
  const playingId = usePlayer((s) => s.now?.trackId)
  const stats = useStore((s) => s.stats)
  const rate = useStore((s) => s.rate)
  const isLiked = useIsLiked()
  // Phone layout: the song, its artist under it and More, no header; one tap plays (no hover, no double click).
  const phone = usePhone()
  const short = useShort()
  const single = usePlaysOnClick()
  // The rows' width, the scroller's (its vertical scrollbar off: the whole grid's kept a column that didn't fit, a
  // sideways scrollbar, the owner's report 2026-11-06). A narrow one (small window, a pane beside it) drops the least
  // needed columns (fitColumns).
  const [listWidth, setListWidth] = useState(0)
  const measure = useCallback((el: HTMLDivElement | null) => {
    scroller.current = el
    if (!el) return
    const seen = new ResizeObserver(([e]) => setListWidth(Math.round(e.contentRect.width)))
    seen.observe(el)
    return () => seen.disconnect()
  }, [])
  // Rows' own padding (px-2) off; edit mode's buttons take more room.
  const actionsWidth = editId ? 188 : 96 + 30 * rowActionCount
  const fit = fitColumns(columns, density === 'compact', listWidth && listWidth - 16, actionsWidth)
  // Compact: artist in its own column (what listeners ask, docs/design.md); taller rows keep it under the title.
  const artistCol = fit.artistCol && !phone
  const tight = fit.tight && !phone
  // A finger's row on the phone: two lines with room between songs, whatever the density. Compact with the artist under
  // the title (a narrow list): comfort's height, room for both lines.
  const row = Math.round(zoom * (phone ? Math.max(ROW[density], PHONE_ROW) : density === 'compact' && !artistCol ? ROW.comfort : ROW[density]))
  const heading = Math.round(zoom * HEADING)
  const virtual = useVirtualizer({ count: tracks.length, getScrollElement: () => scroller.current, estimateSize: (i) => row + (headings?.has(i) ? heading : 0), overscan: 12 })
  // New row height (density, a list narrowed or widened): the rows are laid out again.
  useEffect(() => virtual.measure(), [row, headings, virtual])
  // Selection belongs to the list it was made in: another list (filter, sort, other page) starts with none, the same
  // one refreshed (a rating, a play, a sync) keeps the songs still in it.
  const [held, setHeld] = useState<{ list: LibraryTrack[]; sel: Selection; askedFor?: string }>({ list: tracks, sel: NONE, askedFor })
  if (held.askedFor !== askedFor) setHeld({ list: tracks, sel: NONE, askedFor })
  const sel = useMemo(() => (held.list === tracks ? held.sel : askedFor !== undefined && held.askedFor === askedFor ? follow(held.sel, held.list, tracks) : NONE), [held, tracks, askedFor])
  const choose = (next: Selection) => {
    setHeld({ list: tracks, sel: next, askedFor })
    if (next.cursor !== null) virtual.scrollToIndex(next.cursor, { align: 'auto' })
  }
  const chosen = sel.ids.size > 1 ? picked(sel, tracks, !!headings) : []
  // Custom playlist: a song dragged onto another row of it moves there (pointer drag, shared/ui/drag.ts).
  const dropId = `list-${editId ?? 'none'}`
  useDropTarget(
    dropId,
    editId === undefined
      ? null
      : {
          accepts: (d) => d.kind === 'tracks' && d.from?.playlist === editId,
          drop: (d, slot) => {
            if (d.kind !== 'tracks' || !d.from || slot === null) return
            const to = landing(d.from.row, slot)
            if (to !== d.from.row) void editPlaylist({ type: 'move', id: editId, from: d.from.row, to })
          },
        },
  )
  const dropAt = useDrag((s) => (s.target === dropId ? s.slot : null))
  const draggedRow = useDrag((s) => (s.data?.kind === 'tracks' && s.data.from && s.data.from.playlist === editId ? s.data.from.row : null))
  // Several songs leave an own playlist sorted or searched too (an imported one gives each up from its own menu).
  const removable = useStore((s) => playlistId !== undefined && s.playlists.some((p) => p.id === playlistId && p.custom))
  // In the playlist's own order the rows picked; sorted or searched, every row holding a picked song.
  const removeChosen = () => {
    const rows = editId !== undefined ? pickedRows(sel, tracks) : rowsHolding(useStore.getState().orders[playlistId!] ?? [], [...sel.ids])
    // Refused: the songs stay picked for the next try.
    if (removable) void removeRows(playlistId!, rows).then((gone) => gone && choose(NONE))
  }
  const onKey = (e: React.KeyboardEvent) => {
    if (!rowsTakeKey(e.key, e.target as Element, e.currentTarget)) return
    const at = sel.cursor ?? -1
    const page = Math.max(1, Math.floor((scroller.current?.clientHeight ?? row) / row) - 1)
    const to: Record<string, number> = { ArrowDown: at + 1, ArrowUp: Math.max(0, at - 1), Home: 0, End: tracks.length - 1, PageDown: at + page, PageUp: Math.max(0, at - page) }
    if (e.key in to && !e.altKey && !e.ctrlKey) {
      e.preventDefault()
      return choose(step(sel, tracks, to[e.key], e.shiftKey))
    }
    if (e.key === 'a' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      return choose(all(tracks))
    }
    if (e.key === 'Escape' && sel.ids.size) return choose({ ...NONE, cursor: sel.cursor })
    if (e.key === 'Enter' && sel.cursor !== null && canPlay(tracks[sel.cursor])) return play(tracks, sel.cursor)
    if (e.key === 'Delete' && removable && sel.ids.size) removeChosen()
  }
  // Mockup order: the hover actions and the heart sit right before the time (last column).
  // The theme's column order (Time stays apart, after the hover actions).
  const ordered = orderColumns(useContext(PageLayout).lists?.columns, fit.columns)
  const lead = phone ? [] : ordered.filter((c) => c !== 'duration')
  const tail = !phone && ordered.includes('duration') ? (['duration'] as const) : []
  const number = `${numberColumn(tracks.length, phone ? 24 : 32, zoom)}px`
  const grid = { gridTemplateColumns: phone ? `${number} minmax(0,1fr) max-content` : [number, 'minmax(0,2fr)', ...(artistCol ? ['minmax(0,1fr)'] : []), ...lead.map((c) => width[c]), tight ? '1.75rem' : rowActions && !rowActionCount ? 'max-content' : `${actionsWidth}px`, ...tail.map((c) => width[c])].join(' ') }
  // A compact row grown to two lines takes comfort's cover with its height.
  const cover = density === 'compact' && artistCol ? 28 : density === 'airy' ? 46 : 36
  const cell = (t: LibraryTrack, c: Column) =>
    c === 'album' ? (
      <span key={c} role="gridcell" className="truncate text-sm text-ink-2">
        {t.album}
      </span>
    ) : c === 'year' ? (
      <span key={c} role="gridcell" className="text-end text-xs text-ink-3 tabular-nums">
        {t.year}
      </span>
    ) : c === 'bpm' || c === 'key' ? (
      <span key={c} role="gridcell" className="text-end text-xs text-ink-3 tabular-nums">
        {c === 'bpm' ? t.bpm : t.key}
      </span>
    ) : c === 'genre' ? (
      <span key={c} role="gridcell" className="truncate text-sm text-ink-2">
        {t.genre}
      </span>
    ) : c === 'plays' ? (
      <span key={c} role="gridcell" className="text-end text-xs text-ink-3 tabular-nums">
        {stats[t.id]?.[0] ? formatCount(stats[t.id][0]) : ''}
      </span>
    ) : c === 'rating' ? (
      // Unrated: shown on hover, like the heart. A song outside the library has no rating to keep.
      <span key={c} role="gridcell" className="flex items-center">
        {!isRemote(t) && <Stars value={stats[t.id]?.[2] ?? 0} onChange={(half) => void rate(t.id, half)} size={13} className={stats[t.id]?.[2] ? '' : 'opacity-0 group-hover:opacity-100 focus-visible:opacity-100'} />}
      </span>
    ) : c === 'added' ? (
      <span key={c} role="gridcell" className="text-end text-xs text-ink-3 tabular-nums">
        {addedDate(t.addedAt)}
      </span>
    ) : c === 'sources' ? (
      <span key={c} role="gridcell" className="flex items-center gap-2 text-ink-3">
        {order.filter((s) => t.ids[s]).map((s) => (
          <SourceIcon key={s} source={s} size={13} brand />
        ))}
      </span>
    ) : (
      <span key={c} role="gridcell" className="text-end text-[0.8125rem] text-ink-2 tabular-nums">
        {formatDuration(t.durationMs)}
      </span>
    )

  // Three songs at least (all of a shorter list: no empty box in a fold of hidden songs), under the column header (36 + 8 px,
  // in rem; none on the phone or a low screen): a short screen or large text left the list no height at all. The page scrolls
  // then (App.tsx).
  const leastRows = Math.min(3, Math.max(tracks.length, 1))
  const leastHeight = phone || short ? leastRows * row : `calc(2.75rem + ${leastRows * row}px)`

  return (
    <div role="grid" aria-rowcount={tracks.length} aria-multiselectable className="flex flex-1 flex-col" style={{ minHeight: leastHeight }}>
      {chosen.length > 0 && (
        <div className="mb-2 flex shrink-0 flex-wrap items-center gap-1.5 rounded-xl border border-line bg-raised px-3 py-1.5">
          <span className="me-auto text-[0.8125rem] font-semibold">{trn(chosen.length, '{n} song selected', '{n} songs selected')}</span>
          <RoundButton label={tr('Play')} kind="plain" size="sm" onClick={() => (chosen.length > 1 ? usePlayer.getState().playTracks(chosen, 0) : void play(chosen, 0))}>
            <Play size={14} weight="fill" />
          </RoundButton>
          <RoundButton label={tr('Play next')} kind="plain" size="sm" onClick={() => usePlayer.getState().enqueue(chosen, true)}>
            <Queue size={15} />
          </RoundButton>
          <RoundButton label={tr('Add to queue')} kind="plain" size="sm" onClick={() => usePlayer.getState().enqueue(chosen, false)}>
            <ListPlus size={15} />
          </RoundButton>
          <AddToPlaylist trackIds={() => libraryRows(chosen)} label={tr('Add {n} songs to a playlist', { n: chosen.length })} />
          {editId !== undefined && (
            <RoundButton label={tr('Remove from playlist')} kind="plain" size="sm" onClick={removeChosen}>
              <X size={14} />
            </RoundButton>
          )}
          <button onClick={() => choose(NONE)} className="rounded-full px-2.5 py-1 text-xs font-medium text-ink-2 hover:bg-bg hover:text-ink">
            {tr('Clear selection')}
          </button>
        </div>
      )}
      <div role="row" onContextMenu={onMenu(columnsMenu)} className="mb-2 grid h-9 shrink-0 items-center gap-4 border-b border-line px-2 phone:hidden short:hidden" style={grid}>
        <span role="columnheader" className="text-end text-xs text-ink-3">#</span>
        <Head label={tr('Title')} sorts={headSorts.title} sort={sort} onSort={onSort} />
        {artistCol && <Head label={tr('Artist')} sorts={['artist', 'artist']} sort={sort} onSort={onSort} />}
        {lead.map((c) => (
          <ArrangePart key={c} owner="columns" part={c}>
            <Head label={tr(COLUMN_NAMES[c])} sorts={headSorts[c]} sort={sort} onSort={onSort} right={c === 'plays'} />
          </ArrangePart>
        ))}
        <span />
        {tail.map((c) => (
          <Head key={c} label={tr(COLUMN_NAMES[c])} icon={<Clock size={14} />} sorts={headSorts[c]} sort={sort} onSort={onSort} right />
        ))}
      </div>
      {tracks.length === 0 ? (
        <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          <div className="grid flex-1 place-items-center p-10 text-center text-ink-2">{empty}</div>
          {footer}
        </div>
      ) : (
        <div
          ref={measure}
          tabIndex={0}
          aria-label={tr('Songs')}
          aria-activedescendant={sel.cursor !== null ? `row-${sel.cursor}` : undefined}
          onKeyDown={onKey}
          // Tabbed into: the cursor on the first row in sight. Not on a click (it picks its own row): a cursor put at row 0
          // here scrolled to the top first, and the click missed its song (the owner's report, 2026-11-06).
          onFocus={(e) => sel.cursor === null && tracks.length && e.currentTarget.matches(':focus-visible') && choose({ ...NONE, cursor: virtual.range?.startIndex ?? 0 })}
          data-list
          data-drop={dropId}
          className="min-h-0 flex-1 overflow-y-auto outline-none"
        >
          <div className="relative" style={{ height: virtual.getTotalSize() }}>
            {virtual.getVirtualItems().map((v) => {
              const t = tracks[v.index]
              const on = t.id === playingId
              const playable = canPlay(t)
              const isPicked = sel.ids.has(t.id)
              const over = headings?.get(v.index)
              return (
                <Fragment key={v.key}>
                {over !== undefined && (
                  <h2 id={`heading-${v.index}`} className="kicker group-title absolute inset-x-0 flex items-end px-2 pb-2" style={{ height: heading, transform: `translateY(${v.start}px)` }}>
                    {over}
                  </h2>
                )}
                <div
                  id={`row-${v.index}`}
                  aria-describedby={over === undefined ? undefined : `heading-${v.index}`}
                  role="row"
                  aria-selected={isPicked}
                  data-cursor={sel.cursor === v.index || undefined}
                  // Row buttons (add to playlist, move…) act on their own, they don't also play. Ctrl / Shift pick.
                  onClick={(e) => {
                    if (onControl(e)) return
                    if (e.ctrlKey || e.metaKey) return choose(pick(sel, tracks, v.index, 'toggle'))
                    if (e.shiftKey) return choose(pick(sel, tracks, v.index, 'range'))
                    choose(pick(sel, tracks, v.index, 'only'))
                    if (single && playable) play(tracks, v.index)
                  }}
                  onDoubleClick={(e) => !single && playable && !onControl(e) && !e.ctrlKey && !e.shiftKey && play(tracks, v.index)}
                  onContextMenu={onMenu(() =>
                    isPicked && chosen.length > 1
                      ? tracksMenu(chosen, removable ? ['-', { id: 'removeFromPlaylist', label: trn(chosen.length, 'Remove {n} song from playlist', 'Remove {n} songs from playlist'), icon: <X size={16} />, danger: true, onSelect: removeChosen }] : [])
                      : trackMenu(t, { list: tracks, index: v.index, playlistId, position: editId === undefined ? undefined : v.index }),
                  )}
                  data-slot={v.index}
                  onPointerDown={dragSource(
                    () => ({ kind: 'tracks', songs: isPicked && chosen.length > 1 ? chosen : [t], from: editId !== undefined && !(isPicked && chosen.length > 1) ? { playlist: editId, row: v.index } : undefined }),
                    () => (isPicked && chosen.length > 1 ? trn(chosen.length, '{n} song', '{n} songs') : t.title),
                  )}
                  className={`group absolute inset-x-0 grid items-center gap-4 rounded-md px-2 phone:gap-2 phone:px-0 ${playable && single ? 'cursor-pointer' : ''} ${isPicked ? 'bg-line' : 'hover:bg-raised'} ${dropAt === v.index ? 'shadow-[inset_0_2px_0_var(--ink)]' : dropAt === v.index + 1 && v.index === tracks.length - 1 ? 'shadow-[inset_0_-2px_0_var(--ink)]' : ''} ${draggedRow === v.index ? 'opacity-40' : ''}`}
                  style={{ ...grid, height: row, transform: `translateY(${v.start + (over === undefined ? 0 : heading)}px)` }}
                >
                  {/* Number, or the sky blue mark of the song playing; hovered: its play button. */}
                  <span role="gridcell" className="flex justify-end text-[0.8125rem] text-ink-3 tabular-nums">
                    <span className={playable ? 'group-focus-within:hidden group-hover:hidden' : ''}>
                      {on ? (
                        <PlayingMark />
                      ) : (
                        v.index + 1
                      )}
                    </span>
                    {playable && (
                      <RoundButton label={tr('Play {title}', { title: t.title })} kind="plain" size="xs" className="-my-1 -me-1.5 hidden text-ink! group-focus-within:grid group-hover:grid" onClick={() => play(tracks, v.index)}>
                        <Play weight="fill" size={12} />
                      </RoundButton>
                    )}
                  </span>
                  {/* A tight cell (a very narrow list) keeps the title: the Sample tag leaves, then the cover. */}
                  <span role="gridcell" className="@container flex min-w-0 items-center gap-3">
                    {listCovers && (
                      <span className="contents @max-[6rem]:hidden">
                        <Cover title={t.album ?? t.title} art={trackArt(t)} size={cover} />
                      </span>
                    )}
                    <span className="min-w-0">
                      <span className="flex items-center gap-2 text-sm font-medium">
                        <span className="truncate">{t.title}</span>
                        <KeptMark item={t.ids.server} />
                        {playable && !isFull(t) && (
                          <span title={tr('30-second preview')} className="shrink-0 rounded-[3px] border border-line px-1 text-[0.6875rem] font-normal text-ink-3 @max-[11rem]:hidden">
                            {tr('Sample')}
                          </span>
                        )}
                      </span>
                      {!artistCol && <span className="block truncate text-[0.8125rem] text-ink-2">{artistName(t.artist)}</span>}
                    </span>
                  </span>
                  {artistCol && (
                    <span role="gridcell" className="truncate text-sm text-ink-2">
                      {artistName(t.artist)}
                    </span>
                  )}
                  {lead.map((c) => cell(t, c))}
                  {phone ? (
                    <span role="gridcell" className="flex items-center">
                      <RoundButton label={tr('More')} kind="plain" size="md" onClick={(e) => openMenu(e, trackMenu(t, { list: tracks, index: v.index, playlistId, position: editId === undefined ? undefined : v.index }))}>
                        <DotsThreeVertical size={18} weight="bold" />
                      </RoundButton>
                    </span>
                  ) : (
                    <span role="gridcell" className={`flex items-center justify-end gap-0.5 ${tight ? 'relative self-stretch' : ''}`}>
                      {/* No room of its own: over the title's end, and out of a click's way until shown. */}
                      <span className={`flex gap-0.5 opacity-0 group-hover:opacity-100 focus-within:opacity-100 ${tight ? `pointer-events-none absolute inset-y-0 end-full items-center ps-2 group-hover:pointer-events-auto focus-within:pointer-events-auto ${isPicked ? 'bg-line' : 'bg-raised'}` : ''}`}>
                      {editId !== undefined && (
                        <>
                          <RoundButton label={tr('Move up')} kind="plain" size="xs" disabled={v.index === 0} onClick={() => editPlaylist({ type: 'move', id: editId, from: v.index, to: v.index - 1 })}>
                            <ArrowUp size={13} />
                          </RoundButton>
                          <RoundButton label={tr('Move down')} kind="plain" size="xs" disabled={v.index === tracks.length - 1} onClick={() => editPlaylist({ type: 'move', id: editId, from: v.index, to: v.index + 1 })}>
                            <ArrowDown size={13} />
                          </RoundButton>
                          <RoundButton label={tr('Remove from playlist')} kind="plain" size="xs" onClick={() => void removeRows(editId, [[v.index, t.id]])}>
                            <X size={13} />
                          </RoundButton>
                        </>
                      )}
                      {editId === undefined && removable && (
                        <RoundButton label={tr('Remove from playlist')} kind="plain" size="xs" onClick={() => void removeTrackFromPlaylist(playlistId!, t.id)}>
                          <X size={13} />
                        </RoundButton>
                      )}
                      {rowActions?.(t)}
                      <AddToPlaylist trackIds={() => libraryRows([t])} label={tr('Add {title} to a playlist', { title: t.title })} />
                      <RoundButton label={tr('More')} kind="plain" size="xs" onClick={(e) => openMenu(e, trackMenu(t, { list: tracks, index: v.index, playlistId, position: editId === undefined ? undefined : v.index }))}>
                        <DotsThreeVertical size={14} weight="bold" />
                      </RoundButton>
                      </span>
                      {/* Saving a song stays one click, on the row (docs/design.md): shown when liked, else on hover. */}
                      <RoundButton label={isLiked(t) ? tr('Remove from Liked Music') : tr('Add to Liked Music')} aria-pressed={isLiked(t)} kind="plain" size="xs" className={isLiked(t) ? 'text-ink!' : 'opacity-0 group-hover:opacity-100 focus:opacity-100'} onClick={(e) => (void toggleLike(t), pop(e.currentTarget))}>
                        <Heart size={15} weight={isLiked(t) ? 'fill' : 'regular'} />
                      </RoundButton>
                    </span>
                  )}
                  {tail.map((c) => cell(t, c))}
                </div>
                </Fragment>
              )
            })}
          </div>
          {/* After the last row, scrolling with them (Songs that fit, under a playlist). */}
          {footer}
        </div>
      )}
    </div>
  )
}

/** Column header; a button that sorts the list when the page can sort (aria-sort says how it is). */
function Head({ label, icon, sorts, sort, onSort, right = false }: { label: string; icon?: React.ReactNode; sorts?: [Sort, Sort]; sort?: Sort; onSort?: (s: Sort) => void; right?: boolean }) {
  const now = sorts && sort ? (sort === sorts[0] ? 0 : sort === sorts[1] && sorts[1] !== sorts[0] ? 1 : null) : null
  if (!sorts || !onSort)
    return (
      <span role="columnheader" aria-label={label} className={`flex min-w-0 text-xs text-ink-3 ${right ? 'justify-end' : ''}`}>
        <span className="truncate">{icon ?? label}</span>
      </span>
    )
  return (
    <span role="columnheader" aria-sort={now === 0 ? 'ascending' : now === 1 ? 'descending' : 'none'} className={`flex min-w-0 ${right ? 'justify-end' : ''}`}>
      <button onClick={() => onSort(now === 0 ? sorts[1] : sorts[0])} aria-label={label} title={tr('Sort by {column}', { column: label })} className={`flex min-w-0 items-center gap-1 text-xs text-ink-3 hover:text-ink ${now !== null ? 'font-semibold text-ink!' : ''}`}>
        <span className="truncate">{icon ?? label}</span>
        {now === 0 && <CaretUp size={9} weight="bold" className="shrink-0" />}
        {now === 1 && <CaretDown size={9} weight="bold" className="shrink-0" />}
      </button>
    </span>
  )
}
