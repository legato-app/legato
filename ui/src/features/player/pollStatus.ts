import type { PlayerStatus } from '../../shared/api'

/**
 * The engine's status 4 times a second, one ask at a time: a slow answer never lands after a newer one, nor once
 * stopped; a failed ask is passed over. Returns the function that stops it.
 */
export function pollStatus(ask: () => Promise<PlayerStatus>, heard: (status: PlayerStatus) => void): () => void {
  let asking = false
  let over = false
  const poll = async () => {
    if (asking) return
    asking = true
    const status = await ask().catch(() => null)
    asking = false
    if (status && !over) heard(status)
  }
  const timer = setInterval(() => void poll(), 250)
  return () => {
    over = true
    clearInterval(timer)
  }
}
