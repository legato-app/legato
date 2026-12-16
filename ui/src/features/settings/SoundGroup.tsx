import { useSettings } from '../../app/settings'
import { ADAPTIVE_LEVELS, VIZ_BANDINGS, VIZ_COLORMAPS, VIZ_COLORS, VIZ_FACES, VIZ_GRADIENTS, VIZ_PRESET_COLORS, VIZ_WEIGHTINGS, type AdaptiveLevel } from '../../shared/theme/theme'
import { Button } from '../../shared/ui/Button'
import { Segmented, Toggle } from '../../shared/ui/controls'
import { useLive } from '../player/live'
import { VIZ_BANDING_LABELS, VIZ_COLOR_LABELS, VIZ_COLORMAP_LABELS, VIZ_FACE_LABELS, VIZ_GRADIENT_LABELS, VIZ_PRESET_COLOR_LABELS, VIZ_WEIGHTING_LABELS } from '../player/vizLooks'
import { exportPreset, importPreset, removePreset } from '../player/presetFiles'
import { presetOptions } from '../player/vizPresets'
import { needleLook } from '../player/vizVu'
import { LookPicker } from './LookPicker'
import { msg, tr } from '../../shared/i18n/i18n'
import { Group, Row } from './SettingsRows'

const levelLabels: Record<AdaptiveLevel, string> = { [-20]: msg('Quiet'), [-14]: msg('Normal'), [-11]: msg('Loud') }

/** Live processing of what plays (player/live.ts): local files and previews in the app's engine, YouTube in its player. */
export function SoundGroup() {
  const { settings: s, update } = useSettings()
  const youtubeError = useLive((l) => l.error)
  const used = s.adaptiveSound || s.coverPulse || s.visualizer
  return (
    <Group title={msg('Sound processing')}>
      <div className="rounded-xl border border-line bg-raised">
        <Row setting="adaptiveSound" label={msg('Adaptive Sound')} sub={tr('Each song plays as it is, only its volume set to the level you pick: measured in its first seconds, then held, so its quiet and loud parts keep their place. Takes over from Volume levelling while on. Local files and YouTube.')} toggle />
        {s.adaptiveSound && (
          <Row label={msg('Adaptive Sound level')} sub={tr('Where songs are brought: {lufs} LUFS', { lufs: s.adaptiveLevel })}>
            <Segmented
              label={tr('Adaptive Sound level')}
              value={String(s.adaptiveLevel)}
              onChange={(v) => update({ adaptiveLevel: Number(v) as AdaptiveLevel })}
              options={ADAPTIVE_LEVELS.map((l) => ({ value: String(l), label: tr(levelLabels[l]) }))}
            />
          </Row>
        )}
        <Row setting="levelling" label={msg('Volume levelling')} sub={`${tr('Your own files play as loud as streamed songs: from their ReplayGain tags, or measured the first time they play. Album keeps an album’s quiet songs quiet, when its tags have an album gain')}. ${tr('A quiet YouTube song is raised from its second play on, once it has been heard')}`}>
          <Segmented
            label={tr('Volume levelling')}
            value={s.levelling}
            onChange={(levelling) => update({ levelling })}
            options={[
              { value: 'off', label: tr('Off') },
              { value: 'track', label: tr('Song') },
              { value: 'album', label: tr('Album') },
            ]}
          />
        </Row>
        <Row
          label={msg("Process YouTube's sound")}
          sub={
            !s.liveYoutube
              ? tr('Off: YouTube plays untouched; Adaptive Sound, the visualizer and the Live Editor work on local files only')
              : used && youtubeError
                ? tr('Not on this video: {error}. It plays as usual.', { error: youtubeError })
                : tr('Only while Adaptive Sound, the visualizer or the Live Editor are in use; otherwise YouTube plays untouched. Nothing is recorded or saved, and the video plays as usual if this fails.')
          }
        >
          <Toggle label={tr("Process YouTube's sound")} checked={s.liveYoutube} onChange={(liveYoutube) => update({ liveYoutube })} />
        </Row>
      </div>
    </Group>
  )
}

