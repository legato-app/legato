import { useSettings } from '../../app/settings'
import { useDeviceEq } from './deviceEq'
import { useOutputs } from './outputs'

/** The equalizer preset of the output sound goes to, by its English name: Equalizer per output device, when it is on. */
export function useOutputPreset(): string | undefined {
  const device = useOutputs((s) => s.current)
  const preset = useDeviceEq((s) => s.map[device ?? 'default'])
  return useSettings((s) => s.settings.eqPerDevice) ? preset : undefined
}
