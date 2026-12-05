import { create } from 'zustand'
import { api } from '../../shared/api'

/** The system's output devices and the one picked (null: the system's default), asked each time the player menu is built
 *  and, once asked, when a device is plugged in or out. */
export const useOutputs = create<{ names: string[]; current: string | null }>(() => ({ names: [], current: null }))

let watching = false

export function refreshOutputs() {
  if (!watching) {
    watching = true
    // A listen that failed is tried again at the next ask.
    api.onOutputsChanged(refreshOutputs).catch(() => (watching = false))
  }
  api.outputDevices().then((o) => useOutputs.setState({ names: o.names, current: o.current }), () => {})
}

export function chooseOutput(name: string | null) {
  api.setOutputDevice(name).then(() => useOutputs.setState({ current: name }), () => refreshOutputs())
}