/** What moves with the music: the cover and the visualizer (Settings › Player; it reads the same live sound). */
export function VisualizerGroup() {
  const { settings: s, update } = useSettings()
  return (
    <Group title={msg('Visualizer')}>
      <div className="rounded-xl border border-line bg-raised">
        <Row setting="coverPulse" label={msg('Moving cover')} sub={s.motion ? tr('In Now Playing, the cover swells and settles with the music') : tr('Needs Animations on (Appearance)')} toggle />
        <Row setting="visualizer" label={msg('Visualizer')} sub={s.motion ? tr('In Now Playing, bars under the cover move with the music, low notes on the left') : tr('Needs Animations on (Appearance)')} toggle />
        {s.visualizer && (
          <Row setting="visualizerStyle" label={msg('Visualizer style')} sub={tr('Radial goes around a big cover; where the cover is small it shows bars. VU needles follow the average level, PPM needles the peaks')}>
            <LookPicker />
          </Row>
        )}
        {s.visualizer && needleLook(s.visualizerStyle) && (
          <Row setting="visualizerFace" label={msg('Meter face')} sub={tr('The needles’ dial: in the theme’s colors, or a warm backlit face like an old hi-fi')}>
            <Segmented label={tr('Meter face')} value={s.visualizerFace} onChange={(visualizerFace) => update({ visualizerFace })} options={VIZ_FACES.map((v) => ({ value: v, label: tr(VIZ_FACE_LABELS[v]) }))} />
          </Row>
        )}
        {s.visualizer && s.visualizerStyle === 'spectrogram' && (
          <Row setting="visualizerColormap" label={msg('Spectrogram colors')} sub={tr('In the theme’s colors, or a color map as in sound tools: dark when quiet, bright when loud')}>
            <Segmented label={tr('Spectrogram colors')} value={s.visualizerColormap} onChange={(visualizerColormap) => update({ visualizerColormap })} options={VIZ_COLORMAPS.map((v) => ({ value: v, label: tr(VIZ_COLORMAP_LABELS[v]) }))} />
          </Row>
        )}
        {s.visualizer && s.visualizerStyle === 'preset' && (
          <Row setting="visualizerPreset" label={msg('Visualizer preset')} sub={tr('Pictures that zoom, turn and flow with the music, MilkDrop’s way. Add your own from .milk or .json files')}>
            <PresetChoice />
          </Row>
        )}
        {s.visualizer && s.visualizerStyle === 'preset' && (
          <Row setting="visualizerPresetColors" label={msg('Preset colors')} sub={tr('In the theme’s colors, the picture’s light as its strength; or in the preset’s own')}>
            <Segmented label={tr('Preset colors')} value={s.visualizerPresetColors} onChange={(visualizerPresetColors) => update({ visualizerPresetColors })} options={VIZ_PRESET_COLORS.map((v) => ({ value: v, label: tr(VIZ_PRESET_COLOR_LABELS[v]) }))} />
          </Row>
        )}
        {s.visualizer && (
          <Row setting="visualizerWeighting" label={msg('Visualizer weighting')} sub={tr('Lows against highs: as measured, the highs lifted 3 dB per octave, or as the ear hears them')}>
            <Segmented
              label={tr('Visualizer weighting')}
              className="max-w-md flex-wrap rounded-3xl!"
              value={s.visualizerWeighting}
              onChange={(visualizerWeighting) => update({ visualizerWeighting })}
              options={VIZ_WEIGHTINGS.map((v) => ({ value: v, label: tr(VIZ_WEIGHTING_LABELS[v]) }))}
            />
          </Row>
        )}
        {s.visualizer && (
          <Row setting="visualizerColor" label={msg('Visualizer color')} sub={tr("The theme's text color, its accent, or the cover's color made bright enough to read")}>
            <Segmented
              label={tr('Visualizer color')}
              className="max-w-md flex-wrap rounded-3xl!"
              value={s.visualizerColor}
              onChange={(visualizerColor) => update({ visualizerColor })}
              options={VIZ_COLORS.map((v) => ({ value: v, label: tr(VIZ_COLOR_LABELS[v]) }))}
            />
          </Row>
        )}
        {s.visualizer && (
          <Row setting="visualizerGradient" label={msg('Visualizer gradient')} sub={tr('Over its color: warming to red near the top like a level meter, or a prism from red lows to violet highs')}>
            <Segmented
              label={tr('Visualizer gradient')}
              className="max-w-md flex-wrap rounded-3xl!"
              value={s.visualizerGradient}
              onChange={(visualizerGradient) => update({ visualizerGradient })}
              options={VIZ_GRADIENTS.map((v) => ({ value: v, label: tr(VIZ_GRADIENT_LABELS[v]) }))}
            />
          </Row>
        )}
        {s.visualizer && (
          <Row setting="visualizerBands" label={msg('Visualizer bands')} sub={tr('1/6 octave as measured, 1/3 octave: fewer, wider bars, like a hi-fi analyzer, or 1/12 octave: twice the detail, for a wide visualizer. Point at a big visualizer for its Hz and dB scales')}>
            <Segmented
              label={tr('Visualizer bands')}
              className="max-w-md flex-wrap rounded-3xl!"
              value={s.visualizerBands}
              onChange={(visualizerBands) => update({ visualizerBands })}
              options={VIZ_BANDINGS.map((v) => ({ value: v, label: tr(VIZ_BANDING_LABELS[v]) }))}
            />
          </Row>
        )}
        {s.visualizer && (
          <Row setting="visualizerFloor" label={msg('Visualizer reflection')} sub={tr('The bars stand on a glossy floor that reflects them')} toggle />
        )}
        {s.visualizer && (
          <Row setting="visualizerBackdrop" label={msg('Visualizer behind Now Playing')} sub={tr('Big and faint across the bottom of Now Playing, behind the song')} toggle />
        )}
        {s.visualizer && (
          <Row setting="visualizerMini" label={msg('Visualizer in the mini player')} sub={tr('A thin strip of it under the song in the mini player, wherever it sits')} toggle />
        )}
      </div>
    </Group>
  )
}

/** The Presets look's preset: the built-in ones, then the imported ones; import, export, remove. */
function PresetChoice() {
  const id = useSettings((s) => s.settings.visualizerPreset)
  const saved = useSettings((s) => s.settings.visualizerPresets)
  const update = useSettings((s) => s.update)
  const own = saved.some((p) => p.id === id)
  return (
    <div className="flex max-w-md flex-col items-end gap-2">
      <Segmented label={tr('Visualizer preset')} className="flex-wrap rounded-3xl!" value={id} onChange={(visualizerPreset) => update({ visualizerPreset })} options={presetOptions(saved)} />
      <div className="flex gap-2">
        <Button variant="ghost" onClick={() => void importPreset()}>
          {tr('Import')}
        </Button>
        <Button variant="ghost" onClick={() => void exportPreset()}>
          {tr('Export')}
        </Button>
        {own && (
          <Button variant="ghost" onClick={() => removePreset(id)}>
            {tr('Remove')}
          </Button>
        )}
      </div>
    </div>
  )
}
