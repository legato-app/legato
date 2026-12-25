import { ArrowSquareOut, CaretDown, DotsThree, EyeSlash, Graph, Heart, ImageSquare, MagicWand, MonitorPlay, Queue, Quotes, SlidersHorizontal, ThumbsDown } from '@phosphor-icons/react'
import { ArrangePart } from '../../app/ArrangePart'
import { artistName } from '../../shared/artistName'
import { pop } from '../../shared/motion'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { create } from 'zustand'
import { useShallow } from 'zustand/react/shallow'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { primaryArtist } from '../library/filter'
import type { LibraryTrack, Source } from '../../shared/api'
import { bigTrackArt, trackArt } from '../../shared/art'
import { clampRatio } from '../../shared/artbox'
import { coverGlow, HIDEABLE_PARTS, type HideablePart, type Settings } from '../../shared/theme/theme'
import { Button } from '../../shared/ui/Button'
import { onMenu, openMenu, type MenuEntry } from '../../shared/ui/ContextMenu'
import { usePhone } from '../../shared/phone'
import { showPicked } from '../../shared/ui/showPicked'
import { LedChip, RoundButton, Segmented } from '../../shared/ui/controls'
import { lessLikeThis, toggleLike, useLiked } from './like'
import { Cover } from '../../shared/ui/Cover'
import { SourceIcon } from '../../shared/ui/SourceIcon'
import { playerMenu, vizMenu } from '../menus'
import { useAmbient, useCoverHue } from './ambient'
import { Backdrop } from './Backdrop'
import { ON_BACKDROP, ON_TINT, seenLines, useBackdrop, useReadableDim } from './immersive'
import { FromTag } from './FromTag'
import { VolumeControl } from './PlayerBar'
import { SleepButton } from './SleepButton'
import { SeekBar, TimeText, usePosition } from './Progress'
import { viaLabel, type Via } from './sources'
import { useStill } from './still'
import { flipped, showsCover, stageShow, type Show, type SongPick } from './stageShow'
import { ArtistLine } from './ArtistLine'
import { FitTitle } from '../../shared/ui/FitTitle'
import { useNowVideo } from './relatedSong'
import { isRemote, nextUp, useNowTrack, usePlayer, useVideoSlot } from './store'
import { volumeWheelRef } from './volume'
import { Transport } from './Transport'
import { UpNext } from './UpNext'
import { AddToPlaylist } from '../library/AddToPlaylist'
import { LyricsPanel, useSungLine } from './LyricsPanel'
import { songKey } from './effects'
import { titleLines } from './titleParts'
import { PageBoundary } from '../../app/PageBoundary'
import { usePageParts } from '../../shared/ui/usePageParts'
import { EditorPanel, RelatedPanel } from '../../app/pages'
import { useVideoBox } from './videoBox'
import { VideoSlot } from './VideoSlot'
import { usePulse } from './pulse'
import { RING_COVER, ringFits } from './vizDraw'
import { openVizFull } from './vizFull'
import { RadialRing, VizBackdrop, Visualizer } from './Visualizer'
import { msg, tr } from '../../shared/i18n/i18n'
import { RoomFloats, RoomPill } from '../rooms/RoomPill'
import { inRoom, useRoom } from '../rooms/room'
import { offered } from '../../shared/liteCuts'
import { phoneApp } from '../../shared/platform'

/** Seek bar drawn like a tuner dial: ticks, major every 5, accent needle. A time axis: left to right in every language. */
function TunerScale({ value, max, onChange }: { value: number; max: number; onChange: (v: number) => void }) {
  const pct = max ? Math.min(1, value / max) : 0
  return (
    <div dir="ltr" className="relative h-6 w-full">
      <div className="absolute inset-x-0 bottom-0 h-0.5 bg-track" />
      <div className="absolute start-0 bottom-0 h-0.5 bg-ink" style={{ width: `${pct * 100}%` }} />
      {Array.from({ length: 57 }, (_, i) => (
        <span key={i} className={`absolute bottom-0.5 w-px ${i % 5 ? 'h-1.5' : 'h-3'} ${i / 56 <= pct ? 'bg-ink-2' : 'bg-ink-4'}`} style={{ insetInlineStart: `${(i / 56) * 100}%` }} />
      ))}
      <span className="absolute bottom-0 h-6 w-0.5 -translate-x-1/2 rounded-full bg-accent" style={{ insetInlineStart: `${pct * 100}%` }} />
      <input type="range" aria-label={tr('Position')} min={0} max={max || 1} step="any" value={Math.min(value, max)} disabled={!max} onChange={(e) => onChange(+e.target.value)} className="absolute inset-0 cursor-pointer opacity-0" />
    </div>
  )
}

