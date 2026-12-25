import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { DEFAULTS } from '../../shared/theme/theme'
import { normalisation, normalise } from '../../shared/theme/normalisation'
import { usePlayer } from './store'

/** Songs listened to before the question: enough to have met a loud one after a quiet one. */
export const LISTENS = 50

/**
 * Volume normalisation offered once (the owner, 2026-12-25) to who has it off: a quiet note that stays until answered, as a
 * song begins, after LISTENS songs. Turned on by itself, or offered on another PC: never. Returns the stop.
 */
export function startNormaliseOffer(): () => void {
  const wanted = () => {
    const { settings } = useSettings.getState()
    return !settings.normaliseOffered && !normalisation(settings).on
  }
  if (!wanted()) return () => {}
  let listens: number | null = null
  let stopped = false
  void api.playStats().then(
    (stats) => (listens = Object.values(stats).reduce((sum, [times]) => sum + times, 0)),
    () => {},
  )
  const off = usePlayer.subscribe((now, before) => {
    if (stopped || listens === null || !now.now || now.playId === before.playId) return
    listens++
    if (listens <= LISTENS || !wanted()) return
    stop()
    const { update } = useSettings.getState()
    update({ normaliseOffered: true })
    useStore.getState().notify(tr('Some songs louder than others? Volume normalisation plays them all at the same volume.'), {
      kind: 'info',
      sticky: true,
      action: { label: tr('Turn on'), run: () => update(normalise(DEFAULTS.adaptiveLevel)) },
    })
  })
  const stop = () => {
    stopped = true
    off()
  }
  return stop
}
