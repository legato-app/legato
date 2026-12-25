import { ArrowSquareIn, ArrowUpLeft, ClockCounterClockwise, GearSix, Funnel, Lightning, MagnifyingGlass, MicrophoneStage, MusicNotes, Playlist, VinylRecord, X } from '@phosphor-icons/react'
import { artistName } from '../../shared/artistName'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { bindings, comboLabel } from '../../app/keys'
import { useSettings } from '../../app/settings'
import { useStore, type View } from '../../app/store'
import { api, type LibraryPlaylist, type LibraryTrack } from '../../shared/api'
import { trackArt } from '../../shared/art'
import { formatDuration, region } from '../../shared/format'
import { lang, tr, trn } from '../../shared/i18n/i18n'
import { Cover } from '../../shared/ui/Cover'
import type { AlbumGroup, ArtistGroup } from '../library/filter'
import { PlaylistCover } from '../library/PlaylistCover'
import { playSong } from '../player/playSong'
import { matchCommands, type Command } from './commands'
import { clearRecent, forgetRecent, useRecent } from './recent'
import { completeToken, joinChips, parseCriteria, playlistsNamed, playlistToken, splitChips } from './criteria'
import { groupsOf, whenReady } from './prepare'
import { certainTop, obviousSongs } from './rank'
import { libraryMatches } from './results'
import { usePhone } from '../../shared/phone'
import { withoutBooks } from '../books/books'
import { isTextQuery } from '../welcome/firstRun'

/** Lines of your library under the field. */
const YOURS = 5

// Pages that filter their own list as you type.
const FILTERS = ['songs', 'playlist', 'albums', 'artists']

/** The token at the start of the field on a library page: what typing filters. */
function scopeOf(view: View, playlists: LibraryPlaylist[]): { icon: ReactNode; label: string } | null {
  if (view.name === 'songs') return { icon: <MusicNotes size={13} />, label: tr('In Songs') }
  if (view.name === 'albums') return { icon: <VinylRecord size={13} />, label: tr('In Albums') }
  if (view.name === 'artists') return { icon: <MicrophoneStage size={13} />, label: tr('In Artists') }
  if (view.name === 'playlist') return { icon: <Playlist size={13} />, label: tr('In {name}', { name: playlists.find((p) => p.id === view.id)?.name ?? tr('Playlists') }) }
  return null
}

/** One line of the list under the field. */
interface Item {
  key: string
  run: () => void
  node: ReactNode
  /** Second action on the line (remove, fill the field): its own button. */
  side?: ReactNode
}

/** A bubble in the field: the scope ("In Songs") or a finished criterion ("artist: Tiësto"); its button takes it away. */
function Chip({ icon, label, removeLabel, onRemove, className = '' }: { icon: ReactNode; label: string; removeLabel: string; onRemove: () => void; className?: string }) {
  return (
    <span className={`flex min-w-0 shrink-0 items-center gap-1.5 rounded-full bg-raised py-0.5 pe-0.5 ps-2.5 text-xs font-medium ${className}`}>
      <span className="shrink-0 text-ink-2">{icon}</span>
      <span className="truncate">{label}</span>
      <button type="button" aria-label={removeLabel} title={removeLabel} onClick={onRemove} className="grid size-5 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-line hover:text-ink">
        <X size={10} weight="bold" />
      </button>
    </span>
  )
}

/** Suggestion with what's typed plain and the rest bold, like YouTube's. */
function Suggested({ s, typed }: { s: string; typed: string }) {
  if (!s.toLowerCase().startsWith(typed.toLowerCase())) return <>{s}</>
  return (
    <>
      {s.slice(0, typed.length)}
      <b className="font-semibold">{s.slice(typed.length)}</b>
    </>
  )
}

/**
 * The only search field, in the top bar (like YouTube's): one pill, its shortcut on keycaps, the mic inside. On a
 * library page a token ("In Songs") says typing filters that list; Backspace removes it and the bar searches everywhere.
 * Focused, a list opens under it without leaving the page: recent searches, then as you type what Enter does (the Search
 * page), the library's best matches, the app's pages, actions and settings rows (a command palette: "shuffle", "dark
 * theme"), and last, as they come late, YouTube's suggestions: they push nothing. ↑ ↓ move, Esc closes.
 */
