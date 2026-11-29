import { ArrowsOutSimple, DotsThree, Heart, Moon, Queue, Quotes, SpeakerHigh, SpeakerLow, SpeakerSlash } from '@phosphor-icons/react'
import { getCurrentWebview } from '@tauri-apps/api/webview'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrangePart } from '../../app/ArrangePart'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api, type Source } from '../../shared/api'
import { formatDuration } from '../../shared/format'
import { Bar, Knob, RoundButton } from '../../shared/ui/controls'
import { SourceIcon, sourceLabel } from '../../shared/ui/SourceIcon'
import { ProgressLine, SeekBar, TimeText } from './Progress'
import { usePhone } from '../../shared/phone'
import { useShellLayout, useSidePanelAway } from '../../app/shellLayout'
import { arrangeParts, PART_GROUPS } from '../../shared/theme/layout'
import { Transport } from './Transport'
import { RoomFloats, RoomPill } from '../rooms/RoomPill'
import { onMenu, openMenu, type MenuEntry } from '../../shared/ui/ContextMenu'
import { sleepLabel, sleepMenu, useSleep } from './sleep'
import { playerMenu } from '../menus'
import { trackArt } from '../../shared/art'
import { Cover } from '../../shared/ui/Cover'
import { ArtistLink } from './ArtistLink'
import { artistName } from '../../shared/artistName'
import { answerTail, bindFrame, useNowTrack, usePlayer, useVideoSlot } from './store'
import { volumeWheelRef } from './volume'
import { pop } from '../../shared/motion'
import { embedUrl, loadVideo, parseYt, relayUrl, setRelay, ytPost } from './youtube'
import { DOWN_MS, retryWait } from './ytDown'
import { useCoverFull } from './coverFull'
import { useKaraoke } from './karaokeMode'
import { useVizFull } from './vizFull'
import { closeWatch, cropWatch, embedReport, embedStarts, placeWatch, sendWatch, useWatch, watchUpdate } from './watch'
import { frameAround } from '../../shared/artbox'
import { bindLiveFrame, sendLive } from './live'
import { useLiveSync } from './liveSync'
import { toggleLike, useLiked } from './like'
import { locale, tr } from '../../shared/i18n/i18n'
import { linuxApp, phoneApp } from '../../shared/platform'
import { takeDrop } from './drop'
import { discordText, takeLink } from '../library/discordDrop'
import { ownFile, type DropKind } from '../library/dropKinds'
import { pickUp, usePickup } from '../syncmode/pickup'
import { usePip } from './pipMode'
import { offered } from '../../shared/liteCuts'

export const clock = (ms: number | null) => formatDuration(ms) || '0:00'
export const fileFormat = (path?: string) => path?.split('.').pop()?.toUpperCase()

// Source of what plays: icon and name after the artist, details in its tooltip. Previews come from Apple Music.
const viaSource: Record<string, Source> = { local: 'local', server: 'server', youtube: 'youtube', preview: 'apple' }
function viaTitle(via: string, path?: string) {
  if (via === 'local') return tr('Playing a local file') + (path ? ` · ${fileFormat(path)}` : '')
  if (via === 'preview') return tr('Playing a 30-second Apple Music preview')
  if (via === 'server') return tr('Playing from your music server')
  return tr('Playing from {source}', { source: via === 'youtube' ? 'YouTube' : 'Spotify' })
}

/** The page the embed sits in on Linux (youtube.ts), null elsewhere: the embed is the frame itself. Undefined while
 *  asked: no frame yet. */
function useEmbedRelay() {
  const [relay, setFound] = useState<string | null | undefined>(linuxApp ? undefined : null)
  useEffect(() => {
    if (!linuxApp) return
    const found = (origin: string | null) => (setRelay(origin), setFound(origin))
    void api.embedHost().then(found, () => found(null))
  }, [])
  return relay
}

/**
 * YouTube rules: player stays visible, min 200×200. Follows the Now Playing slot when open. One embed for a whole run
 * of YouTube tracks: the next video is loaded into the player already running (loadVideoById), no page reload, so
 * songs follow each other without the embed's loading time (after a player error: a new page). Overlapping songs:
 * tail = the old embed, unseen, fading out on its own until its video ends; idle = stopped there, waiting to take the
 * next overlap's song.
 */
