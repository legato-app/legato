import { Pause, Play, ShareNetwork, SpeakerHigh, SpeakerSlash, X } from '@phosphor-icons/react'
import { useEffect, useMemo, useReducer, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react'
import { createPortal } from 'react-dom'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { playlistKey, type LibraryTrack, type Play as Listen } from '../../shared/api'
import { trackArt } from '../../shared/art'
import { isRtl, lang, tr } from '../../shared/i18n/i18n'
import { still } from '../../shared/motion'
import { usePhone, useShort } from '../../shared/phone'
import { Button } from '../../shared/ui/Button'
import { RoundButton } from '../../shared/ui/controls'
import { CaretLeft, CaretRight } from '../../shared/ui/directional'
import { holdLayer } from '../../shared/ui/layers'
import { openMenu } from '../../shared/ui/ContextMenu'
import { Logo } from '../../shared/ui/Logo'
import { coverTracks } from '../library/covers'
import { shownIds } from '../library/likedMusic'
import { recapStoryMenu } from '../menus'
import { averageColor, type Rgb } from '../player/ambient'
import { mostPlayed, recapOf, type RecapSpan } from './recap'
import { RECAP_ASSETS } from './recapAssets'
import { cardWords, recapSlides, spanLabel, type RecapCard } from './recapCards'
import { recapClock, recapKey, slideClick, SLIDE_MS, startClock } from './recapClock'
import { useFitHeight } from './recapFit'
import { recapHue, recapLight, recapPalette, type Pool } from './recapPalette'
import { keepPairs, posterSize } from './recapPoster'
import { pickedFrom } from './recapShare'
import { Checked, useAddsUp } from './story/Checked'
import { EndControls, useShareCard } from './story/EndSlide'
import { enterAfter } from './story/lights'
import { shareParts } from './story/scenes'
import { SlideFacts } from './story/SlideFacts'
import { StoryScene } from './story/StoryScene'
import { useStorySound } from './story/storySound'
import { phoneApp } from '../../shared/platform'

/** A touch shorter than this is a tap (move); longer, a hold (pause). */
const TAP_MS = 300

/** The colour of the slide's cover, once its picture is read. */
function useCoverColor(track: LibraryTrack | undefined): Rgb | null {
  const src = track && trackArt(track)[0]
  const [read, setRead] = useState<{ src: string; color: Rgb | null } | null>(null)
  useEffect(() => {
    if (!src) return
    let live = true
    void averageColor(src).then((color) => live && setRead({ src, color }))
    return () => {
      live = false
    }
  }, [src])
  return src && read?.src === src ? read.color : null
}

/** One pool of light: a disc of `radius` px fading out, round the point `at`. */
const pool = ({ color, alpha }: Pool, radius: number, at: string) => `radial-gradient(circle ${radius}px at ${at}, color-mix(in srgb, ${color} ${Math.round(alpha * 100)}%, transparent), transparent)`

/** The slide's words: kicker, poster title (`cap`: its biggest size in px), line under it. */
function SlideCopy({ slide, secondText, cap }: { slide: Pick<RecapCard, 'scene' | 'kicker' | 'title' | 'sub'>; secondText: string; cap: number }) {
  // Durations are the titles of these two.
  const title = slide.scene === 'time' || slide.scene === 'share' ? keepPairs(slide.title) : slide.title
  return (
    <div className="@container flex w-full max-w-[640px] min-w-0 flex-col items-start gap-5 phone:gap-3">
      <p className="recap-in text-[0.9375rem] font-bold uppercase" style={{ color: secondText }}>
        {slide.kicker}
      </p>
      <h1 className="recap-in w-full font-black text-balance break-words" style={{ ...enterAfter(30), fontFamily: "'Roboto Variable', Roboto, sans-serif", fontSize: posterSize(title, cap, slide.scene === 'clock' ? 3 : 2), lineHeight: 0.9, letterSpacing: '-0.04em' }}>
        {title}
      </h1>
      {slide.sub && (
        <p className="recap-in text-2xl font-medium phone:text-[1.0625rem]" style={{ color: secondText, ...enterAfter(60) }}>
          {slide.sub}
        </p>
      )}
    </div>
  )
}

/** Your year or month in music as a full-window story, one slide after the other. */
export default function RecapStory({ history, tracks, span, onClose }: { history: Listen[]; tracks: LibraryTrack[]; span: RecapSpan; onClose: () => void }) {
  const recap = useMemo(() => recapOf(history, tracks, span), [history, tracks, span])
  const playlists = useStore((s) => s.playlists)
  const allPlaylists = useStore((s) => s.raw.playlists)
  const orders = useStore((s) => s.orders)
  const library = useStore((s) => s.tracks)
  const coverPicks = useSettings((s) => s.settings.playlistCovers)
  // The three played the most, each with the cover the app shows for it at its smallest: the first song, in the order
  // picked. Liked Music's page plays under two ids (`shownIds`).
  const played = useMemo(() => {
    const byId = new Map(library.map((track) => [track.id, track]))
    return mostPlayed(recap.playlistTimes, playlists, (id) => shownIds(id, allPlaylists))
      .slice(0, 3)
      .map(({ playlist, ms }) => ({ name: playlist.name, ms, track: coverTracks(orders[playlist.id], byId, coverPicks[playlistKey(playlist)]?.order ?? 'playlist', 1)[0] }))
  }, [recap, playlists, allPlaylists, orders, library, coverPicks])
  const slides = useMemo(() => recapSlides(recap, played), [recap, played])
  const [clock, act] = useReducer(recapClock, slides.length, startClock)
  const slide = slides[Math.min(clock.at, slides.length - 1)]
  const dark = useSettings((s) => s.current().dark)
  // Slides without a cover take the top song's colours.
  const coverColor = useCoverColor(slide.cover ?? recap.stats.topSongs[0]?.item)
  const { field, text, secondText, pools } = recapPalette(recapHue(coverColor), dark)
  const phone = usePhone()
  // A phone, upright or on its side (low and wide: the arrows stay, a finger works too). Never a desktop window.
  const short = useShort()
  const touched = phone || short
  // Animations off: no moving on by itself (the enter motion is CSS's to stop).
  const [moving] = useState(() => !still())
  // Its own Pause holds the sound too; a held finger, a hidden page or a lost focus only the slides.
  const sound = useStorySound(recap.stats.topSongs[0]?.item, clock.paused)
  const root = useRef<HTMLDivElement>(null)
  const pressedAt = useRef<number | null>(null)
  const room = useRef<HTMLDivElement>(null)
  const column = useRef<HTMLDivElement>(null)
  useFitHeight(room, column, slide.id)

  // Android's Back closes the story, from any slide, as Esc does; an open menu goes first (app/androidBack.ts).
  useEffect(() => holdLayer(onClose), [onClose])
  // Focus inside the dialog: the app's shortcuts leave Space to it.
  useEffect(() => root.current?.focus(), [])

  useEffect(() => {
    if (!moving) return
    // Minimised, behind another tab or another window, the slide waits.
    const timer = setInterval(() => document.hidden || !document.hasFocus() || act({ type: 'tick', ms: 100 }), 100)
    return () => clearInterval(timer)
  }, [moving])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const todo = recapKey(e)
      if (!todo) return
      // Heard first (capture) and kept: Space must not play or pause the music too.
      e.preventDefault()
      e.stopPropagation()
      if (todo === 'close') onClose()
      else act({ type: todo })
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [onClose])

  // A phone: a tap moves (the first third goes back), a finger held pauses.
  const press = (e: PointerEvent) => {
    // A mouse's other buttons neither hold nor move: the right one opens the menu.
    if (e.button !== 0 || (e.target as Element).closest('button')) return
    pressedAt.current = e.timeStamp
    act({ type: 'hold', held: true })
  }
  const release = (e: PointerEvent<HTMLElement>, cancelled = false) => {
    if (pressedAt.current === null) return
    const tapped = !cancelled && e.timeStamp - pressedAt.current < TAP_MS
    pressedAt.current = null
    act({ type: 'hold', held: false })
    if (!tapped) return
    const fromStart = isRtl(lang()) ? window.innerWidth - e.clientX : e.clientX
    act({ type: fromStart < window.innerWidth / 3 ? 'back' : 'next' })
  }
  // The end slide has controls to use: no tap moves there, and its strip scrolls under a finger.
  const end = slide.scene === 'share'
  const tapping = touched && !end
  const touch = tapping ? { onPointerDown: press, onPointerUp: (e: PointerEvent<HTMLElement>) => release(e), onPointerCancel: (e: PointerEvent<HTMLElement>) => release(e, true) } : {}

  const last = clock.at === slides.length - 1
  const shownPart = moving ? clock.elapsed / SLIDE_MS : 1
  const soft = `color-mix(in srgb, ${text} 30%, transparent)`
  const arrow = { color: text, background: `color-mix(in srgb, ${text} 10%, transparent)` }
  const sceneLook = { slide, lit: recapLight(coverColor), dark, secondText }
  const label = tr('Your {span} in music', { span: spanLabel(span) })
  const passed = useAddsUp(history, tracks, span)
  const share = useShareCard(slides, dark, label, recap.stats.topSongs[0]?.item, end, passed)
  const picture = share.ready && { url: share.ready.url, words: cardWords(share.ready.card) }
  // The end slide's scene: the picked card standing, whatever its own data.
  const endScene = end && { ...sceneLook, picture, parts: shareParts(share.shape === 'square') }
  // No end slide (nothing played enough to share): no way there.
  const endAt = slides.findIndex((one) => one.scene === 'share')
  const toShare = () => {
    share.setPicked(pickedFrom(slides, slide))
    act({ type: 'go', at: endAt })
  }
  const sharing = endAt >= 0 && !end
  const counter = (
    // "01 / 11" reads left to right in every language.
    <span dir="ltr" className="font-mono text-xs tabular-nums" style={{ color: secondText }} aria-label={tr('Slide {n} of {total}', { n: clock.at + 1, total: slides.length })} role="img">
      {String(clock.at + 1).padStart(2, '0')} / {String(slides.length).padStart(2, '0')}
    </span>
  )
  // The end slide on a phone: its taps don't move, so the way back is a button.
  const previous = (
    <RoundButton label={tr('Previous')} size={phone ? 'md' : 'lg'} kind="plain" style={arrow} disabled={clock.at === 0} onClick={() => act({ type: 'back' })}>
      <CaretLeft size={phone ? 18 : 22} />
    </RoundButton>
  )
  const canPause = moving && !end
  const togglePause = () => act({ type: 'pause' })
  // A finger held down pauses: no menu there, its three actions are buttons on screen.
  const menu = (event: MouseEvent) => {
    // The finger, not the window's size: a low window's mouse still has the menu.
    if ((event.nativeEvent as { pointerType?: string }).pointerType === 'touch') return event.preventDefault()
    openMenu(event, recapStoryMenu({ paused: clock.paused, togglePause: canPause ? togglePause : undefined, sound: sound.audible ? { muted: sound.muted, toggle: sound.toggleMute } : undefined, share: sharing ? toShare : undefined, close: onClose }))
  }
  const pause = canPause && (
    <RoundButton label={clock.paused ? tr('Play') : tr('Pause')} kind="plain" style={phone ? { color: field, background: text } : { color: text }} onClick={togglePause}>
      {clock.paused ? <Play size={18} weight="fill" /> : <Pause size={18} weight="fill" />}
    </RoundButton>
  )

  // On the body: a page's own box would hold `fixed` inside itself.
  return createPortal(
    <div
      ref={root}
      tabIndex={-1}
      role="dialog"
      // The app's menus and toasts stand over the story while it is open (styles.css).
      data-recap-story=""
      aria-modal="true"
      aria-label={tr('Your recap')}
      onContextMenu={menu}
      className="fixed inset-0 z-[100] flex flex-col overflow-hidden outline-none select-none"
      style={{ color: text, backgroundColor: field, backgroundImage: `url(${RECAP_ASSETS.grain}), ${pool(pools[0], phone ? 210 : 350, '85% 12%')}, ${pool(pools[1], phone ? 170 : 300, '8% 90%')}`, backgroundRepeat: 'repeat, no-repeat, no-repeat' }}
    >
      <div className="flex gap-1 px-6 pt-5 phone:px-4 phone:pt-[max(0.75rem,env(safe-area-inset-top))]" aria-hidden>
        {slides.map((s, i) => (
          <div key={s.id} className="h-1 flex-1 overflow-hidden rounded-xs" style={{ background: soft }}>
            <div className="h-full" style={{ background: text, width: `${i < clock.at ? 100 : i > clock.at ? 0 : Math.min(1, shownPart) * 100}%` }} />
          </div>
        ))}
      </div>
      <header data-tauri-drag-region className="flex items-center gap-3 px-6 py-3 phone:px-4">
        {/* The story's ground has its own colour: it is the ink the guard holds the name and mark to. */}
        <span data-brand="" className="flex items-center gap-2 text-[1.0625rem] font-bold" style={{ '--ink': text } as CSSProperties}>
          <Logo oneColor />
          <span data-brand-name="story">Legato</span>
        </span>
        <span className="min-w-0 truncate text-sm" style={{ color: secondText }}>
          {label}
        </span>
        <div className="ms-auto flex items-center gap-3">
          {!phone && counter}
          {!phone && pause}
          {sound.audible && (
            <RoundButton label={sound.muted ? tr('Unmute') : tr('Mute')} kind="plain" style={{ color: text }} onClick={sound.toggleMute}>
              {sound.muted ? <SpeakerSlash size={18} /> : <SpeakerHigh size={18} />}
            </RoundButton>
          )}
          {!phone && sharing && (
            <RoundButton label={tr('Share')} kind="plain" style={{ color: text }} onClick={toShare}>
              <ShareNetwork size={18} />
            </RoundButton>
          )}
          <RoundButton label={tr('Close')} kind="plain" style={{ color: text }} onClick={onClose}>
            <X size={18} />
          </RoundButton>
        </div>
      </header>

      {/* A mouse: a click pauses (a finger taps to move, `touch`). */}
      <main {...touch} onClick={!touched && canPause ? (e) => slideClick(e.nativeEvent, end) && togglePause() : undefined} className={`flex min-h-0 flex-1 items-center gap-6 px-6 py-2 phone:items-start phone:px-5 phone:pt-6 ${tapping ? 'short:touch-none phone:touch-none' : ''}`}>
        {!phone && previous}
        {/* The slide's room: what is taller shrinks into it (recapFit.ts). */}
        <div ref={room} className="flex h-full min-w-0 flex-1 basis-0 overflow-hidden ps-14 short:ps-2 max-[75rem]:ps-2 phone:ps-0" aria-live="polite">
          <div ref={column} key={slide.id} className="my-auto flex h-max w-full max-w-[640px] origin-top-left flex-col items-start gap-6 short:gap-3 rtl:origin-top-right phone:my-0 phone:min-h-full phone:gap-4">
            {endScene ? (
              <>
                <SlideCopy slide={{ scene: 'share', kicker: label, title: tr('Take it with you'), sub: tr('Pick a card, then save it as a picture or copy it. It goes nowhere unless you send it.') }} secondText={secondText} cap={phone ? 72 : 128} />
                <EndControls share={share} period={spanLabel(span)} plane={phone && <StoryScene {...endScene} className="h-52 min-w-0 flex-1" />} onReplay={() => act({ type: 'go', at: 0 })} />
                {passed !== null && <Checked passed={passed} secondText={secondText} />}
              </>
            ) : (
              <>
                <SlideCopy slide={slide} secondText={secondText} cap={phone ? 132 : 280} />
                {slide.scene === 'opening' && <Button onClick={() => act({ type: 'next' })}>{tr('Start')}</Button>}
                {phone && <StoryScene {...sceneLook} className="min-h-48 w-full flex-1 basis-0 data-gone:min-h-24" gives={2} />}
                <SlideFacts slide={slide} secondText={secondText} />
              </>
            )}
          </div>
        </div>
        {/* The right half: the objects. Keyed: each slide's come in afresh. */}
        {!phone && <StoryScene key={slide.id} {...(endScene || sceneLook)} className="h-full min-w-0 flex-1 basis-0" />}
        {!phone && (
          <RoundButton label={tr('Next')} size="lg" kind="plain" style={arrow} disabled={last} onClick={() => act({ type: 'next' })}>
            <CaretRight size={22} />
          </RoundButton>
        )}
      </main>

      <footer className="px-6 pt-3 pb-6 text-center text-xs short:py-1 phone:px-4 phone:pb-[max(1rem,env(safe-area-inset-bottom))]" style={{ color: secondText }}>
        {end ? (
          phone && (
            <div className="grid grid-cols-3 items-center">
              <span className="justify-self-start">{previous}</span>
              {counter}
            </div>
          )
        ) : phone ? (
          <>
            {/* Said once, on the opening. */}
            {clock.at === 0 && <p className="mb-3">{tr('Tap to move, hold to pause')}</p>}
            <div className="grid grid-cols-3 items-center">
              <span className="justify-self-start">{pause}</span>
              {counter}
              {sharing && (
                <Button variant="ghost" className="justify-self-end" onClick={toShare}>
                  <ShareNetwork size={14} />
                  {tr('Share')}
                </Button>
              )}
            </div>
          </>
        ) : short || phoneApp ? (
          // A phone on its side, or a tablet, has no keys: what a finger does, said once.
          clock.at === 0 && <p>{tr('Tap to move, hold to pause')}</p>
        ) : (
          <p>{tr('← → to move · Click or Space to pause · Esc to close')}</p>
        )}
      </footer>
    </div>,
    document.body,
  )
}
