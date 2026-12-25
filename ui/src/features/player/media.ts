import { listen } from '@tauri-apps/api/event'
import { useStore } from '../../app/store'
import { api, type LibraryTrack, type MediaNow } from '../../shared/api'
import { sizedArt, trackArt } from '../../shared/art'
import { useRoom } from '../rooms/room'
import { useCasting } from './casting'
import { tr } from '../../shared/i18n/i18n'
import { note, report } from '../../shared/diag'
import { offline } from '../../shared/online'
import { nowTrack, type NowPlaying, playButton, sounding, usePlayer, waitsForCall } from './store'
import { sampling, useSample } from './sample'

/** Windows media panel / tray payload. Library row gives album and cover. */
export function mediaNow(now: NowPlaying | undefined, playing: boolean, track?: LibraryTrack, positionMs = 0, durationMs: number | null = null, asked = playing): MediaNow | null {
  if (!now) return null
  return { title: now.title, artist: now.artist, album: track?.album ?? null, playing, asked, positionMs: Math.max(0, Math.round(positionMs)), durationMs: durationMs && Math.round(durationMs), youtube: now.via === 'youtube' }
}

/**
 * The user expects music, whether or not there is sound at this instant: asked to play (a video still loading
 * included), more on its way by itself, a call to end, a listening room's next song, or a speaker that follows the queue
 * from here. The page is what starts the next song, so the tray never suspends it then.
 */
export function musicWanted(): boolean {
  const { playing, awaitedId, callId, playId } = usePlayer.getState()
  const { status, own } = useRoom.getState()
  return playing || awaitedId === playId || callId === playId || (status?.role === 'listener' && !own) || useCasting.getState().device !== null
}

/**
 * What our own engine needs of the phone's sound (Android's audio focus, `PlaybackService.kt`): 'play', a song plays;
 * 'keep', it stopped with more to come by itself (a call to end, the next song looked up); '', nothing: paused, on a
 * speaker, or a video, whose player asks for itself and would lose it to ours.
 */
export function soundNeed(): 'play' | 'keep' | '' {
  const { now, playing } = usePlayer.getState()
  if (!now || now.via === 'youtube' || useCasting.getState().device) return ''
  if (playing) return 'play'
  return musicWanted() ? 'keep' : ''
}

/** Music on its way for this long is said in the diagnostics log, with what it waits for. */
const LONG_WAIT_MS = 60_000

/** What the music waits for, in the log's words; null: it plays, or none is on its way. */
function waitsFor(): string | null {
  const { playing, awaitedId, bufferingId, playId } = usePlayer.getState()
  if (awaitedId === playId) return offline() ? 'the network' : 'the next song, and no song is loading'
  return playing && bufferingId === playId ? 'a video that is loading' : null
}

/** Media keys and panel buttons; toggle comes from the tray menu. */
export type MediaKey = 'play' | 'pause' | 'toggle' | 'next' | 'previous' | 'stop' | 'like'

/** Media key → store action. Play only acts when it changes something. */
export function keyAction(key: Exclude<MediaKey, 'pause' | 'stop'>, asked: boolean): 'toggle' | 'next' | 'prev' | 'like' | null {
  if (key === 'like') return 'like'
  if (key === 'next') return 'next'
  if (key === 'previous') return 'prev'
  if (key === 'toggle') return 'toggle'
  return asked ? null : 'toggle'
}

/** Last pushed state, to decide whether position changed beyond normal playback. */
export interface Pushed {
  info: MediaNow | null
  at: number
}

/**
 * Push needed? Windows moves the bar itself while playing: resend on track, play state or duration change, on a jump
 * (seek, > 2 s off the expected position), and every 10 s to stay in step.
 */