function YouTubeFrame({ relay, frameKey, videoId, tail = false, idle = false, cue = false }: { relay: string | null; frameKey: number; videoId: string; tail?: boolean; idle?: boolean; cue?: boolean }) {
  const onYoutube = usePlayer((s) => s.onYoutube)
  const rect = useVideoSlot((s) => s.rect)
  const hidden = useVideoSlot((s) => s.hidden)
  const box = useVideoSlot((s) => s.box)
  const fill = useVideoSlot((s) => s.fill)
  // Karaoke and the visualizer's screen cover the window: the native watch page would stay above it.
  // Both hooks every render (no `||` between them): one skipped changed the hook count and crashed the player on K.
  const karaokeOpen = useKaraoke((s) => s.open)
  const vizOpen = useVizFull((s) => s.open)
  const coverOpen = useCoverFull((s) => s.open)
  const karaoke = karaokeOpen || vizOpen || coverOpen
  // Picture-in-picture: the video above its screen, edge to edge.
  const pip = usePip((s) => s.on)
  // Embed refused this video: YouTube's watch page plays it in a webview over the same place (watch.ts).
  const watch = useWatch((s) => s.video)
  // Bars baked into the video: frame enlarged, only the picture shows.
  // Now Playing's picture box (open behind picture-in-picture) is its own.
  const cut = pip ? null : box
  const crop = rect && (cut || fill) && !hidden && !watch ? frameAround(rect, cut ?? { x: 0, y: 0, w: 1, h: 1 }, pip ? 0 : 8) : null
  const frame = useRef<HTMLIFrameElement | null>(null)
  const ready = useRef(false)
  const failed = useRef(false)
  // Embed loaded but silent (a network error page): our words over it, tried again (ytDown.ts).
  const heard = useRef(false)
  const stall = useRef<ReturnType<typeof setTimeout>>(undefined)
  const tries = useRef(0)
  const downRef = useRef(false)
  const [down, setDown] = useState(false)
  const markDown = (on: boolean) => {
    downRef.current = on
    setDown(on)
  }
  // The same address again reloads it; onLoad then loads the song playing now.
  const reload = () => {
    const el = frame.current
    if (!el) return
    tries.current++
    markDown(false)
    ready.current = false
    shown.current = ''
    el.src = el.src
  }
  // First video and options at mount: changing src later would reload the embed.
  // hold = restored paused (after an update): cued, not playing.
  // `page` counts the iframes: a new one is built only after a player error (an iframe of its own leaves no history).
  const [src, setSrc] = useState(() => ({ page: 0, first: videoId, controls: useSettings.getState().settings.youtubeControls, start: usePlayer.getState().startAt / 1000, autoplay: !tail && embedStarts(videoId, usePlayer.getState().hold) }))
  const shown = useRef(videoId)
  const captionsOff = useRef<string | null>(null)
  const isTail = useRef(tail)
  isTail.current = tail
  useEffect(() => {
    const onMessage = (e: MessageEvent) => {
      // Two embeds while songs overlap: each reads its own.
      const mine = e.source === frame.current?.contentWindow
      if (mine) {
        heard.current = true
        tries.current = 0
        if (downRef.current) markDown(false)
      }
      const u = mine ? parseYt(e.origin, e.data) : undefined
      if (!u) return
      if (u.error !== undefined) failed.current = true
      if (isTail.current) {
        // Fades out to its song's own end (learned early end), then only silence is left: stopped too.
        answerTail(frame.current, u, frameKey)
        return
      }
      // Subtitles off (default): YouTube may turn them on from the Google account, unload them once per video.
      if (u.state === 1 && captionsOff.current !== shown.current && !useSettings.getState().settings.subtitles) {
        captionsOff.current = shown.current
        for (const m of ['captions', 'cc']) ytPost(frame.current, 'command', 'unloadModule', [m])
      }
      // Its watch page plays this video: the embed's words aren't the song's.
      const seen = embedReport(shown.current, u)
      if (seen === 'pause') ytPost(frame.current, 'command', 'pauseVideo')
      if (seen !== 'pass') return
      onYoutube(u)
    }
    window.addEventListener('message', onMessage)
    // Watch page reports: same updates; a click on it is our play / pause.
    const off = api.onYtWatch((r) => {
      const v = useWatch.getState().video
      if (!v || isTail.current) return
      if (r.click) return usePlayer.getState().toggle()
      // Fresh page: commands sent while it loaded were lost. Volume (it stays muted until then) and crop again.
      if (r.ready) {
        usePlayer.getState().applyVolume(true)
        // Commands sent before the page's script ran are lost: paused in the app = paused there too.
        if (!usePlayer.getState().playing) sendWatch('pauseVideo', [])
        sendLive(undefined, true)
      }
      const box = useVideoSlot.getState().box
      if (box && !r.cropped && !useVideoSlot.getState().hidden) cropWatch(box)
      const u = watchUpdate(r, v)
      if (u) onYoutube(u)
    })
    return () => {
      window.removeEventListener('message', onMessage)
      void off.then((f) => f())
    }
  }, [onYoutube, frameKey])
  // Watch page follows the slot (or this frame's own spot), hidden in cover mode. Gone with the last YouTube track.
  useEffect(() => {
    if (!watch || tail) return
    const follow = () => placeWatch(hidden || karaoke ? null : (rect ?? frame.current?.getBoundingClientRect() ?? null))
    follow()
    window.addEventListener('resize', follow)
    return () => window.removeEventListener('resize', follow)
  }, [watch, rect, hidden, karaoke, tail])
  useEffect(() => {
    if (watch && box && !tail) cropWatch(box)
  }, [watch, box, tail])
  useEffect(
    () => () => {
      if (!isTail.current) closeWatch()
    },
    [],
  )
  // Song over or cut short: stopped (frees its video), the embed stays. Taken back, it loads its song, even this one.
  useEffect(() => {
    if (!idle) return
    ytPost(frame.current, 'command', 'stopVideo')
    shown.current = ''
  }, [idle])
  // Down: tried again after a growing wait, at once when the network comes back.
  useEffect(() => {
    if (!down) return
    const t = setTimeout(reload, retryWait(tries.current))
    window.addEventListener('online', reload)
    return () => {
      clearTimeout(t)
      window.removeEventListener('online', reload)
    }
    // reload reads refs only.
  }, [down])
  useEffect(() => () => clearTimeout(stall.current), [])
  // Stopped, the next song cued in it (store cueNext): loaded ahead. Made for it: its own address cues it, autoplay off.
  useEffect(() => {
    if (idle && cue && ready.current) ytPost(frame.current, 'command', 'cueVideoById', [videoId, 0])
  }, [idle, cue, videoId])
  // Next video: into the running player. Not loaded yet: onLoad sends it. Volume and live settings first: an embed
  // taken back from idle has its last song's. One taken back after an error gets a new page, even for the same video.
  useEffect(() => {
    if (!ready.current || tail || (shown.current === videoId && !failed.current)) return
    shown.current = videoId
    usePlayer.getState().applyVolume(true)
    sendLive(undefined, true)
    // Restored paused (hold): cued, as the first video of a new embed is.
    const { hold, startAt } = usePlayer.getState()
    const next = { start: startAt / 1000, autoplay: embedStarts(videoId, hold) }
    if (loadVideo(frame.current, videoId, { ...next, failed: failed.current })) return
    ready.current = false
    setSrc((last) => ({ ...last, ...next, page: last.page + 1, first: videoId }))
  }, [videoId, tail])

  // Our words over the browser's error page, never its address; nothing when nobody sees the video.
  const veil = down && rect && !hidden && !watch && !tail
  return (
    <>
    {veil && (
      <div role="alert" style={{ left: rect.left, top: rect.top, width: rect.width, height: rect.height }} className={`fixed ${pip ? 'z-[42]' : 'z-[31]'} grid place-content-center gap-3 rounded-lg bg-black p-4 text-center text-sm text-white`}>
        <p>{tr('Can’t reach YouTube. Check your connection.')}</p>
        <button type="button" onClick={reload} className="mx-auto rounded-full bg-white/15 px-4 py-1.5 font-semibold hover:bg-white/25">
          {tr('Try again')}
        </button>
      </div>
    )}
    <iframe
      key={src.page}
      ref={(el) => {
        frame.current = el
        if (tail) return
        bindFrame(el)
        bindLiveFrame(el)
      }}
      title={tr('YouTube player')}
      src={relay ? relayUrl(relay, src.first, src) : embedUrl(src.first, location.origin, src)}
      allow="autoplay; encrypted-media; picture-in-picture"
      referrerPolicy="strict-origin-when-cross-origin"
      onLoad={(e) => {
        ready.current = true
        failed.current = false
        heard.current = false
        clearTimeout(stall.current)
        if (!tail) stall.current = setTimeout(() => !heard.current && markDown(true), DOWN_MS)
        ytPost(e.currentTarget, 'listening')
        // Skipped ahead while the embed loaded: catch up. An embed made to cue the next song waits.
        if (!tail && shown.current !== videoId) {
          shown.current = videoId
          const { hold, startAt } = usePlayer.getState()
          loadVideo(e.currentTarget, videoId, { start: startAt / 1000, autoplay: embedStarts(videoId, hold) })
        }
        usePlayer.getState().applyVolume(true)
        sendLive(undefined, true)
      }}
      // Hidden (cover shown instead): YouTube's minimum size, so it streams a low resolution nobody sees.
      style={tail ? undefined : (crop ?? (rect ? { left: rect.left, top: rect.top, width: hidden ? 200 : rect.width, height: hidden ? 200 : rect.height } : undefined))}
      // Bare video: no pointer on it, so YouTube's hover overlay never shows; our controls drive it.
      className={`fixed bg-black ${pip ? 'z-[41]' : 'z-30'} ${crop || pip ? '' : 'rounded-lg border border-line'} ${src.controls && !hidden && !watch && !tail ? '' : 'pointer-events-none'} ${hidden || watch || tail ? 'opacity-0' : ''} ${rect && !tail ? '' : 'right-6 bottom-[100px] h-50 w-89 shadow-[0_12px_32px_var(--shadow)] phone:right-2 phone:bottom-[136px] phone:w-[calc(100vw-1rem)]'}`}
    />
    </>
  )
}

