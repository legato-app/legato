// Official embed driven by same postMessage protocol iframe_api uses.
// No YouTube script in our origin: remote code never gets IPC access.
export const YT_ORIGIN = 'https://www.youtube.com'

/**
 * controls false = YouTube's documented player parameters for a bare video: no control bar, no related videos from
 * other channels, no annotations, no fullscreen button, no player keyboard (our shortcuts do it). start = seconds.
 */
export function embedUrl(videoId: string, origin: string, { controls = false, start = 0, autoplay = true }: { controls?: boolean; start?: number; autoplay?: boolean } = {}) {
  const bare = controls ? '' : '&controls=0&rel=0&iv_load_policy=3&fs=0&disablekb=1'
  const at = start >= 1 ? `&start=${Math.floor(start)}` : ''
  return `${YT_ORIGIN}/embed/${encodeURIComponent(videoId)}?enablejsapi=1&autoplay=${autoplay ? 1 : 0}&playsinline=1${bare}${at}&origin=${encodeURIComponent(origin)}`
}

/** Linux: the origin of the local page the embed sits in (src-tauri/src/embed_relay.rs). Null: the frame is YouTube's. */
let relayOrigin: string | null = null
export const setRelay = (origin: string | null) => void (relayOrigin = origin)

/** That page's address for a video, the embed's own address in its query: reloading the frame reloads the page. */
export function relayUrl(origin: string, videoId: string, options: Parameters<typeof embedUrl>[2] = {}) {
  return `${origin}/embed?${embedUrl(videoId, origin, options).slice(`${YT_ORIGIN}/embed/`.length)}`
}

/** The address of an embed beside the player's own (a song's preview). */
export const embedAddress = (videoId: string, options: Parameters<typeof embedUrl>[2] = {}) => (relayOrigin ? relayUrl(relayOrigin, videoId, options) : embedUrl(videoId, location.origin, options))

export function ytPost(frame: HTMLIFrameElement | null, event: 'listening' | 'command', func?: string, args: unknown[] = []) {
  frame?.contentWindow?.postMessage(JSON.stringify({ event, func, args, id: 1, channel: 'widget' }), relayOrigin ?? YT_ORIGIN)
}

/**
 * Another video for the player already in a frame: loaded, or cued when it mustn't start. A player that answered with
 * an error may ignore that and sit unstarted: nothing sent, false (the frame needs a new page).
 */
export function loadVideo(frame: HTMLIFrameElement | null, videoId: string, { start, autoplay, failed = false }: { start: number; autoplay: boolean; failed?: boolean }) {
  if (failed) return false
  ytPost(frame, 'command', autoplay ? 'loadVideoById' : 'cueVideoById', [videoId, start])
  return true
}

/** state: -1 unstarted, 0 ended, 1 playing, 2 paused, 3 buffering, 5 cued. error: 153 = no Referer. */
export interface YtUpdate {
  state?: number
  time?: number
  duration?: number
  error?: number
  /** Watch page (blocked embeds): the video can't play at all here (region, age, removed). Why, in YouTube's words. */
  unplayable?: string
  /** With `unplayable`: the video itself is to blame (not a cookie wall), so the library health page lists its song. */
  lost?: boolean
  /** With `unplayable`: YouTube's own code for it (LOGIN_REQUIRED…), for the diagnostics log. */
  code?: string
  /** Google refused the player's request ("Sorry…" page while it limits this network; crates/shield refused.js): status. */
  refused?: number
}

/** Embed message → update. Undefined if not from YouTube (or the page around it) or not relevant. */
export function parseYt(origin: string, data: unknown): YtUpdate | undefined {
  if ((origin !== YT_ORIGIN && origin !== relayOrigin) || typeof data !== 'string') return
  let msg: { event?: string; info?: unknown; legato?: string; status?: unknown }
  try {
    msg = JSON.parse(data)
  } catch {
    return
  }
  if (msg.legato === 'refused') return typeof msg.status === 'number' ? { refused: msg.status } : undefined
  const info = msg.info as Record<string, unknown> | number | null
  switch (msg.event) {
    case 'initialDelivery':
    case 'infoDelivery': {
      if (!info || typeof info !== 'object') return
      const num = (v: unknown) => (typeof v === 'number' ? v : undefined)
      return { state: num(info.playerState), time: num(info.currentTime), duration: num(info.duration) }
    }
    case 'onStateChange':
      return typeof info === 'number' ? { state: info } : undefined
    case 'onError':
      return typeof info === 'number' ? { error: info } : undefined
  }
}
