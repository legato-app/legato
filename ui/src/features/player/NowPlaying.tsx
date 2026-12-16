import { ArrowSquareOut, CaretDown, DotsThree, EyeSlash, Heart, ImageSquare, MagicWand, MonitorPlay, Queue, Quotes, SlidersHorizontal, ThumbsDown } from '@phosphor-icons/react'
import { ArrangePart } from '../../app/ArrangePart'
import { artistName } from '../../shared/artistName'
import { pop } from '../../shared/motion'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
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
import { RoundButton, Segmented } from '../../shared/ui/controls'
import { lessLikeThis, toggleLike, useLiked } from './like'
import { Cover } from '../../shared/ui/Cover'
import { SourceIcon } from '../../shared/ui/SourceIcon'
import { playerMenu, vizMenu } from '../menus'
import { useAmbient, useCoverHue } from './ambient'
import { Backdrop } from './Backdrop'
import { useBackdrop } from './immersive'
import { FromTag } from './FromTag'
import { VolumeControl } from './PlayerBar'
import { SleepButton } from './SleepButton'
import { SeekBar, TimeText, usePosition } from './Progress'
import { viaLabel, type Via } from './sources'
import { useStill } from './still'
import { flipped, showsCover, stageShow, type Show, type SongPick } from './stageShow'
import { ArtistLine } from './ArtistLine'
import { FitTitle } from './FitTitle'
import { ArtistLink } from './ArtistLink'
import { isRemote, useNowTrack, usePlayer, useVideoSlot } from './store'
import { volumeWheelRef } from './volume'
import { Transport } from './Transport'
import { UpNext } from './UpNext'
import { AddToPlaylist } from '../library/AddToPlaylist'
import { LyricsPanel, useNowLyrics } from './LyricsPanel'
import { songKey } from './effects'
import { applyFix, NO_FIX, peekLine } from './lyricsAt'
import { PageBoundary } from '../../app/PageBoundary'
import { usePageParts } from '../../shared/ui/usePageParts'
import { EditorPanel } from '../../app/pages'
import { useVideoBox } from './videoBox'
import { VideoSlot } from './VideoSlot'
import { usePulse } from './pulse'
import { RING_COVER, ringFits } from './vizDraw'
import { openVizFull } from './vizFull'
import { RadialRing, VizBackdrop, Visualizer } from './Visualizer'
import { tr } from '../../shared/i18n/i18n'
import { RoomFloats, RoomPill } from '../rooms/RoomPill'
import { inRoom, useRoom } from '../rooms/room'
import { offered } from '../../shared/liteCuts'