/** Sleep timer: a moon; on, it shows the time left (minute steps). Setting off: only while a timer runs (set from More). */
function SleepButton({ always }: { always: boolean }) {
  const ends = useSleep((s) => s.ends)
  const [, tick] = useState(0)
  useEffect(() => {
    if (typeof ends !== 'number') return
    const id = setInterval(() => tick((n) => n + 1), 15_000)
    return () => clearInterval(id)
  }, [ends])
  const left = sleepLabel(ends)
  if (!always && !left) return null
  return (
    <button type="button" title={tr('Sleep timer')} aria-label={left ? `${tr('Sleep timer')}: ${left}` : tr('Sleep timer')} onClick={(e) => openMenu(e, sleepMenu(), { place: 'above' })} className={`flex h-8 items-center gap-1.5 rounded-full px-2 text-xs font-semibold transition hover:bg-raised ${left ? 'text-accent-ink' : 'text-ink-3 hover:text-ink'}`}>
      <Moon size={16} weight={left ? 'fill' : 'regular'} />
      {left && <span className="tabular-nums">{left}</span>}
    </button>
  )
}

/** Knob, or YouTube-like speaker (click = mute) and bar. */
export function VolumeControl({ big }: { big?: boolean }) {
  const volume = usePlayer((s) => s.volume)
  const setVolume = usePlayer((s) => s.setVolume)
  const toggleMute = usePlayer((s) => s.toggleMute)
  const mode = useSettings((s) => s.settings.volume)
  if (mode === 'knob')
    return (
      <span className="flex items-center gap-1.5 text-ink-3">
        {!big && <SpeakerHigh size={15} />}
        <Knob value={volume} onChange={setVolume} size={big ? 50 : 30} ticks={big} />
      </span>
    )
  const Icon = volume === 0 ? SpeakerSlash : volume < 0.5 ? SpeakerLow : SpeakerHigh
  return (
    <span className="flex max-w-full min-w-0 items-center gap-1">
      <RoundButton label={volume > 0 ? tr('Mute') : tr('Unmute')} kind="plain" size={big ? 'md' : 'sm'} onClick={toggleMute}>
        <Icon key={Icon.displayName} size={big ? 20 : 16} className="icon-in" />
      </RoundButton>
      <Bar label={tr('Volume')} value={volume} max={1} onChange={setVolume} className={`min-w-10 shrink ${big ? 'w-32' : 'w-24'}`} />
    </span>
  )
}