const viaSource: Record<Via, Source> = { local: 'local', server: 'server', youtube: 'youtube', preview: 'apple' }

/** Where the sound comes from: one small icon. Switching source: right-click › Play via. */
function SourceBadge({ via }: { via: Via }) {
  const source = tr(viaLabel[via])
  const hint = phoneApp ? tr('Playing from {source}', { source }) : tr('Playing from {source} · right-click to switch source', { source })
  return (
    <span role="img" title={hint} aria-label={hint} className="grid size-7 shrink-0 place-items-center text-ink-3">
      <SourceIcon source={viaSource[via]} size={15} />
    </span>
  )
}

/**
 * Video or cover, as big as the space allows without pushing the controls off screen. YouTube in cover mode (user's
 * choice 2026-10-16, against YouTube's terms like the shield): the embed keeps playing over the cover, fully transparent.
 * `above`: what stands over the picture's middle, one block with it, in the middle of the room left (the owner's ask
 * 2026-12-25); its height is `--above`.
 */
function Stage({ video, cover, track, title, youtubeId, pulse, wantRing, onRing, above }: { video: boolean; cover: boolean; track?: LibraryTrack; title: string; youtubeId?: string; pulse: boolean; wantRing: boolean; onRing: (on: boolean) => void; above?: ReactNode }) {
  const big = video && !cover
  // Cover moving with the music (Advanced, off by default).
  const coverEl = useRef<HTMLSpanElement>(null)
  usePulse(coverEl, pulse && !big)
  // Click on the picture: play / pause, our own (the embed never gets the pointer).
  const toggle = usePlayer((s) => s.toggle)
  // Cover frame takes the art's real shape (bars of video frames cut off, see Cover fit).
  const [art, setArt] = useState(1)
  // Video: same, from its own frames; the player is then enlarged and clipped to the picture (PlayerBar).
  const box = useVideoBox(big ? youtubeId : undefined)
  useEffect(() => {
    if (!big) return
    useVideoSlot.setState({ box })
    return () => useVideoSlot.setState({ box: null })
  }, [big, box])
  // Radial look: the cover turns round and the visualizer's ring goes behind it, where the stage is big. Any art, cut
  // square (the owner's ask 2026-11-06: a video's 16:9 frame stayed a rectangle over the strip); vinyl covers the same.
  const vinyl = useSettings((s) => s.settings.covers === 'vinyl')
  const area = useRef<HTMLDivElement>(null)
  const [fits, setFits] = useState(false)
  useEffect(() => {
    const el = area.current
    if (!el) return
    const ro = new ResizeObserver(() => {
      // The bars under the stage, read at the same moment as its size: they go when the ring comes.
      const column = el.parentElement!
      const strip = column.querySelector<HTMLElement>(':scope > [data-viz-strip]')
      const stripRoom = strip ? strip.offsetHeight + (parseFloat(getComputedStyle(column).rowGap) || 0) : 0
      setFits(ringFits(el.clientWidth, el.clientHeight, stripRoom))
    })
    ro.observe(el)
    return () => ro.disconnect()
  }, [])
  const ring = wantRing && !big && fits
  const round = ring || vinyl
  useEffect(() => {
    onRing(ring)
    return () => onRing(false)
  }, [ring, onRing])
  const ratio = big ? (box ? clampRatio((box.w * 16) / (box.h * 9)) : 16 / 9) : round ? 1 : art
  // Glow: a light of the cover's own colour behind it (none when off, on a grey cover or a video).
  const dark = useSettings((s) => s.current().dark)
  const level = useSettings((s) => s.settings.glow)
  const hue = useCoverHue(level !== 'off' && !big && track ? trackArt(track)[0] : undefined, dark)
  const halo = coverGlow(hue, level, dark)
  // Container query units: fit inside both width and height, keep the ratio.
  const fit = { width: ring ? `min(${RING_COVER * 100}cqw, ${RING_COVER * 100}cqh)` : `min(100cqw, (100cqh - var(--above)) * ${ratio})`, aspectRatio: String(ratio) }
  return (
    // w-full: parent centers its children; without it the box shrinks to nothing and cq units go to 0.
    <div ref={area} className="relative grid min-h-50 w-full flex-1 place-content-center justify-items-center" style={{ containerType: 'size' }}>
      {ring && (
        <div onContextMenu={onMenu(vizMenu)} onDoubleClick={openVizFull} className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ width: 'min(100cqw, 100cqh)', aspectRatio: '1' }}>
          <RadialRing />
        </div>
      )}
      {/* The ring keeps the very middle. No room left for it over YouTube's 200 px: only in More, never over the bars nor the top bar. */}
      {above && <div className={`h-(--above) [@container(height<calc(200px_+_3rem))]:hidden ${ring ? 'absolute top-0 z-1' : ''}`}>{above}</div>}
      {big ? (
        // Cropped: the iframe itself stays bigger than YouTube's 200×200 minimum, the slot can be any shape.
        <VideoSlot className={box ? 'min-h-50 min-w-50 bg-transparent!' : 'min-h-50 min-w-89'} style={fit} onClick={toggle} />
      ) : (
        <span ref={coverEl} style={fit} onClick={toggle} title={tr('Play / pause')} className="relative block cursor-pointer">
          {halo && <span aria-hidden className={`absolute inset-0 ${ring ? 'rounded-full' : 'rounded-cover'}`} style={{ boxShadow: halo }} />}
          <Cover title={track?.album ?? title} art={track && bigTrackArt(track)} size={200} eager fit={setArt} square={round} className={`size-full! text-[3.5rem]! shadow-[0_12px_40px_var(--shadow)] ${ring ? 'rounded-full!' : ''}`} />
          {video && <VideoSlot hidden className="absolute inset-0 bg-transparent" />}
          <RoomFloats big />
        </span>
      )}
    </div>
  )
}

