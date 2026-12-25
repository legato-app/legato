import { listen } from '@tauri-apps/api/event'
import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { tr } from '../../shared/i18n/i18n'
import { onItsWay, playOnLater, usePlayer } from './store'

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

/**
 * A call starts (Windows' communications ducking, same Rust module): paused, with the pause fade; it ends: plays on,
 * unless the music was played or changed meanwhile. A song that was about to start by itself starts then. Setting
 * `pauseOnCall`; off, Windows lowers it instead.
 */
export function startCallPause(): () => void {
  let playOn: (() => void) | undefined
  const off = listen<boolean>('audio-call', ({ payload: on }) => {
    const p = usePlayer.getState()
    if (!on) {
      playOn?.()
      playOn = undefined
      return
    }
    if (!useSettings.getState().settings.pauseOnCall || !(p.playing || p.awaitedId === p.playId)) return
    const next = onItsWay()
    if (next || !p.playing) p.pauseNow()
    else p.toggle()
    playOn = playOnLater(next)
    useStore.getState().notify(tr('Paused for a call: the music plays on when it ends'))
  })
  return () => void off.then((f) => f())
}
