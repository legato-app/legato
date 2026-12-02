import { notifyError } from '../../app/notifyError'
import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { msg, tr } from '../../shared/i18n/i18n'
import { allowLocalNetwork, checkLocalNetwork } from '../../shared/localNetwork'

/** Sync over the network is on, and Android 17 blocks the local network: nothing is found, nothing syncs. */
export const SYNC_BLOCKED = msg('Android blocks sync with your devices')

/**
 * Android's dialog, then the network sync started again: the discovery that started while blocked hears nothing, and
 * Rust only starts it when it isn't running, so it is stopped and started anew. False when refused (said on screen).
 */
export async function allowNetworkSync(): Promise<boolean> {
  if (!(await allowLocalNetwork())) return false
  await api.devicesNetwork(false)
  await api.devicesNetwork(true)
  return true
}

/** At launch: sync over the network is on but Android blocks it (an update to Android 17 asks nothing by itself): one line, with Allow. */
export async function warnIfSyncBlocked(): Promise<void> {
  const status = await api.devicesStatus()
  if (!status.network || (await checkLocalNetwork())) return
  useStore.getState().notify(tr(SYNC_BLOCKED), { kind: 'info', action: { label: tr('Allow'), run: () => void allowNetworkSync().catch(notifyError) } })
}