/** Settings Now Playing reads. */
const pick = ({ tuner, tint, immersive, backdropBlur, backdropDim, backdropMotion, stage, upNext, volume, coverPulse, visualizer, motion, lyrics, editor, readout }: Settings) => ({ tuner, tint, immersive, backdropBlur, backdropDim, backdropMotion, stage, upNext, volume, coverPulse, visualizer, motion, lyrics, editor, readout })

/** Tuner dial on the smooth clock: Now Playing itself doesn't re-render on every position report. */
function Tuner() {
  const durationMs = usePlayer((s) => s.durationMs)
  const seek = usePlayer((s) => s.seek)
  const pos = usePosition(durationMs ? durationMs / 400 : 1000)
  return <TunerScale value={pos} max={durationMs ?? 0} onChange={seek} />
}


type PanelId = 'upNext' | 'lyrics' | 'editor' | 'related'

/** Related is open: for this run only, the others are settings. It sends each song's id: never before it is asked for. */
const useRelated = create(() => ({ open: false }))

/** Opens one, closing the others; null closes them all. */
function showPanel(id: PanelId | null) {
  const pressed = document.activeElement
  const byKeyboard = !!pressed?.matches(':focus-visible')
  const openTab = () => document.querySelector<HTMLElement>('[data-now-playing] [role=tab][aria-selected=true]')
  const closing = openTab()
  useSettings.getState().update({ upNext: id === 'upNext', lyrics: id === 'lyrics', editor: id === 'editor' })
  useRelated.setState({ open: id === 'related' })
  // What was pressed may go away with it (a panel's Hide, the next song's line): the keyboard goes on from the tab.
  if (byKeyboard) requestAnimationFrame(() => pressed?.isConnected || (openTab() ?? closing)?.focus())
}
const hidePanel = () => showPanel(null)

/** By their part in the theme's layout (`nowPlayingControls`), in the phone's order. Sound is the Live Editor. */
const PANELS: Record<string, { id: PanelId; label: string; icon: typeof Queue }> = {
  lyrics: { id: 'lyrics', label: msg('Lyrics'), icon: Quotes },
  upNext: { id: 'upNext', label: msg('Up next'), icon: Queue },
  sound: { id: 'editor', label: msg('Sound'), icon: SlidersHorizontal },
  related: { id: 'related', label: msg('Related'), icon: Graph },
}
const partOf = (panel: PanelId) => (panel === 'editor' ? 'sound' : panel)
const offeredPanel = (part: string) => part in PANELS && (part !== 'sound' || offered('liveEditor'))
/** Only a song YouTube has gets the Related tab; open, it stays from one song to the next. */
const useRelatedOffered = (active: PanelId | null) => !!useNowVideo() || active === 'related'