/** Up next or the lyrics on screen: in the right panel, else (`away`) in Now Playing. */
function showPanel(panel: 'upNext' | 'lyrics', away: boolean) {
  const settings = useSettings.getState()
  if (!away) return settings.update({ sidePanel: panel })
  settings.update({ upNext: panel === 'upNext', lyrics: panel === 'lyrics', editor: false })
  usePlayer.getState().setFull(true)
}

/** What a theme hid from the bar that the player's menu lacks: on top of the bar's menu. `controls`: that menu has its
 *  play controls, Full screen among them. */
function hiddenPartEntries(shown: string[], away: boolean, controls: boolean): MenuEntry[] {
  const { volume, setVolume, toggleMute, setFull } = usePlayer.getState()
  const percent = new Intl.NumberFormat(locale(), { style: 'percent' })
  const levels = [1, 0.75, 0.5, 0.25].map((level) => ({ label: percent.format(level), onSelect: () => setVolume(level) }))
  const entries: (MenuEntry | false)[] = [
    !shown.includes('lyrics') && { label: tr('Lyrics'), icon: <Quotes size={16} />, onSelect: () => showPanel('lyrics', away) },
    !shown.includes('upNext') && { label: tr('Up next'), icon: <Queue size={16} />, onSelect: () => showPanel('upNext', away) },
    !shown.includes('volume') && { label: tr('Volume'), icon: <SpeakerHigh size={16} />, items: [{ label: volume > 0 ? tr('Mute') : tr('Unmute'), onSelect: toggleMute }, ...levels] },
    !controls && !shown.includes('fullScreen') && { label: tr('Now playing, full screen'), icon: <ArrowsOutSimple size={16} />, onSelect: () => setFull(true) },
  ]
  return entries.filter(Boolean)
}

