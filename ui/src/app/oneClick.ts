import { usePhone } from '../shared/phone'
import { phoneApp } from '../shared/platform'
import { useSettings } from './settings'

/** One click plays a song's row (Settings › Clicks). A finger's tap always does: the phone, on its side or a tablet too, has no such setting. */
export function usePlaysOnClick() {
  const single = useSettings((state) => state.settings.clickToPlay === 'single')
  const phone = usePhone()
  return single || phone || phoneApp
}
