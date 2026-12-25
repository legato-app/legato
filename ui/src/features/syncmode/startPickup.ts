import { useStore } from '../../app/store'
import { api, type Pickup } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { usePlayer } from '../player/store'
import { pickUp, usePickup } from './pickup'
import { worthOffering } from './pickupOffer'

/** Sync Mode's part: offers what another PC played last (toast once a run, then the idle player bar). Returns cleanup. */
export function startPickup(): () => void {
  let told = false
  const offer = async (p: Pickup | null) => {
    if (!p || usePlayer.getState().now) return
    if (!worthOffering(p, await api.loadSession().catch(() => null)) || usePlayer.getState().now) return
    usePickup.setState({ offer: p })
    if (told) return
    told = true
    useStore.getState().notify(tr('{device} was playing “{title}”', { device: p.deviceName, title: p.track.title }), { kind: 'info', action: { label: tr('Resume here'), run: pickUp } })
  }
  const off = api.onSyncPickup((p) => void offer(p))
  void api.syncPickup().then(offer, () => {})
  // Playing here: this PC's own session is the newest now.
  const unsub = usePlayer.subscribe((s) => {
    if (s.now && usePickup.getState().offer) usePickup.setState({ offer: null })
  })
  return () => {
    unsub()
    void off.then((f) => f())
  }
}