export function SearchBar({ children }: { children?: ReactNode }) {
  const query = useStore((s) => s.query)
  const scoped = useStore((s) => s.scoped)
  const view = useStore((s) => s.view)
  const tracks = useStore((s) => s.tracks)
  const playlists = useStore((s) => s.playlists)
  const orders = useStore((s) => s.orders)
  const stats = useStore((s) => s.stats)
  const { rememberSearches, searchSuggestions, shortcuts } = useSettings((s) => s.settings)
  const recent = useRecent((s) => s.list)
  const [focused, setFocused] = useState(false)
  const [open, setOpen] = useState(false)
  const [active, setActive] = useState(-1)
  const [suggested, setSuggested] = useState<{ q: string; list: string[] }>()
  const input = useRef<HTMLInputElement>(null)
  const phone = usePhone()

  const scope = scoped && FILTERS.includes(view.name) ? scopeOf(view, playlists) : null
  const text = query.trim()
  // Criteria (`in:`, `artist:`…) are for the library alone: nothing but the words left goes to YouTube.
  const typed = useMemo(() => parseCriteria(text), [text])
  const plain = typed.words
  // The store keeps the whole text; finished criteria show as bubbles and the field shows the rest. On a library page
  // the text only filters that list (no criteria there): it stays plain.
  const { chips, rest } = useMemo(() => (scope ? { chips: [], rest: query } : splitChips(query)), [scope, query])
  const chipRow = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    chipRow.current?.lastElementChild?.scrollIntoView({ inline: 'nearest', block: 'nearest' })
  }, [chips.length])
  const keys = bindings(shortcuts).search.keys?.split('+').map(comboLabel)

  const set = (q: string) => {
    useStore.getState().setQuery(q)
    setOpen(true)
    setActive(-1)
  }
  const close = () => {
    setOpen(false)
    setActive(-1)
  }
  const searchFor = (q: string) => {
    close()
    input.current?.blur()
    useStore.getState().searchFor(q.trim())
  }
  // A library pick: go there, the field emptied (its text must not filter the next list).
  const pick = (fn: () => void) => () => {
    close()
    input.current?.blur()
    useStore.getState().setQuery('')
    fn()
  }

  // YouTube's suggestions, asked once typing pauses; a late answer for older text is dropped.
  const wantSuggestions = open && !scope && !!plain && searchSuggestions && isTextQuery(plain)
  useEffect(() => {
    if (!wantSuggestions) return
    let live = true
    const timer = setTimeout(() => {
      api.searchSuggestions(plain, lang(), region()).then(
        (list) => live && setSuggested({ q: plain, list }),
        () => {},
      )
    }, 150)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [plain, wantSuggestions])

  // The library's matches: of the text as it was when typing last paused, the ones before stay until then.
  const wantLibrary = open && !scope && !!text
  const music = useMemo(() => withoutBooks(tracks), [tracks])
  const [asked, setAsked] = useState<{ text: string; music: LibraryTrack[] }>()
  useEffect(() => (wantLibrary ? whenReady(music, () => setAsked({ text, music })) : setAsked(undefined)), [music, text, wantLibrary])
  const lib = useMemo(() => {
    if (!asked) return null
    const matches = libraryMatches(asked.music, playlists, asked.text, groupsOf(asked.music), stats, orders)
    return { ...matches, text: asked.text, top: certainTop(asked.text, matches), obvious: obviousSongs(asked.text, matches) }
  }, [asked, playlists, stats, orders])
  // Pages, actions and settings: made as the list opens (the keys bound and the language then).
  // The list (and the settings' index it carries) loads the first time it is wanted, out of the launch.
  const [makeList, setMakeList] = useState<(() => Command[]) | null>(null)
  useEffect(() => {
    if (wantLibrary && !makeList) void import('./commandList').then((m) => setMakeList(() => m.commandList))
  }, [wantLibrary, makeList])
  const commands = useMemo(() => (wantLibrary && makeList ? makeList() : []), [wantLibrary, makeList])
  const doable = useMemo(() => (typed.found ? [] : matchCommands(commands, text, lib?.songs.length ? 2 : 4)), [commands, text, typed, lib])
  // An `in:` being typed: the playlists it could mean, Enter or a click finishes it (the caret stays after it).
  const token = open && !scope ? playlistToken(rest) : null
  const choices = useMemo(() => (token ? playlistsNamed(token.value, playlists).slice(0, 6) : []), [token?.value, playlists])
  const complete = (name: string) => () => {
    set(joinChips(chips, completeToken(rest, token!, name)))
    input.current?.focus()
    requestAnimationFrame(() => input.current?.setSelectionRange(input.current.value.length, input.current.value.length))
  }

  const sections: { label?: ReactNode; items: Item[] }[] = []
  if (!text) {
    if (rememberSearches && recent.length)
      sections.push({
        label: (
          <>
            {tr('Recent searches')}
            <button type="button" onClick={clearRecent} className="font-sans text-xs font-semibold tracking-normal text-ink-2 normal-case hover:text-ink">
              {tr('Clear all')}
            </button>
          </>
        ),
        items: recent.map((r) => ({
          key: `r:${r}`,
          run: () => searchFor(r),
          node: (
            <>
              <ClockCounterClockwise size={16} className="shrink-0 text-ink-3" />
              <span className="min-w-0 flex-1 truncate">{r}</span>
            </>
          ),
          side: (
            <button type="button" aria-label={tr('Remove “{q}” from recent searches', { q: r })} title={tr('Remove')} onClick={() => forgetRecent(r)} className="grid size-7 place-items-center rounded-full text-ink-3 hover:bg-line hover:text-ink">
              <X size={13} />
            </button>
          ),
        })),
      })
  } else if (lib) {
    const { go } = useStore.getState()
    const items: Item[] = []
    const row = (art: ReactNode, title: string, sub: string, extra?: ReactNode) => (
      <>
        {art}
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="truncate">{title}</span>
          <span className="truncate text-xs text-ink-2">{sub}</span>
        </span>
        {extra}
      </>
    )
    if (choices.length)
      sections.push({
        label: tr('Search in a playlist'),
        items: choices.map((p, i) => ({
          key: `c:${p.id}`,
          run: complete(p.name),
          node: row(<PlaylistCover p={p} size={36} />, p.name, trn(p.trackCount, '{n} song', '{n} songs'), i === 0 && <kbd className="rounded border border-line px-1.5 py-px font-sans text-[0.6875rem] text-ink-3">{tr('Enter')}</kbd>),
        })),
      })
    const artistItem = (a: ArtistGroup): Item => ({ key: `a:${a.artist}`, run: pick(() => go({ name: 'artist', artist: a.artist })), node: row(<Cover title={a.artist} art={trackArt(a.cover)} size={36} className="rounded-full!" />, artistName(a.artist), `${tr('Artist')} · ${trn(a.count, '{n} song', '{n} songs')}`) })
    const songItem = (t: LibraryTrack): Item => ({ key: `s:${t.id}`, run: pick(() => void playSong(lib.songs, lib.songs.indexOf(t), { text: lib.text })), node: row(<Cover title={t.album ?? t.title} art={trackArt(t)} size={36} />, t.title, `${tr('Song')} · ${artistName(t.artist)}`, <span className="text-xs text-ink-3 tabular-nums">{formatDuration(t.durationMs)}</span>) })
    const albumItem = (a: AlbumGroup): Item => ({ key: `b:${a.album}\u0000${a.artist}`, run: pick(() => go({ name: 'album', album: a.album, artist: a.artist })), node: row(<Cover title={a.album} art={trackArt(a.tracks[0])} size={36} />, a.album, `${tr('Album')} · ${artistName(a.artist)}`) })
    const playlistItem = (p: LibraryPlaylist): Item => ({ key: `p:${p.id}`, run: pick(() => go({ name: 'playlist', id: p.id })), node: row(<PlaylistCover p={p} size={36} />, p.name, `${tr('Playlist')} · ${trn(p.trackCount, '{n} song', '{n} songs')}`) })
    // The Search page's own top result first, then a few of each.
    const { top } = lib
    const best = !top ? [] : 'artist' in top ? [artistItem(top.artist)] : 'album' in top ? [albumItem(top.album)] : 'playlist' in top ? [playlistItem(top.playlist)] : 'song' in top && top.song.own ? [songItem(top.song.own)] : []
    const obvious = lib.obvious.flatMap(({ own }) => own ?? [])
    const likely = [...best, ...obvious.map(songItem), ...lib.artists.slice(0, 1).map(artistItem), ...lib.albums.slice(0, 1).map(albumItem), ...lib.playlists.slice(0, 1).map(playlistItem), ...lib.songs.slice(0, 3).map(songItem)]
    items.push(...likely.filter((item, at) => likely.findIndex((other) => other.key === item.key) === at).slice(0, YOURS))
    if (items.length) sections.push({ label: tr('In your library'), items })
    const icons = { page: ArrowSquareIn, action: Lightning, setting: GearSix }
    if (doable.length)
      sections.push({
        label: tr('Pages, actions and settings'),
        items: doable.map((c) => {
          const Icon = icons[c.kind]
          return {
            key: c.key,
            run: pick(c.run),
            node: row(
              <span className="grid size-9 shrink-0 place-items-center rounded-md bg-raised text-ink-2">
                <Icon size={18} />
              </span>,
              c.label,
              c.sub,
              c.keys && (
                <span className="flex shrink-0 gap-1">
                  {c.keys.map((k) => (
                    <kbd key={k} className="rounded border border-line px-1.5 py-px font-sans text-[0.6875rem] text-ink-3">
                      {k}
                    </kbd>
                  ))}
                </span>
              ),
            ),
          }
        }),
      })
    const ideas = suggested?.q === plain ? suggested.list.filter((s) => s.toLowerCase() !== plain.toLowerCase()).slice(0, 4) : []
    if (ideas.length)
      sections.push({
        label: tr('Suggestions'),
        items: ideas.map((s) => ({
          key: `q:${s}`,
          run: () => searchFor(s),
          node: (
            <>
              <MagnifyingGlass size={16} className="shrink-0 text-ink-3" />
              <span className="min-w-0 flex-1 truncate">
                <Suggested s={s} typed={plain} />
              </span>
            </>
          ),
          side: (
            <button type="button" aria-label={tr('Put “{q}” in the search bar', { q: s })} title={tr('Put “{q}” in the search bar', { q: s })} onClick={() => (set(s), input.current?.focus())} className="grid size-7 place-items-center rounded-full text-ink-3 hover:bg-line hover:text-ink">
              <ArrowUpLeft size={14} />
            </button>
          ),
        })),
      })
  }
  // First and always there: what Enter does. The page gets the whole text (its library results honour the criteria) and sends the catalogs the words alone.
  if (plain)
    sections.unshift({
      items: [
        {
          key: 'everywhere',
          run: () => searchFor(text),
          node: (
            <>
              <MagnifyingGlass size={16} className="shrink-0" />
              <span className="min-w-0 flex-1 truncate">{scope ? tr('Search everywhere') : tr('Search for “{q}”', { q: plain })}</span>
              <kbd className="rounded border border-line px-1.5 py-px font-sans text-[0.6875rem] text-ink-3 phone:hidden">{tr('Enter')}</kbd>
            </>
          ),
        },
      ],
    })
  const items = sections.flatMap((s) => s.items)
  // An empty field searching everywhere says lyrics can be searched, recent searches or none.
  const hint = !text && !scope
  const shown = open && (items.length > 0 || hint)
  // The hint alone is no list: nothing to pick, to close first or to announce as one.
  const listed = shown && items.length > 0
  // What Enter does looks picked from the start: the arrows go on from it.
  const entered = !!plain && !choices.length && !scope
  const picked = active < 0 && entered ? 0 : active

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!items.length) return
      e.preventDefault()
      setOpen(true)
      // The line picked must be one of this text's.
      if (wantLibrary && asked?.text !== text) setAsked({ text, music })
      const d = e.key === 'ArrowDown' ? 1 : -1
      if (entered) return setActive((picked + d + items.length) % items.length)
      // -1 = the field itself, between the last line and the first.
      setActive((a) => (a + d < -1 ? items.length - 1 : a + d >= items.length ? -1 : a + d))
    } else if (e.key === 'Escape') {
      // List open: close it. Else, as before: empty the field and leave it.
      if (listed) return close()
      useStore.getState().setQuery('')
      e.currentTarget.blur()
    } else if (e.key === 'Backspace' && chips.length && e.currentTarget.selectionStart === 0 && e.currentTarget.selectionEnd === 0) {
      // At the start of the field: the last bubble goes.
      e.preventDefault()
      set(joinChips(chips.slice(0, -1), rest))
    } else if (e.key === 'Backspace' && scope && !query && e.currentTarget.selectionStart === 0) {
      e.preventDefault()
      useStore.getState().setScoped(false)
      setOpen(true)
    }
  }
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (shown && active >= 0) items[active]?.run()
    else if (choices.length) complete(choices[0].name)()
    // A criterion finished by Enter becomes a bubble; Enter again searches.
    else if (!scope && splitChips(`${rest} `).chips.length) set(`${joinChips(chips, rest)} `)
    else if (text) searchFor(text)
  }

  return (
    <form
      role="search"
      onSubmit={submit}
      className="relative flex h-10 w-full max-w-[640px] min-w-0 phone:static phone:translate-none!"
    >
      <span className={`group/search flex h-full min-w-0 flex-1 items-center gap-2.5 rounded-full border bg-bg pe-1 ps-4 transition ${focused ? 'border-ink-3' : 'border-line hover:border-ink-4'}`}>
        <MagnifyingGlass size={17} className="shrink-0 text-ink-3" aria-hidden />
        {scope && (
          // A narrow field (the phone, the smallest window): a long list name is cut, the field keeps room to type.
          <Chip icon={scope.icon} label={scope.label} removeLabel={tr('Search everywhere instead (Backspace)')} onRemove={() => (useStore.getState().setScoped(false), input.current?.focus())} className="max-w-[55%] shrink!" />
        )}
        {chips.length > 0 && (
          // A long row scrolls (the last bubble kept in sight) and never takes the room of the field.
          <span ref={chipRow} className="no-scrollbar flex max-w-[65%] min-w-0 items-center gap-1.5 overflow-x-auto">
            {chips.map((chip, at) => {
              const label = `${chip.key}: ${chip.value}`
              return <Chip key={`${at} ${chip.text}`} icon={chip.key === 'in' ? <Playlist size={13} /> : <Funnel size={13} />} label={label} removeLabel={tr('Remove {criterion}', { criterion: label })} onRemove={() => (set(joinChips(chips.filter((_, other) => other !== at), rest)), input.current?.focus())} className="max-w-48" />
            })}
          </span>
        )}
        <input
          ref={input}
          data-search
          role="combobox"
          aria-expanded={listed}
          aria-controls="search-list"
          aria-describedby={shown && hint ? 'search-hint' : undefined}
          aria-autocomplete="list"
          aria-activedescendant={shown && active >= 0 ? `search-item-${active}` : undefined}
          value={rest}
          onChange={(e) => set(joinChips(chips, e.target.value))}
          onKeyDown={onKey}
          // The list keeps the focus here (its lines don't take it); the mic or a button next to the field closes it.
          onFocus={() => (setFocused(true), setOpen(true))}
          onBlur={() => (setFocused(false), close())}
          // The phone's field is narrow: short words (Enter there is the keyboard's search key).
          placeholder={chips.length ? '' : scope ? (phone ? tr('Search this list') : tr('Search this list, or press Enter to search everywhere')) : phone ? tr('Search') : tr('What do you want to play?')}
          aria-label={tr('Search')}
          className="min-w-16 flex-1 bg-transparent text-sm text-ellipsis outline-none placeholder:text-ink-3"
        />
        {query && (
          <button type="button" aria-label={tr('Clear search')} title={tr('Clear')} onClick={() => (set(''), input.current?.focus())} className="grid size-7 shrink-0 place-items-center rounded-full text-ink-3 hover:bg-raised hover:text-ink">
            <X size={13} />
          </button>
        )}
        {/* The shortcut's keys under the pointer only: a calm bar (plan-v2 › U2); Settings › Shortcuts lists it. */}
        {!focused && !query && keys && (
          <span className="flex shrink-0 gap-1 opacity-0 transition-opacity group-hover/search:opacity-100 max-[900px]:hidden" aria-hidden>
            {keys.map((k) => (
              <kbd key={k} className="rounded border border-line px-1.5 py-px font-sans text-[0.6875rem] font-medium text-ink-3">
                {k}
              </kbd>
            ))}
          </span>
        )}
        {children}
      </span>

      {/* Every button in the list is type="button": a submit one would be what Enter "clicks". */}
      {shown && (
        <div id="search-list" role={items.length ? 'listbox' : undefined} aria-label={items.length ? tr('Search') : undefined} onMouseDown={(e) => e.preventDefault()} className="absolute inset-x-0 top-[calc(100%+6px)] z-50 phone:inset-x-2 phone:top-full flex max-h-[min(70vh,560px)] flex-col overflow-y-auto rounded-xl border border-line bg-panel py-2 shadow-pop">
          {sections.map((sec, si) => (
            <div key={si} className={si ? 'mt-1 border-t border-line-soft pt-1' : ''}>
              {sec.label && <p className="kicker flex items-center justify-between px-4 pt-2 pb-1">{sec.label}</p>}
              {sec.items.map((it) => {
                const i = items.indexOf(it)
                return (
                  <div key={it.key} id={`search-item-${i}`} role="option" aria-selected={picked === i} onMouseMove={() => active !== i && setActive(i)} onClick={(e) => !(e.target as HTMLElement).closest('button') && it.run()} className={`flex cursor-pointer items-center gap-3 px-4 py-1.5 text-[0.8125rem] ${picked === i ? 'bg-raised' : ''}`}>
                    {it.node}
                    {it.side}
                  </div>
                )
              })}
            </div>
          ))}
          {hint && (
            <p id="search-hint" className={`px-4 py-1.5 text-[0.8125rem] text-ink-2 ${items.length ? 'mt-1 border-t border-line-soft pt-2' : ''}`}>
              {tr('Type a line of a song to find it in your lyrics.')}
            </p>
          )}
        </div>
      )}
    </form>
  )
}