export function needsPush(last: Pushed | null, info: MediaNow | null, now: number): boolean {
  if (!last || !last.info || !info) return last?.info !== info
  const a = last.info
  if (a.title !== info.title || a.artist !== info.artist || a.album !== info.album || a.playing !== info.playing || a.asked !== info.asked || a.durationMs !== info.durationMs || a.youtube !== info.youtube) return true
  const expected = a.positionMs + (a.playing ? now - last.at : 0)
  return Math.abs(info.positionMs - expected) > 2000 || (info.playing && now - last.at > 10_000)
}

/** The phone's notification and lock screen (Android's MediaSession, `MainActivity.kt`): what plays, as JSON. `wanted`:
 *  `musicWanted`; `liked`: its heart (its button named here, in the app's language); `sound`: `soundNeed`; `waiting`: the
 *  word shown in the artist's place while a call lasts (`waitsForCall`). */
export function phoneMessage(info: MediaNow | null, wanted = false, liked = false, sound = '', waiting?: string): string {
  if (!info) return JSON.stringify({ wanted, sound })
  return JSON.stringify({ title: info.title, artist: info.artist, waiting, playing: info.playing, loading: info.asked && !info.playing, wanted, sound, liked, likeLabel: liked ? tr('Remove from Liked Music') : tr('Add to Liked Music'), positionMs: info.positionMs, durationMs: info.durationMs ?? -1 })
}

/** The queue for the phone's home-screen widget (`Widgets.kt`): the current song and what follows in play order, 30 rows at most, each with its index in the list (`play:<i>` plays it). */
export function phoneQueue(list: readonly { id: number; title: string; artist: string }[], order: readonly number[], index: number, max = 30): string {
  const from = Math.max(0, order.indexOf(index))
  // `k`: the song's id, the key its thumbnail is kept under on the native side (a queue change does not redo them).
  const rows = order.slice(from, from + max).flatMap((i) => (list[i] ? [{ i, t: list[i].title.slice(0, 120), a: list[i].artist.slice(0, 120), k: list[i].id }] : []))
  return JSON.stringify({ queue: rows })
}

/** The rows of the widget that show a cover: the first ones. */
export const THUMB_ROWS = 10

/** The songs among the widget's first rows whose thumbnail was not asked yet, in order. */
export function missingThumbs<T extends { id: number }>(list: readonly T[], order: readonly number[], index: number, asked: ReadonlySet<number>, max = THUMB_ROWS): T[] {
  const from = Math.max(0, order.indexOf(index))
  return order.slice(from, from + max).flatMap((i) => (list[i] && !asked.has(list[i].id) ? [list[i]] : []))
}

/** A button of the phone's notification and widgets: play, pause, next, previous, like, seek:<ms> or play:<list index>. */
export function phoneButton(text: string): { key: MediaKey } | { seek: number } | { play: number } | null {
  if (text.startsWith('seek:')) {
    const ms = Number(text.slice(5))
    return Number.isFinite(ms) ? { seek: ms } : null
  }
  if (text.startsWith('play:')) {
    const i = Number(text.slice(5))
    return Number.isInteger(i) && i >= 0 ? { play: i } : null
  }
  return ['play', 'pause', 'next', 'previous', 'like'].includes(text) ? { key: text as MediaKey } : null
}

/**
 * A picture read back as JPEG base64 through a canvas; null = failed. The page's CSP keeps `fetch` off the art scheme,
 * and its answers allow any origin, so the canvas stays readable.
 */
function jpeg(src: string): Promise<string | null> {
  return new Promise((resolve) => {
    const img = new Image()
    img.crossOrigin = 'anonymous'
    img.onload = () => {
      try {
        const c = document.createElement('canvas')
        c.width = img.naturalWidth
        c.height = img.naturalHeight
        c.getContext('2d')?.drawImage(img, 0, 0)
        resolve(c.toDataURL('image/jpeg', 0.9).split(',')[1] || null)
      } catch {
        resolve(null)
      }
    }
    img.onerror = () => resolve(null)
    img.src = src
  })
}

