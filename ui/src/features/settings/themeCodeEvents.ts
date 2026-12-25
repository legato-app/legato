import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { trackArt } from '../../shared/art'
import { feedPlugin } from '../plugins/pluginViz'
import { songKey } from '../player/effects'
import { applyFix, lyricsAsk } from '../player/lyricsAt'
import { NO_FIX } from '../player/lyricsFix'
import { positionNow } from '../player/Progress'
import { useSample } from '../player/sample'
import { usePlayer } from '../player/store'
import { NOW_ART_VAR, themeLyrics, themePosition, themeQueue, themeState, themeWindow } from './themeCodePayloads'

/**
 * What the running theme's code hears (plan-v2 "Theme code", slice 5): what plays, where it is, the queue, the lyrics'
 * line, the visualizer's frames, the page, the window, light or dark. Rust passes on only what its permissions allow,
 * and nothing of the song while a blind test is open. The costly ones (frames, lyrics) run only when it asked for them.
 */

const POSITION_EVERY_MS = 250
const QUEUE_EVERY_MS = 500
const WINDOW_EVERY_MS = 200
/** A line shows a moment early, as in the lyrics panel. */
const LYRICS_LEAD_MS = 200
/** The song's length decides slowed timings: waited for this long before the lyrics are asked anyway. */
const LYRICS_WAIT_MS = 1500

const send = (name: string, payload: unknown) => void api.themeCodeEvent(name, payload).catch(() => {})

/** The library row of what plays, if it has one. */
function nowSong() {
  const { now, list } = usePlayer.getState()
  if (now?.trackId === undefined) return undefined
  return useStore.getState().tracks.find((track) => track.id === now.trackId) ?? list.find((track) => track.id === now.trackId)
}

/** The cover of what plays, put in `--now-art` for the theme's CSS. True when there is one. */
function showNowArt(): boolean {
  const song = nowSong()
  const cover = song ? trackArt(song)[0] : undefined
  document.documentElement.style.setProperty(NOW_ART_VAR, cover ? `url("${cover}")` : 'none')
  return !!cover
}

/** `theme.player.state()` and the 'state' event. */
export function nowState() {
  const { now, playing, durationMs } = usePlayer.getState()
  const song = nowSong()
  return themeState(now, song, playing, durationMs, !!song && trackArt(song).length > 0)
}

/** `theme.player.queue()` and the 'queue' event. */
export function nowQueue() {
  const { list, order, index } = usePlayer.getState()
  return themeQueue(list, order, index)
}

const nowWindow = () => themeWindow(window.innerWidth, window.innerHeight, document.hasFocus(), !document.hidden)
const nowScheme = () => ({ dark: useSettings.getState().current().dark })