/** Right panel switch (Up next, lyrics): Fill when open, again closes it. Without one (a narrow window, the theme),
 *  Now Playing opens on it. */
function PanelButton({ panel, label, icon: Icon }: { panel: 'upNext' | 'lyrics'; label: string; icon: typeof Queue }) {
  const away = useSidePanelAway()
  const on = useSettings((s) => s.settings.sidePanel === panel) && !away
  const now = usePlayer((s) => !!s.now)
  const open = () => (on ? useSettings.getState().update({ sidePanel: 'none' }) : showPanel(panel, away))
  return (
    <RoundButton label={label} aria-pressed={on} kind="plain" size="sm" disabled={!now} className={on ? 'text-ink!' : ''} onClick={(e) => (open(), pop(e.currentTarget))}>
      <Icon size={19} weight={on ? 'fill' : 'regular'} />
    </RoundButton>
  )
}

/** One click saves the song (a hidden like caused a backlash at Spotify, docs/design.md). */
function LikeButton() {
  const track = useNowTrack()
  const liked = useLiked(track)
  if (!track) return null
  return (
    <RoundButton label={liked ? tr('Remove from Liked Music') : tr('Add to Liked Music')} aria-pressed={liked} kind="plain" size="sm" className={liked ? 'text-ink!' : ''} onClick={(e) => (e.stopPropagation(), void toggleLike(track), pop(e.currentTarget))}>
      <Heart size={19} weight={liked ? 'fill' : 'regular'} />
    </RoundButton>
  )
}

