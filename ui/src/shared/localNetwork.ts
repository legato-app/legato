import { oneAtATime, type Bridge } from './bridge'
import { msg, tr } from './i18n/i18n'

const bridge = () => (globalThis as unknown as { LegatoNetwork?: Bridge }).LegatoNetwork

/** Android's refusal, shown with "Open app info" after it. */
export const LOCAL_NETWORK_REFUSED = msg('Android keeps Legato away from your local network. Allow Nearby devices in Legato’s app info › Permissions.')

/** The refusal as an error: it was already said on screen (`whenLocalNetworkRefused`), so what catches it stays quiet. */
export class LocalNetworkRefused extends Error {
  constructor() {
    super(tr(LOCAL_NETWORK_REFUSED))
    this.name = 'LocalNetworkRefused'
  }
}

export const isLocalNetworkRefused = (error: unknown) => error instanceof LocalNetworkRefused

const question = oneAtATime()
const yes = (data: unknown) => data === 'yes'

/**
 * May the app use the local network? Android 17's own dialog the first time; below Android 17 the phone answers yes at
 * once (nothing blocks it there). No bridge (a PC, the demo): true.
 */
export function askLocalNetwork(network = bridge()): Promise<boolean> {
  return network ? question(network, 'ask', yes) : Promise.resolve(true)
}

/** The same answer with no dialog: is it allowed now? No bridge: true. */
export function checkLocalNetwork(network = bridge()): Promise<boolean> {
  return network ? question(network, 'check', yes) : Promise.resolve(true)
}

let onRefused: (() => void) | undefined

/** Who says the refusal on screen, with its button (the shell, `app/localNetworkNotice.ts`): api.ts sits below the store. */
export function whenLocalNetworkRefused(handler: (() => void) | undefined) {
  onRefused = handler
}

/** `askLocalNetwork`, saying the refusal on screen when it is one. */
export async function allowLocalNetwork(network = bridge()): Promise<boolean> {
  const allowed = await askLocalNetwork(network)
  if (!allowed) onRefused?.()
  return allowed
}

/** `call` (a command that talks on the local network, started by the user) once Android lets it; else it never runs. */
export async function withLocalNetwork<T>(call: () => Promise<T>, network = bridge()): Promise<T> {
  if (!(await allowLocalNetwork(network))) throw new LocalNetworkRefused()
  return call()
}