/** The phone, under the thumb: an icon each, Fill when its panel is open in the cover's place; again closes it. */
function PanelToggles({ active }: { active: PanelId | null }) {
  const related = useRelatedOffered(active)
  return Object.keys(PANELS).filter((part) => offeredPanel(part) && (part !== 'related' || related)).map((part) => {
    const { id, label, icon: Icon } = PANELS[part]
    const on = active === id
    return (
      <RoundButton key={id} label={tr(label)} aria-pressed={on} kind="plain" size="md" className={on ? 'text-ink!' : ''} onClick={(e) => (showPanel(on ? null : id), pop(e.currentTarget))}>
        <Icon size={22} weight={on ? 'fill' : 'regular'} />
      </RoundButton>
    )
  })
}

/** The PC, under the song's name: a chip each, its panel opening below; again closes it. */
function PanelTabs({ active }: { active: PanelId | null }) {
  const parts = usePageParts('nowPlayingControls').filter(offeredPanel)
  const related = useRelatedOffered(active)
  const tabs = useRef<HTMLSpanElement>(null)
  useEffect(() => showPicked(tabs.current), [active])
  return (
    <span ref={tabs} role="tablist" aria-label={tr('Show')} className={`no-scrollbar z-1 col-start-1 row-start-1 -m-2 flex gap-1.5 justify-self-start overflow-x-auto p-2 ${active && active !== 'editor' ? 'max-w-[calc(100%-4.5rem)]' : 'max-w-[calc(100%+1rem)]'}`}>
      {parts.map((part) => {
        const { id, label } = PANELS[part]
        return (
          <ArrangePart key={part} owner="nowPlayingControls" part={part}>
            <LedChip on={active === id} label={tr(label)} onClick={() => showPanel(active === id ? null : id)} />
          </ArrangePart>
        )
      })}
      {/* No part of the themes' layouts yet: always last. */}
      {related && <LedChip on={active === 'related'} label={tr(PANELS.related.label)} onClick={() => showPanel(active === 'related' ? null : 'related')} />}
    </span>
  )
}

/** The mockup's peek at the lyrics: the line being sung (or the first one), or instrumental; none found = nothing. A click opens them. */
function LyricsPeek() {
  const line = useSungLine()
  if (!line.trim()) return null
  return (
    <button onClick={() => showPanel('lyrics')} title={tr('Lyrics')} className="-mx-2 w-fit max-w-full shrink-0 rounded-md p-2 text-start transition hover:bg-raised [@container(height<12.5rem)]:hidden">
      <span className="line-clamp-2 text-[1.625rem] leading-[max(36px,1.18em)] font-bold text-ink-2">{line}</span>
    </button>
  )
}

/** The widest the title and the panels get: a line of text stays easy to read. */
const WORDS = '44rem'

/** The height the big title may take: a share of the window's, a panel open or not, so opening one never resizes it. */
const titleRoom = () => window.innerHeight * 0.135

/** What plays after this one; a click opens Up next. */
function NextLine() {
  const next = usePlayer((s) => {
    const i = nextUp(s)
    return i === null ? undefined : s.list[i]
  })
  if (!next) return null
  return (
    <button onClick={() => showPanel('upNext')} title={tr('Up next')} className="-mx-2 flex w-fit max-w-full shrink-0 flex-col gap-2 rounded-md p-2 text-start transition hover:bg-raised [@container(height<5.5rem)]:hidden">
      <span className="text-sm font-medium">{tr('Then')}</span>
      <span className="flex min-w-0 items-center gap-3">
        <Cover title={next.album ?? next.title} art={trackArt(next)} size={40} />
        <span className="min-w-0">
          <span className="block truncate text-sm">{next.title}</span>
          <span className="block truncate text-[0.8125rem] text-ink-2">{artistName(next.artist)}</span>
        </span>
      </span>
    </button>
  )
}

/** The album, beside the artists: a long one is cut, or goes under them when they leave it less than 8 rem. A click opens its page. */
function AlbumName({ track, album }: { track: LibraryTrack; album: string }) {
  const open = () => {
    usePlayer.getState().setFull(false)
    useStore.getState().go({ name: 'album', album, artist: primaryArtist(track.artist) })
  }
  return (
    <button type="button" title={tr('Go to album')} onClick={open} className="w-fit max-w-fit min-w-0 grow basis-32 truncate text-start text-base text-ink-2 hover:text-ink hover:underline">
      {album}
    </button>
  )
}

/**
 * Whole window (docs/design.md): the cover's flat tint, cover or video on the left, the title big on the right, controls
 * across the bottom. Up next, the lyrics, the Live Editor or Related open under the title (the phone: in the cover's place), and
 * nothing else moves.
 */
