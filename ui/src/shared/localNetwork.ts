import { msg, tr } from './i18n/i18n'

/** Android 17's side of the local network permission (`MainActivity.kt`, the app's own page only). */
interface NetworkBridge {
  postMessage(text: string): void
  onmessage: ((e: { data: unknown }) => void) | null
}

const bridge = () => (globalThis as unknown as { LegatoNetwork?: NetworkBridge }).LegatoNetwork

/** Android's refusal, shown with "Open app info" after it. */
export const LOCAL_NETWORK_REFUSED = msg('Android keeps Legato away from your local network. Allow Nearby devices in Legato’s app info › Permissions.')

/**
 * May the app use the local network? Android 17's own dialog the first time; below Android 17 the phone answers yes at once
 * (nothing blocks it there). No bridge (a PC, the demo): true.
 */
export function askLocalNetwork(network = bridge()): Promise<boolean> {
  if (!network) return Promise.resolve(true)
  return new Promise((resolve) => {
    network.onmessage = (e) => {
      network.onmessage = null
      resolve(e.data === 'yes')
    }
    network.postMessage('ask')
  })
}

let onRefused: (() => void) | undefined

/** Who says the refusal on screen, with its button (the shell, `app/localNetworkNotice.ts`): api.ts sits below the store. */
export function whenLocalNetworkRefused(handler: (() => void) | undefined) {
  onRefused = handler
}

/** `call` (a command that talks on the local network, started by the user) once Android lets it; else it never runs. */
export async function withLocalNetwork<T>(call: () => Promise<T>, network = bridge()): Promise<T> {
  if (!(await askLocalNetwork(network))) {
    onRefused?.()
    throw new Error(tr(LOCAL_NETWORK_REFUSED))
  }
  return call()
}
