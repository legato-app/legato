import { listen } from '@tauri-apps/api/event'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { tr } from '../../shared/i18n/i18n'
import { lowerSound, onItsWay, playOnLater, usePlayer } from './store'

/**
 * Headphones unplugged, Bluetooth headset or speaker off (src-tauri `unplug.rs`; a phone: `PlaybackService.kt`, through
 * media.ts): paused at once, no fade, before the speakers play it to the room. The notice's Play goes on where the music
 * stopped.
 */
export function pauseUnplugged() {
  const p = usePlayer.getState()
  if (!useSettings.getState().settings.pauseOnUnplug) return
  // Paused already: whatever was to start by itself (the next song looked up, the end of a call) doesn't.
  p.pauseNow()
  if (!p.playing) return
  useStore.getState().notify(tr('Paused: your headphones or speaker disconnected'), { action: { label: tr('Play'), run: () => usePlayer.getState().toggle() } })
}

export function startUnplugPause(): () => void {
  const off = listen('audio-output-lost', pauseUnplugged)
  return () => void off.then((f) => f())
}

let playOn: (() => void) | undefined

/** Paused for something that ends (a call), with the pause fade; false: nothing plays nor is about to. `phoneCall`: `playOnLater`'s. */
function pauseUntilOver(phoneCall?: 'came' | 'pressed'): boolean {
  const p = usePlayer.getState()
  if (!(p.playing || p.awaitedId === p.playId)) return false
  const next = onItsWay()
  if (next || !p.playing) p.pauseNow()
  else p.toggle()
  playOn = playOnLater(next, phoneCall)
  return true
}

function itIsOver() {
  playOn?.()
  playOn = undefined
}

/**
 * What became of Android's sound (`PlaybackService.kt`), while our own engine plays: `away`, another app has it for a
 * moment (a call, a voice message): paused until it is `back`, whatever `pauseOnCall` says (Windows only); `later`, the
 * same for a song just played during a call; `low`, it speaks over the music; `lost`, another player started. Without a word: the phone shows why itself. A video hears it from
 * Chromium, never from here.
 */
export function phoneSound(said: string) {
  if (said === 'back') {
    lowerSound(false)
    return itIsOver()
  }
  if (usePlayer.getState().now?.via === 'youtube') return
  if (said === 'low') lowerSound(true)
  else if (said === 'away') pauseUntilOver('came')
  else if (said === 'later') pauseUntilOver('pressed')
  else if (said === 'lost') usePlayer.getState().pauseNow()
}

/**
 * A call starts (Windows' communications ducking, same Rust module): paused, with the pause fade; it ends: plays on,
 * unless the music was played or changed meanwhile. A song that was about to start by itself starts then. Setting
 * `pauseOnCall`; off, Windows lowers it instead.
 */
export function startCallPause(): () => void {
  const off = listen<boolean>('audio-call', ({ payload: on }) => {
    if (!on) return itIsOver()
    if (!useSettings.getState().settings.pauseOnCall || !pauseUntilOver()) return
    useStore.getState().notify(tr('Paused for a call: the music plays on when it ends'))
  })
  return () => void off.then((f) => f())
}