export function NowPlaying() {
  const now = usePlayer((s) => s.now)
  // The page the queue was started from (the mockup's "Playing from Late piano").
  const from = usePlayer((s) => s.from)
  const room = useRoom((s) => inRoom(s.status))
  const setFull = usePlayer((s) => s.setFull)
  const { tuner, tint, immersive, backdropBlur, backdropDim, backdropMotion, stage, upNext, volume: volumeMode, coverPulse, visualizer, motion, lyrics, editor, readout } = useSettings(
    useShallow((s) => ({ ...pick(s.settings), theme: s.settings.theme, accent: s.settings.accent, customThemes: s.settings.customThemes, systemDark: s.systemDark })),
  )
  const update = useSettings((s) => s.update)
  // Saved on by the full app, Lite leaves them as they are and draws nothing.
  const showVisualizer = visualizer && offered('visualizer')
  const showEditor = editor && offered('liveEditor')
  const related = useRelated((s) => s.open)
  const look = useSettings((s) => s.settings.visualizerStyle)
  const vizBackdrop = useSettings((s) => s.settings.visualizerBackdrop)
  // The Radial look's ring is around the cover (Stage): then the strip under it stays away.
  const [ring, setRing] = useState(false)
  // Re-rendered when the theme or accent change (selected above).
  const theme = useSettings.getState().current()
  const track = useNowTrack()
  const liked = useLiked(track)
  const ambient = useAmbient(tint && !immersive && track ? trackArt(track)[0] : undefined, theme)
  // Auto: a still-image upload shows as a cover.
  const still = useStill(now?.via === 'youtube' ? now.youtubeId : undefined)
  const backdrop = useBackdrop(immersive && track ? trackArt(track)[0] : undefined, backdropBlur)
  const dim = useReadableDim(backdrop, backdropDim, theme)
  const phone = usePhone()
  // The phone's pick for the song in front of it (stageShow.ts): never saved.
  const [songPick, setSongPick] = useState<SongPick>()
  const columns = usePageParts('nowPlayingColumns')
  const titleParts = usePageParts('nowPlaying')
  const controlParts = usePageParts('nowPlayingControls')

  useEffect(() => {
    // A dialog or a menu on top (share card, add to playlist…) takes this Esc: Now Playing stays.
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && !document.querySelector('[data-modal], [role="menu"]') && setFull(false)
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [setFull])
  useEffect(() => {
    if (!now) setFull(false)
  }, [now, setFull])
  if (!now) return null

  const video = now.via === 'youtube'
  // A file, a preview: its YouTube version, if it has one, can show the video.
  const ytVersion = !video && !!track?.ids.youtube
  const panel: PanelId | null = showEditor ? 'editor' : lyrics ? 'lyrics' : upNext ? 'upNext' : related ? 'related' : null
  const song = songKey(now)
  // Every song (user's pick 2026-10-23): Video on a file or a preview switches to its YouTube version, same spot.
  const show = stageShow({ phone, saved: stage, pick: songPick, song, video })
  const coverShown = !video || showsCover(show, still)
  const showOptions = [
    { value: 'auto' as const, label: video && show === 'auto' && still !== undefined ? (still ? tr('Auto · cover') : tr('Auto · video')) : tr('Auto'), icon: <MagicWand size={15} /> },
    ...(video || ytVersion ? [{ value: 'video' as const, label: tr('Video'), icon: <MonitorPlay size={15} /> }] : []),
    { value: 'cover' as const, label: tr('Cover'), icon: <ImageSquare size={15} /> },
  ]
  // In words, the same width from one song to the next: three icons had to be guessed.
  const showWords: Record<Show, string> = { auto: tr('Auto'), video: tr('Video'), cover: tr('Cover') }
  const pickShow = (s: Show) => {
    if (phone) setSongPick(song ? { song, show: s } : undefined)
    else update({ stage: s })
    if (s === 'video' && !video && ytVersion) void usePlayer.getState().playAt(usePlayer.getState().index, 'youtube', { from: usePlayer.getState().positionMs })
  }
  // More (the phone's bar, the PC's controls): the Show switch, Less like this, then the player's own menu (Karaoke,
  // Cover display, picture in picture, sleep timer…).
  const more = (): MenuEntry[] => [
    { label: tr('Show'), icon: <ImageSquare size={16} />, items: showOptions.map((o) => ({ label: o.label, checked: o.value === show, onSelect: () => pickShow(o.value) })) },
    track && !isRemote(track) && { label: tr('Less like this'), icon: <ThumbsDown size={16} />, onSelect: () => lessLikeThis(track) },
    '-',
    ...playerMenu({ controls: false }),
  ]
  // Right-click on a part the user may hide: Hide, then the player's own menu.
  const hideMenu = (part: string) => {
    const hideable = HIDEABLE_PARTS.find((id) => id === part)
    const hide = (id: HideablePart) => update({ hiddenParts: [...useSettings.getState().settings.hiddenParts, id] })
    return hideable && onMenu(() => [{ label: tr('Hide'), icon: <EyeSlash size={16} />, onSelect: () => hide(hideable) }, '-', ...playerMenu()])
  }
  // The theme's order of the title block (PC).
  const titleBlocks: Record<string, ReactNode> = {
    from: from && <FromTag />,
    title: <FitTitle title={now.title} floor={24} room={titleRoom} className="-ms-[0.04em] shrink-0 pb-0.5 text-[clamp(2.5rem,5.5vw,5.5rem)] leading-[1.05] font-black tracking-[-0.02em]" />,
    artists: <ArtistLine now={now} className="text-lg font-bold" />,
    album: track?.album && <AlbumName track={track} album={track.album} />,
    readout: readout && <SourceBadge via={now.via} />,
    lyrics: <LyricsPeek />,
    next: <NextLine />,
  }
  // The PC's; the phone has More in its top bar, its own volume buttons.
  const controls: Record<string, ReactNode> = {
    room: <RoomPill className="me-1 max-w-40" />,
    // Karaoke (K), Cover display (C), Less like this and the rest: one More (a calm player, plan-v2 › U2).
    more: (
      <RoundButton label={tr('More')} kind="plain" size="md" onClick={(e) => openMenu(e, more(), { place: 'above' })}>
        <DotsThree size={22} weight="bold" />
      </RoundButton>
    ),
    volume: (
      <span className="flex min-w-0 flex-col items-end gap-1">
        <VolumeControl big />
        {volumeMode === 'knob' && <span className="kicker">{tr('Volume')}</span>}
      </span>
    ),
  }
  const { head, foot } = titleLines(titleParts)
  const titlePart = (part: string) => (
    <div key={part} className={`contents ${part === 'from' ? 'short:hidden' : ''}`} onContextMenu={hideMenu(part)}>
      <ArrangePart owner="nowPlaying" part={part}>
        {titleBlocks[part]}
      </ArrangePart>
    </div>
  )
  // The cover left (the app's way) or right, against the window's edge.
  const coverRight = columns[0] === 'words'
  // The cover's side: half the window (less half the gap), a video all the words leave in a wide one; no wider than the
  // picture as tall as the row. The least: YouTube's 356 × 200 for its video (docs/playback.md), in px: a bigger text takes
  // no room from the words. Both sides stand in the window's middle. Nothing here depends on the panel.
  const tallest = '(100cqh - var(--above))'
  const coverWidth = coverShown ? `max(200px, min(50cqw - 24px, ${tallest}))` : `max(356px, min(max(50cqw - 24px, 100cqw - 48px - ${WORDS}), ${tallest} * 16 / 9))`
  const gridColumns = coverRight ? `minmax(0,${WORDS}) ${coverWidth}` : `${coverWidth} minmax(0,${WORDS})`
  // More has it too, alone there on a phone (one main thing on screen, the cover) and on one on its side: the video needs its
  // 200 px over the seek bar. The PC: only with a video to pick (a file with no YouTube version has Auto and Cover alike).
  const pickable = !phone && (video || ytVersion)

  const stageColumn = (
    <section className={`flex min-h-0 min-w-0 flex-col items-center gap-4 ${panel ? 'phone:hidden' : ''}`}>
      <Stage video={video} cover={showsCover(show, still)} track={track} title={now.title} youtubeId={now.youtubeId} pulse={coverPulse && offered('visualizer') && motion} wantRing={showVisualizer && motion && look === 'radial'} onRing={setRing} above={pickable && <Segmented quiet className="glass short:hidden" label={tr('Show')} value={show} onChange={pickShow} options={showOptions.map(({ value }) => ({ value, label: showWords[value] }))} />} />
      {showVisualizer && motion && !ring && <Visualizer />}
      {now.via === 'preview' && (
        <div className="flex items-center justify-center gap-4">
          <span className="kicker">{tr('30-second preview')}</span>
          {now.page && (
            <Button variant="link" className="text-xs!" onClick={() => openUrl(now.page!)}>
              {tr('Listen on Apple Music')} <ArrowSquareOut size={13} />
            </Button>
          )}
        </div>
      )}
    </section>
  )
  // The PC's tabs stand over the panel's first line: a chip unseen holds their height there, whatever the text's size.
  const panelHeading = phone ? undefined : <span aria-hidden className="invisible"><LedChip on={false} label={tr('Show')} onClick={hidePanel} /></span>
  const openPanel =
    panel === 'editor' ? (
      <PageBoundary>
        <EditorPanel onHide={hidePanel} />
      </PageBoundary>
    ) : panel === 'lyrics' ? (
      // No card here: the lines on the backdrop, as the title is (the owner's ask 2026-11-07: a box read as a menu).
      <LyricsPanel className={phone ? 'py-1' : 'flex-1'} heading={panelHeading} onHide={hidePanel} />
    ) : panel === 'upNext' ? (
      <UpNext bare heading={panelHeading} onHide={hidePanel} />
    ) : panel === 'related' ? (
      <PageBoundary>
        <RelatedPanel className={phone ? 'py-1' : 'flex-1'} heading={panelHeading} onHide={hidePanel} />
      </PageBoundary>
    ) : null
  const wordsColumn = (
    // Display XL (docs/design.md), smaller in a small window or for a long video title (`FitTitle`).
    phone ? (
      // The phone: title and artist on the left, the heart beside them; album, lyrics and Up next one tap away.
      <div className="flex min-w-0 items-center gap-3">
        <div className="min-w-0 flex-1">
          <FitTitle title={now.title} floor={18} className="text-2xl leading-tight font-black tracking-[-0.02em]" />
          <div className="flex min-w-0 items-center gap-2 pt-1 text-base font-bold">
            <ArtistLine now={now} className="min-w-0" />
            {readout && (
              <span className="flex text-ink-2">
                <SourceIcon source={viaSource[now.via]} size={14} />
              </span>
            )}
          </div>
        </div>
        {track && (
          <RoundButton label={liked ? tr('Remove from Liked Music') : tr('Add to Liked Music')} aria-pressed={liked} kind="plain" size="md" onClick={(e) => (void toggleLike(track), pop(e.currentTarget))} className={liked ? 'text-ink!' : ''}>
            <Heart size={24} weight={liked ? 'fill' : 'regular'} />
          </RoundButton>
        )}
      </div>
    ) : (
      // Taller than their row (a very low window, a very big text): they scroll in it, never over the seek bar.
      <div className="-m-2 flex min-h-0 min-w-0 flex-col gap-2 overflow-y-auto p-2 [scrollbar-width:thin]">
        {head.map((line) =>
          line.length > 1 ? (
            // A phone on its side: the panel takes this line too, the title stays.
            <div key={line[0]} className={`flex min-w-0 shrink-0 flex-wrap items-center gap-x-2.5 gap-y-1 ${panel ? 'short:hidden' : ''}`}>
              {line.map(titlePart)}
            </div>
          ) : (
            titlePart(line[0])
          ),
        )}
        <div className="mt-3 grid min-h-28 flex-1 grid-cols-[minmax(0,1fr)] grid-rows-[auto_minmax(0,1fr)]">
          <PanelTabs active={panel} />
          {panel ? (
            <div role="tabpanel" aria-label={tr(PANELS[partOf(panel)].label)} className={`slide-in col-start-1 flex min-h-0 flex-col ${panel === 'editor' ? 'row-start-2 pt-3' : '-mx-1 row-span-2 row-start-1'}`} style={{ container: 'panel / size' }}>
              {openPanel}
            </div>
          ) : (
            // The peeks, down to the cover's foot; those the room is too low for step aside (their tab stays).
            <div className="row-start-2 mt-3 flex min-h-0 flex-col justify-end gap-5" style={{ containerType: 'size' }}>
              {foot.map(titlePart)}
            </div>
          )}
        </div>
      </div>
    )
  )

  return (
    // Whole window, under the see-through top bar (logo, Close player and window buttons stay on top, z-30).
    <div role="dialog" data-now-playing="" aria-label={tr('Now playing')} onContextMenu={onMenu(playerMenu)} className="np-in fixed inset-0 z-20 isolate flex flex-col overflow-hidden bg-bg px-10 pt-17 pb-7 short:pb-1 text-ink transition-colors duration-500 phone:px-5 phone:pt-[max(0.5rem,env(safe-area-inset-top))] phone:pb-[max(1rem,env(safe-area-inset-bottom))]" style={{ ...(backdrop ? ON_BACKDROP : { ...ambient, ...ON_TINT }), ...seenLines(theme) }}>
      {immersive && <Backdrop url={backdrop} dim={dim} motion={backdropMotion} />}
      {showVisualizer && vizBackdrop && motion && <VizBackdrop />}

      {/* The phone: its own bar in place of the app's (hidden under it): close, where it plays from, More. */}
      {phone && (
        <header className="-mx-2 flex shrink-0 items-center gap-2 pb-2">
          <RoundButton label={tr('Close Now Playing (Esc)')} kind="plain" size="md" onClick={() => setFull(false)}>
            <CaretDown size={22} />
          </RoundButton>
          {room ? (
            <span className="flex min-w-0 flex-1 justify-center">
              <RoomPill />
            </span>
          ) : (
            from ? <FromTag className="flex-1 justify-center" /> : <p className="kicker min-w-0 flex-1 truncate text-center">{tr('Now playing')}</p>
          )}
          {/* One tap: the video or the cover, for this song (Auto picks again on the next). */}
          {(video || ytVersion) && (
            <RoundButton label={coverShown ? tr('Video') : tr('Cover')} kind="plain" size="md" onClick={() => pickShow(flipped(coverShown))}>
              {coverShown ? <MonitorPlay size={22} /> : <ImageSquare size={22} />}
            </RoundButton>
          )}
          <RoundButton label={tr('More')} kind="plain" size="md" onClick={(e) => openMenu(e, more(), { place: 'below' })}>
            <DotsThree size={24} weight="bold" />
          </RoundButton>
        </header>
      )}

      {/* The box the columns are measured by (`coverWidth`). */}
      <div className={`flex min-h-0 flex-1 flex-col ${pickable ? '[--above:3rem] short:[--above:0rem]' : '[--above:0rem]'}`} style={{ containerType: 'size' }}>
        {/* Phone layout: one column, the cover over the song; an open panel (lyrics, Up next, sound) takes the cover's place. */}
        {/* grid-rows-1: the row is the room left, not the words' height, else the cover's column runs over the seek bar. */}
        <div className="grid min-h-0 flex-1 grid-cols-(--columns) grid-rows-1 justify-center gap-12 phone:grid-cols-1 phone:grid-rows-[minmax(0,1fr)_auto] phone:gap-4" style={{ ['--columns' as string]: gridColumns }}>
          {phone && openPanel}
          {columns.map((column) => (
            <ArrangePart key={column} owner="nowPlayingColumns" part={column}>
              {column === 'cover' ? stageColumn : wordsColumn}
            </ArrangePart>
          ))}
        </div>
      </div>

      <div ref={volumeWheelRef} className="flex shrink-0 flex-col gap-3 pt-6 short:gap-1 short:pt-2">
        <div dir="ltr" className="flex items-center gap-3 text-xs text-ink-2">
          <TimeText part="elapsed" className="min-w-10" />
          <div className="min-w-0 flex-1">{tuner ? <Tuner /> : <SeekBar />}</div>
          <TimeText part="total" className="min-w-10 text-end" />
        </div>
        {/* Side columns may shrink (small window): the volume bar narrows instead of running into the transport. */}
        {/* Phone layout: the transport on its own row first, the rest under it; no volume (the phone's buttons). */}
        {/* The phone: the transport, then Lyrics, Up next and Sound spread under the thumb; the rest in More. */}
        <div className="grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center phone:grid-cols-1 phone:gap-y-3">
          <span className="flex min-w-0 items-center gap-1 phone:hidden">
            {track && (
              <RoundButton label={liked ? tr('Remove from Liked Music') : tr('Add to Liked Music')} aria-pressed={liked} kind="plain" size="md" onClick={(e) => (void toggleLike(track), pop(e.currentTarget))} className={liked ? 'text-ink!' : ''}>
                <Heart size={22} weight={liked ? 'fill' : 'regular'} />
              </RoundButton>
            )}
            {track && !isRemote(track) && <AddToPlaylist size="md" trackIds={[track.id]} label={tr('Add {title} to a playlist', { title: track.title })} />}
          </span>
          <span className="phone:justify-self-center">
            <Transport size="lg" />
          </span>
          <div className="flex min-w-0 items-center justify-end gap-1 phone:justify-around">
            {/* While a timer runs: the bar's moon is under this screen. */}
            <SleepButton />
            {phone ? (
              <PanelToggles active={panel} />
            ) : (
              controlParts.filter((part) => part in controls).map((part) => (
                <ArrangePart key={part} owner="nowPlayingControls" part={part}>
                  {controls[part]}
                </ArrangePart>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  )
}
