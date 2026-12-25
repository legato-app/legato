import { useEffect, useMemo } from 'react'
import { useShallow } from 'zustand/react/shallow'
import { useSettings } from '../../app/settings'
import { startEditor, useEditor } from '../editor/editor'
import { useScreen } from '../../shared/screen'
import { useDeviceEq } from './deviceEq'
import { extrasFor } from './screenExtras'
import { neutral, withDeviceEq } from './effects'
import { refreshOutputs, useOutputs } from './outputs'
import { overlapDue } from './fade'
import { sendLive, setEnding, startLive } from './live'
import { useLoudListeners } from './loudFeed'
import { claimViz, useVizListeners, viz as frames } from './vizFrames'
import { wantsWave } from './vizLooks'
import { songFade, usePlayer } from './store'
import { startLoudness } from './loudness'
import { offered } from '../../shared/liteCuts'
import { normalisation } from '../../shared/theme/normalisation'

// Who plays now, for levels: the native engine (local files, server songs, previews) or YouTube. Spotify: its own app, none.
const playing = () => {
  const via = usePlayer.getState().now?.via
  return via === 'local' || via === 'server' || via === 'preview' ? 'native' : via === 'youtube' ? 'youtube' : null
}

/** Live processing follows the settings (Settings › Advanced › Sound) and the Live Editor. Mounted once, by the player bar. */
export function useLiveSync() {
  const { adaptive, targetLufs, coverPulse: pulseAsked, earlyEnds, skipSilence, liveYoutube, fine, wave } = useSettings(
    useShallow(({ settings: s }) => ({ adaptive: normalisation(s).on, targetLufs: normalisation(s).level, coverPulse: s.coverPulse, earlyEnds: s.earlyEnds, skipSilence: s.skipSilence, liveYoutube: s.liveYoutube, fine: s.visualizerBands === 'twelfth', wave: wantsWave(s.visualizerStyle) })),
  )
  // The 60 Hz frames (Visualizer v2): YouTube's side makes them only while a view listens.
  const vizAsked = useVizListeners((s) => s.n > 0)
  // The loudness meter reads the levels, not the frames.
  const meterAsked = useLoudListeners((s) => s.n > 0)
  // The phone's screen off: what only feeds the screen (the visualizer, the moving cover, the loudness meter) is not analysed; processing is.
  const watching = useScreen((s) => s.on)
  const { coverPulse, viz, meter } = extrasFor(watching, { coverPulse: pulseAsked && offered('visualizer'), viz: vizAsked, meter: meterAsked })
  const own = useEditor((s) => s.effects)
  // Equalizer per output device: the picked output's preset joins the song's own edit.
  const device = useOutputs((s) => s.current)
  const preset = useDeviceEq((s) => s.map[device ?? 'default'])
  const perDevice = useSettings((s) => s.settings.eqPerDevice)
  const effects = useMemo(() => (perDevice ? withDeviceEq(own, preset) : own), [own, preset, perDevice])
  // The output Rust brought back at start is only known here once asked: else the default's preset would play.
  useEffect(() => {
    if (perDevice) refreshOutputs()
  }, [perDevice])
  // This page owns the visualizer stream from the start: a worker left by a page before a reload is stopped.
  useEffect(() => {
    if (offered('visualizer')) claimViz()
  }, [])
  // Twelfths: the engine's frames in 121 bands; the scopes: with their wave blocks (YouTube's through the wish below).
  useEffect(() => frames.setAsk({ fine, wave }), [fine, wave])
  useEffect(() => startLive(playing), [])
  // Lite has no Live Editor: a song's saved edit stays in the library and isn't applied.
  useEffect(() => (offered('liveEditor') ? startEditor() : undefined), [])
  // Volume normalisation: how loud songs are, told and learned. An edit changes that: nothing is learned from an edited play.
  const untouched = neutral({ ...effects, on: true })
  useEffect(() => (adaptive ? startLoudness(() => untouched) : undefined), [adaptive, untouched])
  // Fade out under way: a normalisation gain still settling holds. Synchronous with the position, so the playing frame hears it before an
  // overlap hands the live link to the next song's embed.
  useEffect(() => usePlayer.subscribe((s) => setEnding(overlapDue(s.positionMs, s.durationMs, songFade(s)))), [])
  useEffect(() => {
    // Bypassed edits keep processing attached: A / B switches at once. Levels alone (moving cover, early ends) only listen.
    const process = adaptive || !untouched
    sendLive({ on: process || coverPulse || viz || meter, levels: process || coverPulse || meter, ends: earlyEnds || skipSilence, listen: !process, adaptive, targetLufs, viz, fine, wave, youtube: liveYoutube && offered('youtubeSound'), effects })
  }, [adaptive, targetLufs, untouched, coverPulse, earlyEnds, skipSilence, liveYoutube, effects, viz, meter, fine, wave])
}