/** Sends the running code `id` what it may hear, from now until the returned stop. `asked`: its permissions. */
export function startThemeEvents(id: string, asked: string[]): () => void {
  const offs: (() => void)[] = []
  const later = (run: () => void, ms: number) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    offs.push(() => clearTimeout(timer))
    return () => {
      if (timer === undefined) timer = setTimeout(() => ((timer = undefined), run()), ms)
    }
  }

  // What plays, and its cover in `--now-art`.
  const sendState = () => {
    showNowArt()
    send('state', nowState())
  }
  const sendQueue = later(() => send('queue', nowQueue()), QUEUE_EVERY_MS)

  // The lyrics, asked once per song (a theme with `lyrics:read` only), then their line as the song goes.
  const lyricsWanted = asked.includes('lyrics:read')
  let lyrics: { lines: { ms: number; text: string }[] } | null = null
  let lineSent: number | undefined
  let lyricsTimer: ReturnType<typeof setTimeout> | undefined
  offs.push(() => clearTimeout(lyricsTimer))
  const sendLine = (force = false) => {
    if (!lyricsWanted) return
    const said = themeLyrics(lyrics, positionNow() + LYRICS_LEAD_MS)
    if (!force && said.index === lineSent) return
    lineSent = said.index
    send('lyrics', said)
  }
  const askLyrics = () => {
    clearTimeout(lyricsTimer)
    const { now, durationMs } = usePlayer.getState()
    const song = songKey(now)
    lyrics = null
    sendLine(true)
    if (!lyricsWanted || !now || !song) return
    const ask = () => {
      const fix = useSettings.getState().settings.lyricsSync[song] ?? NO_FIX
      void api
        .lyrics(lyricsAsk(now, nowSong(), usePlayer.getState().durationMs))
        .then((found) => {
          if (songKey(usePlayer.getState().now) !== song) return
          lyrics = { lines: found?.lines.length ? applyFix(found.lines, fix) : [] }
          sendLine(true)
        })
        .catch(() => {})
    }
    if (durationMs !== null) ask()
    else lyricsTimer = setTimeout(ask, LYRICS_WAIT_MS)
  }

  // Where the song is: 4 times a second while it plays and the window shows.
  let ticking: ReturnType<typeof setInterval> | undefined
  const tick = () => {
    send('position', themePosition(positionNow(), usePlayer.getState().durationMs))
    sendLine()
  }
  const followPosition = () => {
    const on = usePlayer.getState().playing && !document.hidden
    if (on && ticking === undefined) ticking = setInterval(tick, POSITION_EVERY_MS)
    if (!on && ticking !== undefined) {
      clearInterval(ticking)
      ticking = undefined
    }
  }
  offs.push(() => clearInterval(ticking))

  // The visualizer's frames (a theme with `visualizer` only), while the window shows.
  let releaseFrames: (() => void) | undefined
  const followFrames = () => {
    const on = asked.includes('visualizer') && !document.hidden
    if (on && !releaseFrames) releaseFrames = feedPlugin(id)
    if (!on && releaseFrames) {
      releaseFrames()
      releaseFrames = undefined
    }
  }
  offs.push(() => releaseFrames?.())

  offs.push(
    usePlayer.subscribe((state, before) => {
      if (state.now !== before.now) {
        sendState()
        if (songKey(state.now) !== songKey(before.now)) askLyrics()
      } else if (state.playing !== before.playing || state.durationMs !== before.durationMs) send('state', nowState())
      if (state.list !== before.list || state.order !== before.order || state.index !== before.index) sendQueue()
      if (state.playing !== before.playing) followPosition()
      // Seeked: said at once, not at the next tick.
      if (state.positionMs !== before.positionMs && !state.playing) send('position', themePosition(state.positionMs, state.durationMs))
    }),
  )
  // A library row read later (its album, its cover).
  offs.push(useStore.subscribe((state, before) => state.tracks !== before.tracks && sendState()))
  offs.push(useStore.subscribe((state, before) => state.view.name !== before.view.name && send('page', { name: state.view.name })))
  let dark = nowScheme().dark
  offs.push(
    useSettings.subscribe(() => {
      const scheme = nowScheme()
      if (scheme.dark === dark) return
      dark = scheme.dark
      send('scheme', scheme)
    }),
  )
  // A blind test over: Rust held back what plays meanwhile, so it is said again.
  offs.push(
    useSample.subscribe((sample, before) => {
      if (sample.by === null && before.by !== null) sendAll()
    }),
  )

  const sendWindow = later(() => send('window', nowWindow()), WINDOW_EVERY_MS)
  const onShown = () => {
    sendWindow()
    followPosition()
    followFrames()
  }
  window.addEventListener('resize', sendWindow)
  window.addEventListener('focus', sendWindow)
  window.addEventListener('blur', sendWindow)
  document.addEventListener('visibilitychange', onShown)
  offs.push(() => {
    window.removeEventListener('resize', sendWindow)
    window.removeEventListener('focus', sendWindow)
    window.removeEventListener('blur', sendWindow)
    document.removeEventListener('visibilitychange', onShown)
  })

  function sendAll() {
    sendState()
    send('queue', nowQueue())
    send('position', themePosition(positionNow(), usePlayer.getState().durationMs))
    send('page', { name: useStore.getState().view.name })
    send('window', nowWindow())
    send('scheme', nowScheme())
    sendLine(true)
  }
  sendAll()
  askLyrics()
  followPosition()
  followFrames()
  return () => {
    for (const off of offs) off()
    document.documentElement.style.removeProperty(NOW_ART_VAR)
  }
}
