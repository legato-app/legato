import { openAppInfo } from '../features/add/phoneMic'
import { tr } from '../shared/i18n/i18n'
import { LOCAL_NETWORK_REFUSED, whenLocalNetworkRefused } from '../shared/localNetwork'
import { useStore } from './store'

/** Android 17 refused the local network: one line with the way to its app info, where the permission is given. */
export function installLocalNetworkNotice() {
  whenLocalNetworkRefused(() => {
    useStore.getState().notify(tr(LOCAL_NETWORK_REFUSED), { kind: 'error', action: { label: tr('Open app info'), run: () => openAppInfo() } })
  })
  return () => whenLocalNetworkRefused(undefined)
}