/** `hidden`: a theme leaves it out; mounted all the same, YouTube's player and the engine's polling live here. */
export function PlayerBar({ hidden, order }: { hidden: boolean; order?: number }) {
  const now = usePlayer((s) => s.now)
  const tail = usePlayer((s) => s.tail)
  const frameKey = usePlayer((s) => s.frameKey)
  const onLocal = usePlayer((s) => s.onLocal)
  const setFull = usePlayer((s) => s.setFull)
  const readout = useSettings((s) => s.settings.readout)
  const sleepButton = useSettings((s) => s.settings.sleepButton)
  const phone = usePhone()
  const track = useNowTrack()
  const offer = usePickup((s) => s.offer)
  // The theme's order and hidden parts (the phone keeps its own bar).
  const choice = useShellLayout().parts.playerBar
  const away = useSidePanelAway()
  const relay = useEmbedRelay()
  useLiveSync()
  // Engine plays local files, server songs and previews: poll it.
  const local = now && (now.via === 'local' || now.via === 'server' || now.via === 'preview')

  // Files or folders dropped from Explorer = added (takeDrop). An image alone = read a shared playlist QR code.
  useEffect(() => {
    const off = getCurrentWebview().onDragDropEvent((e) => {
      if (e.payload.type !== 'drop') return
      const { paths } = e.payload
      const image = paths.find((p) => /\.(png|jpe?g)$/i.test(p))
      // Legato's own files: a remix plays with the Live Editor open on its settings; a song list, a theme or a backup opens
      // like its page opens it.
      const own = ownFile(paths)
      // A remix plays in the Live Editor: Lite leaves a dropped one alone.
      if (own?.kind === 'remix') return void (offered('liveEditor') && import('../editor/remixFile').then((m) => m.openRemix(own.path)))
      if (own) return void import('../library/dropFiles').then((m) => m.openDropped(own.kind as Exclude<DropKind, 'remix'>, own.path))
      void takeDrop(paths).then((took) => {
        if (!took && image)
          api
            .shareReadImage(image)
            .then((incoming) => useStore.setState({ incoming }))
            .catch((err) => useStore.setState({ error: String(err) }))
      })
    })
    return () => void off.then((f) => f())
  }, [])

  // A Discord link pasted, or dragged where the WebView gives the page its text (Windows may hand a drag to Tauri's file drop
  // only: then a paste does it). Rust checks and fetches it. Text fields keep their own paste.
  useEffect(() => {
    const take = (e: ClipboardEvent | DragEvent) => {
      const text = discordText(e instanceof ClipboardEvent ? e.clipboardData : e.dataTransfer)
      if (!text || (e instanceof ClipboardEvent && (e.target as HTMLElement | null)?.closest?.('input, textarea, [contenteditable]'))) return
      e.preventDefault()
      void takeLink(text)
    }
    const over = (e: DragEvent) => e.dataTransfer?.types.includes('text/uri-list') && e.preventDefault()
    window.addEventListener('paste', take)
    window.addEventListener('drop', take)
    window.addEventListener('dragover', over)
    return () => {
      window.removeEventListener('paste', take)
      window.removeEventListener('drop', take)
      window.removeEventListener('dragover', over)
    }
  }, [])

  // shortcut: polls engine at 4 Hz. Switch to Tauri events if it shows in profiles.
  useEffect(() => {
    if (!local) return
    const id = setInterval(() => api.playerStatus().then(onLocal), 250)
    return () => clearInterval(id)
  }, [local, onLocal])

  const centerParts = arrangeParts(choice, PART_GROUPS.playerBar[1])
  const actionParts = arrangeParts(choice, PART_GROUPS.playerBar[2])
  // The bar's menu: what the theme hid first, then the player's own. Right-click keeps the play controls; More, beside
  // them, has them only if the bar lost them. Nothing playing: the app's menu alone.
  const barEntries = (controls: boolean): MenuEntry[] => {
    const missing = now ? hiddenPartEntries(actionParts, away, controls) : []
    return [...missing, ...(missing.length ? ['-' as const] : []), ...playerMenu({ controls })]
  }
  const center: Record<string, ReactNode> = {
    transport: <Transport />,
    progress: (
      <div className="flex w-full items-center gap-3 text-xs text-ink-2 tabular-nums">
        <TimeText part="elapsed" />
        <SeekBar className="flex-1" />
        <TimeText part="total" />
      </div>
    ),
  }
  const actions: Record<string, ReactNode> = {
    room: <RoomPill compact />,
    sleep: <SleepButton always={sleepButton} />,
    lyrics: <PanelButton panel="lyrics" label={tr('Lyrics')} icon={Quotes} />,
    upNext: <PanelButton panel="upNext" label={tr('Up next')} icon={Queue} />,
    volume: <VolumeControl />,
    // The rare ones (picture in picture, sleep timer, Karaoke, Cover display, share…): the player's menu, as on a
    // right-click (a calm bar, plan-v2 › U2).
    more: (
      <RoundButton label={tr('More')} kind="plain" size="sm" disabled={!now} onClick={(e) => openMenu(e, barEntries(!centerParts.includes('transport')), { place: 'above' })}>
        <DotsThree size={20} weight="bold" />
      </RoundButton>
    ),
    fullScreen: (
      <RoundButton label={tr('Now playing, full screen')} kind="plain" size="sm" disabled={!now} onClick={() => setFull(true)}>
        <ArrowsOutSimple size={18} />
      </RoundButton>
    ),
  }
  const blocks: Record<string, ReactNode> = {
    // The phone: the whole song area opens Now Playing (a thumb's target, not two small ones).
    song: (
      <div onClick={phone && now ? () => setFull(true) : undefined} className="flex w-85 min-w-0 items-center gap-3 phone:w-auto phone:flex-1 phone:self-stretch">
        <button disabled={!now} onClick={() => setFull(true)} title={now ? tr('Open Now Playing') : undefined} className="relative shrink-0">
          {/* New song: its cover fades in. */}
          <Cover key={now?.trackId ?? now?.title} className="fade-in" title={now?.title ?? ''} art={track && trackArt(track)} size={phone ? 44 : 56} />
          <RoomFloats />
        </button>
        <span key={now?.trackId ?? now?.title} className="swap-in flex min-w-0 flex-col items-start gap-1">
          <button disabled={!now} onClick={() => setFull(true)} title={now ? tr('Open Now Playing') : undefined} className="max-w-full truncate text-left text-sm font-medium">
            {now?.title ?? tr('Nothing playing')}
          </button>
          {now ? (
            // Mockup: artist · where it plays from (setting readout), details in the tooltip. The phone keeps the artist
            // whole: Now Playing says the source.
            <span className="flex max-w-full min-w-0 items-center gap-1 text-[0.8125rem] text-ink-2">
              {phone ? <span className="min-w-0 truncate">{artistName(now.artist)}</span> : <ArtistLink now={now} className="min-w-0 truncate" />}
              {readout && !phone && (
                <span title={viaTitle(now.via, now.path)} className="flex shrink-0 items-center gap-1">
                  {now.artist && '· '}
                  <SourceIcon source={viaSource[now.via]} size={12} />
                  {now.via === 'local' ? tr('Local file') : sourceLabel[viaSource[now.via]]}
                </span>
              )}
            </span>
          ) : offer ? (
            // Sync Mode: what another PC played last, one click goes on from there.
            <button onClick={pickUp} title={`${offer.track.title} · ${offer.track.artist}`} className="max-w-full truncate text-left text-[0.8125rem] text-ink-2 hover:text-ink hover:underline">
              {tr('Resume “{title}” from {device}', { title: offer.track.title, device: offer.deviceName })}
            </button>
          ) : (
            <span className="truncate text-[0.8125rem] text-ink-2">{phoneApp ? tr('Search for a song to play') : tr('Play a YouTube track or drop audio files here')}</span>
          )}
        </span>
        <LikeButton />
      </div>
    ),
    center: (
      <div className="flex w-140 min-w-0 flex-col items-center gap-1">
        {centerParts.map((part) => (
          <ArrangePart key={part} owner="playerBar" part={part}>
            {center[part]}
          </ArrangePart>
        ))}
      </div>
    ),
    actions: (
      <div className="flex w-85 items-center justify-end gap-2">
        {actionParts.map((part) => (
          <ArrangePart key={part} owner="playerBar" part={part}>
            {actions[part]}
          </ArrangePart>
        ))}
      </div>
    ),
  }

  return (
    // On the window's background, under the panels (docs/design.md).
    // Phone layout: a mini player (cover, song, like, previous / play / next, a progress line); Now Playing has the rest.
    <footer dir="ltr" data-surface="playerBar" ref={volumeWheelRef} onContextMenu={onMenu(() => barEntries(true))} style={{ order }} className={`relative flex shrink-0 items-center justify-between gap-6 px-4 phone:h-16 phone:gap-2 phone:px-3 ${hidden ? 'h-0' : 'h-22'}`}>
      {/* In key order: each iframe keeps its place as the two swap roles (a moved iframe reloads). */}
      {now?.youtubeId &&
        relay !== undefined &&
        [...(tail ? [tail] : []), { key: frameKey, videoId: now.youtubeId }]
          .sort((a, b) => a.key - b.key)
          .map((f) => <YouTubeFrame key={f.key} relay={relay} frameKey={f.key} videoId={f.videoId} tail={f === tail} idle={f === tail && !!tail?.done} cue={f === tail && !!tail?.cue} />)}
      {!hidden && (
        <>
      {phone && now && <ProgressLine className="absolute inset-x-3 top-0" />}

      {phone ? (
        <>
          {blocks.song}
          <Transport size="sm" mini />
        </>
      ) : (
        arrangeParts(choice, PART_GROUPS.playerBar[0]).map((block) => (
          <ArrangePart key={block} owner="playerBar" part={block}>
            {blocks[block]}
          </ArrangePart>
        ))
      )}
        </>
      )}
    </footer>
  )
}
