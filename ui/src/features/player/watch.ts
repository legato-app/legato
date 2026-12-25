import { useEffect, useState } from 'react'
import { create } from 'zustand'
import { api, type WatchCmd, type WatchRect, type WatchReport } from '../../shared/api'
import type { YtUpdate } from './youtube'
import { tr } from '../../shared/i18n/i18n'

/**
 * Videos whose owner turned embedding off (player errors 101 / 150) play from YouTube's own watch page, in a webview
 * Rust places over the video slot (src-tauri ytwatch.rs). Same commands and updates as the embed: the player store
 * drives either one the same way, so pause, seek, volume, fades and next keep working.
 */
export const useWatch = create<{ video: string | null }>(() => ({ video: null }))

/** The watch page plays (this video, if given). */
export function watching(video?: string): boolean {
  const v = useWatch.getState().video
  return v !== null && (video === undefined || v === video)
}

/** The embed may start `video`, or cues it (restored paused, paused as it loads): never while its watch page plays it. The store opens the page
 *  before React hands the embed the video (2026-11-12: a refused video played from both, the same song twice). */
export function embedStarts(video: string, playing: boolean): boolean {
  return playing && !watching(video)
}

/** Play or Pause pressed while the embed's page loaded went nowhere: what to tell it now. Null: its address (`autoplay`) already says so. */
export function missedCommand(autoplay: boolean, starts: boolean): 'playVideo' | 'pauseVideo' | null {
  if (autoplay === starts) return null
  return starts ? 'playVideo' : 'pauseVideo'
}

/** An embed's report while the watch page plays its video: not the song's (its error 150 would drop the watch page for
 *  another upload). Started anyway (YouTube ignores a pause while a video starts): paused. */
export function embedReport(video: string, u: YtUpdate): 'pass' | 'drop' | 'pause' {
  if (!watching(video)) return 'pass'
  return u.state === 1 ? 'pause' : 'drop'
}

/** Embed command (postMessage protocol names) → watch page command. Others have no meaning there. */
export function watchCommand(func: string, args: unknown[]): WatchCmd | null {
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0)
  switch (func) {
    case 'playVideo':
      return { type: 'play' }
    case 'pauseVideo':
      return { type: 'pause' }
    case 'seekTo':
      return { type: 'seek', seconds: Math.max(0, n(args[0])) }
    case 'setVolume':
      return { type: 'volume', percent: Math.min(100, Math.max(0, n(args[0]))) }
    default:
      return null
  }
}

/** Watch page report → the embed's update. Reports for another video (late, from the page before) are dropped. */
export function watchUpdate(r: WatchReport, video: string): YtUpdate | null {
  if (r.error === 'CONSENT') return { unplayable: tr('YouTube is waiting for a cookie choice; signing in to YouTube Music (Settings › Accounts) usually clears it') }
  if (r.error) return { unplayable: r.reason || tr('YouTube doesn’t say why'), lost: true, ...(/^[A-Z_]+$/.test(r.error) && { code: r.error }) }
  if (r.videoId && r.videoId !== video) return null
  return { state: r.state ?? undefined, time: r.time ?? undefined, duration: r.duration || undefined }
}

/** CSS rect → window physical pixels (screen DPI and the interface zoom are both in devicePixelRatio). */
export function physical(r: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'>, ratio: number): WatchRect {
  return { x: r.left * ratio, y: r.top * ratio, width: r.width * ratio, height: r.height * ratio }
}

/** Every call to the watch webview goes one after the other, in the order asked: Rust runs each command on a thread of its
 *  own, so a close and an open sent in the same turn (a song change) could arrive reversed and close the wanted page. A
 *  call that fails does not stop the ones after it. */
let sent: Promise<unknown> = Promise.resolve()
export function inOrder<T>(call: () => Promise<T>): Promise<T> {
  const mine = sent.then(call)
  sent = mine.catch(() => {})
  return mine
}

/** Opens `video` from `startS` over `rect` (CSS px), or hidden (null: cover mode). */
export function openWatch(video: string, startS: number, rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'> | null) {
  useWatch.setState({ video })
  const r = rect && physical(rect, devicePixelRatio)
  placed = JSON.stringify(r)
  return inOrder(() => api.ytwatchOpen(video, startS, r))
}

export function closeWatch() {
  if (!watching()) return
  useWatch.setState({ video: null })
  void inOrder(() => api.ytwatchClose()).catch(() => {})
}

/** Black bars baked into the video: only the picture shows, like the embed's crop. */
export function cropWatch(box: { x: number; y: number; w: number; h: number }) {
  if (watching()) void inOrder(() => api.ytwatchCmd({ type: 'crop', ...box })).catch(() => {})
}

export function sendWatch(func: string, args: unknown[]) {
  const cmd = watchCommand(func, args)
  if (cmd) void inOrder(() => api.ytwatchCmd(cmd)).catch(() => {})
}

/** What opens over the video: dialogs, menus, the search bar's list. Nothing of the page can be drawn above the watch
 *  page's webview, whatever its z-index, so the webview goes while one is there (the sound goes on). Closed means
 *  unmounted: one of these kept in the page while hidden would hide the video for good. */
const OVERLAYS = '[data-modal], [aria-modal="true"], [role="menu"], #search-list'

/** One of them is open (looked for only while `active`: the watch page plays). */
export function useUnderOverlay(active: boolean): boolean {
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!active) return
    const look = () => setOpen(!!document.querySelector(OVERLAYS))
    look()
    const observer = new MutationObserver(look)
    observer.observe(document.body, { childList: true, subtree: true })
    return () => observer.disconnect()
  }, [active])
  return active && open
}

/** What the watch page must be, decided in one place (PlayerBar applies it): closed when the player has no video, or
 *  another, to play (a page left over its slot is a black box over the app, 2026-12-09); unseen while `covered` (cover
 *  mode, a dialog, a full-screen layer); else over the video slot. None: no watch page is open, nothing to decide. */
export function watchWish(open: string | null, playing: string | null, covered: boolean): 'close' | 'unseen' | 'show' | null {
  if (open === null) return null
  if (open !== playing) return 'close'
  return covered ? 'unseen' : 'show'
}

/** Follows the slot (null = hidden: cover mode, an overlay). Skips repeats: slots report often. */
let placed = ''
export function placeWatch(rect: Pick<DOMRect, 'left' | 'top' | 'width' | 'height'> | null) {
  if (!watching()) return
  const r = rect && physical(rect, devicePixelRatio)
  const key = JSON.stringify(r)
  if (key === placed) return
  placed = key
  void inOrder(() => api.ytwatchPlace(r)).catch(() => {})
}