/** A cover for the phone: the first candidate the art scheme serves, as the thumbnail of at least `size` px (256 for the notification, 600 for the disc widget); '' = none. */
export async function phoneCover(urls: string[], load: (src: string) => Promise<string | null> = jpeg, size = 256): Promise<string> {
  for (const url of urls) {
    const data = await load(sizedArt(url, size))
    if (data) return data
  }
  return ''
}

/** The native side of the phone's media session, there only (Android's WebView). */
interface PhoneBridge {
  postMessage(text: string): void
  onmessage: ((e: { data: unknown }) => void) | null
}

/** Media keys, tray and Windows media panel follow the player. Returns cleanup. */
export function startMedia(): () => void {
  const phone = (window as unknown as { LegatoMedia?: PhoneBridge }).LegatoMedia
  let last: Pushed | null = null
  let lastTrack: number | undefined
  // Told beside the song: music wanted, and the phone's heart.
  let lastShown = ''
  // Counts the updates sent: Rust drops one that a newer one overtook.
  let turn = 0
  let isLiked: ((t: LibraryTrack) => boolean) | undefined
  // The widget's queue follows the list, its order and the song, not the position (a sample shows nothing).
  const askedThumbs = new Set<number>()
  const sendQueue = () => {
    if (!phone) return
    const s = usePlayer.getState()
    if (sampling()) return void phone.postMessage('{"queue":[]}')
    phone.postMessage(phoneQueue(s.list, s.order, s.index))
    // The first rows' covers, once per song (kept natively by id), small: the widget draws them 40 dp wide.
    if (askedThumbs.size > 200) askedThumbs.clear()
    for (const t of missingThumbs(s.list, s.order, s.index, askedThumbs)) {
      askedThumbs.add(t.id)
      void phoneCover(trackArt(t), jpeg, 128).then((d) => d && phone.postMessage(JSON.stringify({ thumb: { k: t.id, d } })))
    }
  }
  const push = () => {
    const state = usePlayer.getState()
    const { positionMs, durationMs } = state
    const { label, pauses: asked } = playButton(state)
    // A video waiting for data plays nothing: the phone's notification holds its bar still too.
    const playing = sounding(state)
    // A sample: Windows' media panel and the phone's notification would give a blind test's song away.
    const now = sampling() ? undefined : usePlayer.getState().now
    const track = now && nowTrack()
    const info = mediaNow(now, playing, track, positionMs, durationMs, asked)
    const at = Date.now()
    const fresh = now?.trackId !== lastTrack
    // New track: always (same title twice in a row is still a new item).
    const liked = !!track && !!isLiked?.(track)
    const wanted = musicWanted()
    const sound = phone ? soundNeed() : ''
    const shown = `${wanted} ${liked} ${sound}`
    if (!fresh && shown === lastShown && !needsPush(last, info, at)) return
    lastShown = shown
    last = { info, at }
    lastTrack = now?.trackId
    if (!phone) {
      void api.mediaUpdate(info, track?.ids.local ? track.id : null, track?.art ?? null, wanted, ++turn).catch(() => {})
      return
    }
    phone.postMessage(phoneMessage(info, wanted, liked, sound, waitsForCall(state) ? label : undefined))
    sendQueue()
    // Its cover follows, unless another song came first; then a bigger one for the disc widget (it draws at the widget's real size).
    if (fresh && info) {
      const id = lastTrack
      const urls = track ? trackArt(track) : []
      void phoneCover(urls).then((cover) => {
        if (lastTrack === id) phone.postMessage(JSON.stringify({ cover }))
      })
      void phoneCover(urls, jpeg, 600).then((big) => {
        if (lastTrack === id && big) phone.postMessage(JSON.stringify({ big }))
      })
    }
  }
  // A phone hears where a change ends, not its steps: a call's pause goes through "nothing to come", and Android's sound,
  // given back there, would never say that the call is over.
  let told = true
  const pushSoon = () => {
    if (!phone) return push()
    if (!told) return
    told = false
    queueMicrotask(() => {
      told = true
      push()
    })
  }
  let longWait: ReturnType<typeof setTimeout> | undefined
  const followWait = () => {
    if (!waitsFor()) {
      clearTimeout(longWait)
      longWait = undefined
    } else longWait ??= setTimeout(() => {
      const what = waitsFor()
      if (what) report('warn', 'playback', `the music has waited over a minute for ${what}`)
    }, LONG_WAIT_MS)
  }
  const unsub = usePlayer.subscribe((s, prev) => {
    followWait()
    if (s.list !== prev.list || s.order !== prev.order || s.index !== prev.index) sendQueue()
    if (s.now !== prev.now || s.playing !== prev.playing || s.positionMs !== prev.positionMs || s.durationMs !== prev.durationMs || s.bufferingId !== prev.bufferingId || s.awaitedId !== prev.awaitedId || s.callId !== prev.callId) pushSoon()
  })
  const offBlind = useSample.subscribe(pushSoon)
  const offRoom = useRoom.subscribe(pushSoon)
  const offCast = useCasting.subscribe(pushSoon)
  const run = (action: ReturnType<typeof keyAction>) => {
    const p = usePlayer.getState()
    if (action === 'like') {
      // The heart of what plays (the Stream Deck's key); never a sample's song (a blind test's is hidden).
      const t = nowTrack()
      if (t && !sampling()) void import('./like').then((m) => m.toggleLike(t))
    } else if (action === 'toggle') p.toggle()
    else if (action) p.step(action === 'next' ? 1 : -1)
  }
  const press = (key: MediaKey) => {
    const p = usePlayer.getState()
    // Our player has no stop: pausing keeps the queue. Also calls off music on its way.
    if (key === 'pause' || key === 'stop') p.setPlaying(false)
    else run(keyAction(key, playButton(p).pauses))
  }
  const offKey = listen<MediaKey>('media-key', ({ payload }) => press(payload))
  const offSeek = listen<number>('media-seek', ({ payload }) => {
    if (usePlayer.getState().now) usePlayer.getState().seek(payload)
  })
  let offLibrary = () => {}
  if (phone) {
    void import('./like').then((m) => {
      isLiked = m.isLiked
      push()
    })
    offLibrary = useStore.subscribe((s, prev) => void (s.raw !== prev.raw && push()))
    phone.onmessage = (e) => {
      const b = typeof e.data === 'string' ? phoneButton(e.data) : null
      const p = usePlayer.getState()
      const said = typeof e.data === 'string' && e.data.startsWith('sound:') ? e.data.slice(6) : undefined
      if (said) void import('./unplug').then((m) => m.phoneSound(said))
      if (e.data === 'stopped') {
        note('background', `the phone's playback service stopped, music ${musicWanted() ? 'still wanted' : 'not asked for'}`)
        // Nobody is left to say that the call is over.
        if (p.callId === p.playId) p.pauseNow()
      }
      if (e.data === 'unplugged') void import('./unplug').then((m) => m.pauseUnplugged())
      if (!b) return
      if ('seek' in b) {
        if (p.now) p.seek(b.seek)
      } else if ('play' in b) {
        // A row of the queue widget: only a song still at that place.
        if (p.list[b.play] && !sampling()) void p.playAt(b.play)
      } else if (b.key === 'play' && !p.now && !sampling()) {
        // A widget at rest shows the last song: Play brings it back.
        void import('./session').then((m) => m.playLastSession())
      } else {
        press(b.key)
      }
    }
    push()
  }
  return () => {
    if (phone) phone.onmessage = null
    unsub()
    clearTimeout(longWait)
    offBlind()
    offRoom()
    offCast()
    offLibrary()
    void offKey.then((f) => f())
    void offSeek.then((f) => f())
  }
}
