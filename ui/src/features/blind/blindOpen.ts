import { create } from 'zustand'
import type { LibraryTrack } from '../../shared/api'
import { useSample } from '../player/sample'

/** The blind test covers the whole window while it is open (Settings › Playback › Blind test, off by default; app menu › Blind test…). */
/** `pool`: the songs a game is made from (a playlist's); none = the whole library. */
export const useBlind = create<{ open: boolean; pool?: LibraryTrack[] }>(() => ({ open: false }))
// The only writers of `open`, and of its sample: the two can't drift apart.
export const openBlind = (pool?: LibraryTrack[]) => {
  useSample.setState({ by: 'blind' })
  useBlind.setState({ open: true, pool })
}
export const closeBlind = () => {
  useSample.setState({ by: null })
  useBlind.setState({ open: false, pool: undefined })
}