/** Seek bar drawn like a tuner dial: ticks, major every 5, accent needle. A time axis: left to right in every language. */
function TunerScale({ value, max, onChange }: { value: number; max: number; onChange: (v: number) => void }) {
  const pct = max ? Math.min(1, value / max) : 0
  return (
    <div dir="ltr" className="relative h-6 w-full">
      <div className="absolute inset-x-0 bottom-0 h-0.5 bg-line" />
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
  const hint = tr('Playing from {source} · right-click to switch source', { source: tr(viaLabel[via]) })
  return (
    <span title={hint} aria-label={hint} className="grid size-7 place-items-center text-ink-3">
      <SourceIcon source={viaSource[via]} size={15} />
    </span>
  )
}

/**
 * Video or cover, as big as the space allows without pushing the controls off screen. YouTube in cover mode (user's
 * choice 2026-10-16, against YouTube's terms like the shield): the embed keeps playing over the cover, fully transparent.
 */
function Stage({ video, cover, track, title, youtubeId, pulse, wantRing, onRing }: { video: boolean; cover: boolean; track?: LibraryTrack; title: string; youtubeId?: string; pulse: boolean; wantRing: boolean; onRing: (on: boolean) => void }) {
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
  const fit = { width: ring ? `min(${RING_COVER * 100}cqw, ${RING_COVER * 100}cqh)` : `min(100cqw, 100cqh * ${ratio})`, aspectRatio: String(ratio) }
  return (
    // w-full: parent centers its children; without it the box shrinks to nothing and cq units go to 0.
    <div ref={area} className="relative grid min-h-50 w-full flex-1 place-items-center" style={{ containerType: 'size' }}>
      {ring && (
        <div onContextMenu={onMenu(vizMenu)} onDoubleClick={openVizFull} className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2" style={{ width: 'min(100cqw, 100cqh)', aspectRatio: '1' }}>
          <RadialRing />
        </div>
      )}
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


type PanelId = 'upNext' | 'lyrics' | 'editor'

/** Lyrics, Up next, Sound (the Live Editor): an icon each, Fill when its panel is open beside the cover; again closes it. */
function PanelToggle({ id, label, icon: Icon, active }: { id: PanelId; label: string; icon: typeof Queue; active: PanelId | null }) {
  const on = active === id
  return (
    <RoundButton label={label} aria-pressed={on} kind="plain" size="md" className={on ? 'text-ink!' : ''} onClick={(e) => (useSettings.getState().update(on ? { upNext: false, lyrics: false, editor: false } : { upNext: id === 'upNext', lyrics: id === 'lyrics', editor: id === 'editor' }), pop(e.currentTarget))}>
      <Icon size={22} weight={on ? 'fill' : 'regular'} />
    </RoundButton>
  )
}

/** The mockup's peek at the lyrics: the line being sung (or the first one), or instrumental; none found = nothing. A click opens them. */
function LyricsPeek() {
  const now = usePlayer((s) => s.now)
  const { mine } = useNowLyrics()
  const song = songKey(now)
  const fix = useSettings((s) => (song && s.settings.lyricsSync[song]) || NO_FIX)
  const pos = usePosition(250)
  const l = mine?.lyrics
  const synced = useMemo(() => (l?.lines.length ? applyFix(l.lines, fix) : null), [l, fix])
  // A line shows a moment early, as in the lyrics panel.
  const line = l ? peekLine(synced ?? [], l.plain, pos + 200) || (l.instrumental ? `♪ ${tr('Instrumental')}` : '') : ''
  if (!line.trim()) return null
  return (
    <button onClick={() => useSettings.getState().update({ lyrics: true, upNext: false, editor: false })} title={tr('Lyrics')} className="-mx-2 flex w-fit max-w-full flex-col gap-1 rounded-md p-2 text-start transition hover:bg-raised">
      <span className="text-sm font-medium">{tr('Lyrics')}</span>
      <span className="line-clamp-2 text-sm text-ink-2">{line}</span>
    </button>
  )
}

/**
 * The height the big title may take: the window's, less what the rest of the words column, the top bar and the seek row
 * and controls need (about 32 rem with every part shown, measured in the demo).
 */
const titleRoom = () => window.innerHeight - 32 * parseFloat(getComputedStyle(document.documentElement).fontSize)

/** What plays after this one; a click opens Up next. */
function NextLine() {
  const next = usePlayer((s) => {
    const at = s.order.indexOf(s.index)
    return at >= 0 && at + 1 < s.order.length ? s.list[s.order[at + 1]] : undefined
  })
  if (!next) return null
  return (
    <button onClick={() => useSettings.getState().update({ upNext: true, lyrics: false, editor: false })} title={tr('Up next')} className="-mx-2 flex w-fit max-w-full flex-col gap-2 rounded-md p-2 text-start transition hover:bg-raised">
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

/** The album, as the artists are drawn (`ArtistLine`): bold, its cover on the right; a click opens its page. */
function AlbumLine({ track, album }: { track: LibraryTrack; album: string }) {
  const open = () => {
    usePlayer.getState().setFull(false)
    useStore.getState().go({ name: 'album', album, artist: primaryArtist(track.artist) })
  }
  return (
    <button type="button" title={tr('Go to album')} onClick={open} className="group flex w-fit max-w-full items-center gap-2.5 text-start text-base font-bold hover:text-ink">
      <span className="min-w-0 truncate group-hover:underline">{album}</span>
      <Cover title={album} art={trackArt(track)} size={32} className="shadow-[0_2px_10px_var(--shadow)]" />
    </button>
  )
}

/**
 * Whole window (docs/design.md): the cover's flat tint, cover or video on the left, the title big on the right (or a
 * panel there: Up next, lyrics, the Live Editor, the title then over the controls), controls across the bottom.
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
  const panel: PanelId | null = showEditor ? 'editor' : lyrics ? 'lyrics' : upNext ? 'upNext' : null
  const song = songKey(now)
  // Every song (user's pick 2026-10-23): Video on a file or a preview switches to its YouTube version, same spot.
  const show = stageShow({ phone, saved: stage, pick: songPick, song, video })
  const coverShown = !video || showsCover(show, still)
  const showOptions = [
    { value: 'auto' as const, label: video && show === 'auto' && still !== undefined ? (still ? tr('Auto · cover') : tr('Auto · video')) : tr('Auto'), icon: <MagicWand size={15} /> },
    ...(video || ytVersion ? [{ value: 'video' as const, label: tr('Video'), icon: <MonitorPlay size={15} /> }] : []),
    { value: 'cover' as const, label: tr('Cover'), icon: <ImageSquare size={15} /> },
  ]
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
  const source = (
    <span className="flex items-center gap-2 text-[0.8125rem] text-ink-2">
      <SourceIcon source={viaSource[now.via]} size={15} />
      {tr('Playing from {source}', { source: tr(viaLabel[now.via]) })}
    </span>
  )
  // Right-click on a part the user may hide: Hide, then the player's own menu.
  const hideMenu = (part: string) => {
    const hideable = HIDEABLE_PARTS.find((id) => id === part)
    const hide = (id: HideablePart) => update({ hiddenParts: [...useSettings.getState().settings.hiddenParts, id] })
    return hideable && onMenu(() => [{ label: tr('Hide'), icon: <EyeSlash size={16} />, onSelect: () => hide(hideable) }, '-', ...playerMenu()])
  }
  // The theme's order of the title block (PC).
  const titleBlocks: Record<string, ReactNode> = {
    from: from && <FromTag />,
    title: <FitTitle title={now.title} floor={28} room={titleRoom} className="pb-1 text-[clamp(2.5rem,5.5vw,5.5rem)] leading-[1.05] font-black tracking-[-0.02em]" />,
    artists: <ArtistLine now={now} className="text-[1.375rem] leading-7 font-bold" />,
    album: track?.album && <AlbumLine track={track} album={track.album} />,
    readout: readout && source,
    lyrics: <LyricsPeek />,
    next: <NextLine />,
  }
  const controls: Record<string, ReactNode> = {
    room: <RoomPill className="me-1 max-w-40 phone:hidden" />,
    lyrics: <PanelToggle id="lyrics" label={tr('Lyrics')} icon={Quotes} active={panel} />,
    upNext: <PanelToggle id="upNext" label={tr('Up next')} icon={Queue} active={panel} />,
    sound: offered('liveEditor') && <PanelToggle id="editor" label={tr('Sound')} icon={SlidersHorizontal} active={panel} />,
    // Karaoke (K), Cover display (C), Less like this and the rest: one More (a calm player, plan-v2 › U2). The phone
    // has its own in its top bar.
    more: (
      <RoundButton label={tr('More')} kind="plain" size="md" className="phone:hidden" onClick={(e) => openMenu(e, more(), { place: 'above' })}>
        <DotsThree size={22} weight="bold" />
      </RoundButton>
    ),
    volume: (
      <span className="flex min-w-0 flex-col items-end gap-1 phone:hidden">
        <VolumeControl big />
        {volumeMode === 'knob' && <span className="kicker">{tr('Volume')}</span>}
      </span>
    ),
  }
  // The cover left (the app's way) or right: the panel's fixed width follows it.
  const coverRight = columns[0] === 'words'
  const panelWidth = panel === 'editor' ? '400px' : panel === 'upNext' ? '360px' : 'minmax(0,1fr)'
  const gridColumns = coverRight ? `${panelWidth} minmax(0,1fr)` : `minmax(0,1fr) ${panelWidth}`

  const stageColumn = (
    <section className={`flex min-h-0 min-w-0 flex-col items-center gap-4 ${panel ? 'phone:hidden' : ''}`}>
      {/* The phone: in More (one main thing on screen, the cover). The PC: only with a video to pick (a file with no
          YouTube version has Auto and Cover alike); always in More too. */}
      {!phone && (video || ytVersion) && <Segmented quiet className="glass" label={tr('Show')} value={show} onChange={pickShow} options={showOptions} />}
      <Stage video={video} cover={showsCover(show, still)} track={track} title={now.title} youtubeId={now.youtubeId} pulse={coverPulse && offered('visualizer') && motion} wantRing={showVisualizer && motion && look === 'radial'} onRing={setRing} />
      {showVisualizer && motion && !ring && <Visualizer />}
      {now.via === 'preview' && (
        <div className="flex items-center justify-center gap-4">
          <span className="kicker">{tr('30-second preview')}</span>
          {now.page && (
            <Button variant="link" className="text-xs" onClick={() => openUrl(now.page!)}>
              {tr('Listen on Apple Music')} <ArrowSquareOut size={13} />
            </Button>
          )}
        </div>
      )}
    </section>
  )
  const wordsColumn = panel === 'editor' ? (
    <PageBoundary>
      <EditorPanel onHide={() => update({ editor: false })} />
    </PageBoundary>
  ) : panel === 'lyrics' ? (
    // No card here: the lines on the backdrop, as the title is (the owner's ask 2026-11-07: a box read as a menu).
    <LyricsPanel className="py-1" onHide={() => update({ lyrics: false })} onUpNext={() => update({ lyrics: false, upNext: true })} />
  ) : panel === 'upNext' ? (
    <UpNext bare onHide={() => update({ upNext: false })} />
  ) : (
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
      // safe: too tall, the words run down, never up off the window. A webview without `safe` keeps the plain center.
      <div className="flex min-w-0 flex-col justify-center justify-center-safe gap-4 pb-8">
        {titleParts.map((part) => (
          <div key={part} className="contents" onContextMenu={hideMenu(part)}>
            <ArrangePart owner="nowPlaying" part={part}>
              {titleBlocks[part]}
            </ArrangePart>
          </div>
        ))}
      </div>
    )
  )

  return (
    // Whole window, under the see-through top bar (logo, Close player and window buttons stay on top, z-30).
    <div role="dialog" data-now-playing="" aria-label={tr('Now playing')} onContextMenu={onMenu(playerMenu)} className="np-in fixed inset-0 z-20 isolate flex flex-col overflow-hidden bg-bg px-10 pt-17 pb-7 text-ink transition-colors duration-500 phone:px-5 phone:pt-[max(0.5rem,env(safe-area-inset-top))] phone:pb-[max(1rem,env(safe-area-inset-bottom))]" style={ambient}>
      {immersive && <Backdrop url={backdrop} dim={backdropDim} motion={backdropMotion} />}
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

      {/* Phone layout: one column, the cover over the song; an open panel (lyrics, Up next, sound) takes the cover's place. */}
      {/* grid-rows-1: the row is the room left, not the words' height, else the cover's column runs over the seek bar. */}
      <div className={`grid min-h-0 flex-1 grid-cols-(--columns) grid-rows-1 gap-12 phone:grid-cols-1 phone:gap-4 ${panel ? 'phone:grid-rows-1' : 'phone:grid-rows-[minmax(0,1fr)_auto]'}`} style={{ ['--columns' as string]: gridColumns }}>
        {columns.map((column) => (
          <ArrangePart key={column} owner="nowPlayingColumns" part={column}>
            {column === 'cover' ? stageColumn : wordsColumn}
          </ArrangePart>
        ))}
      </div>

      <div ref={volumeWheelRef} className="flex shrink-0 flex-col gap-3 pt-6">
        {panel && (
          <div className="min-w-0">
            <FitTitle title={now.title} floor={18} className="text-[2rem] leading-tight font-black tracking-[-0.02em] phone:text-xl" />
            <ArtistLink now={now} className="block w-fit max-w-full truncate text-base font-medium" />
          </div>
        )}
        <div dir="ltr" className="flex items-center gap-3 text-xs text-ink-2">
          <TimeText part="elapsed" className="w-10" />
          <div className="min-w-0 flex-1">{tuner ? <Tuner /> : <SeekBar />}</div>
          <TimeText part="total" className="w-10 text-end" />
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
            {track && !isRemote(track) && <AddToPlaylist trackIds={[track.id]} label={tr('Add {title} to a playlist', { title: track.title })} />}
            {readout && panel && <SourceBadge via={now.via} />}
          </span>
          <span className="phone:justify-self-center">
            <Transport size="lg" />
          </span>
          <div className="flex min-w-0 items-center justify-end gap-1 phone:justify-around">
            {/* While a timer runs: the bar's moon is under this screen. */}
            <SleepButton />
            {controlParts.map((part) => (
              <ArrangePart key={part} owner="nowPlayingControls" part={part}>
                {controls[part]}
              </ArrangePart>
            ))}
          </div>
        </div>
      </div>
    </div>
  )
}
