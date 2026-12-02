import { isLocalNetworkRefused } from '../shared/localNetwork'
import { useStore } from './store'

/** An error as a toast, in plain words when it's a network failure (`notify`). Not the local network's refusal: said already. */
export const notifyError = (error: unknown) => (isLocalNetworkRefused(error) ? 0 : useStore.getState().notify(String(error), { kind: 'error' }))
