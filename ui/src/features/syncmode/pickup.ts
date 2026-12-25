import { create } from 'zustand'
import { useStore } from '../../app/store'
import type { Pickup } from '../../shared/api'
import { remoteTrack, usePlayer } from '../player/store'

/** Another PC's last song, offered while nothing plays here (player bar). */
export const usePickup = create<{ offer: Pickup | null }>(() => ({ offer: null }))

/** Plays the offered song here, from where the other PC was. */
export function pickUp() {
  const p = usePickup.getState().offer
  if (!p) return
  usePickup.setState({ offer: null })
  const t = (p.trackId != null && useStore.getState().tracks.find((x) => x.id === p.trackId)) || remoteTrack(p.track)
  usePlayer.getState().resume({ list: [t], index: 0, order: [], added: [], shuffle: false, repeat: 'off', positionMs: p.positionMs, paused: false })
}
