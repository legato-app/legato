import { create } from 'zustand'

/**
 * What plays only to be heard in a surface of ours, not listened to: the blind test's snippets, the recap's song. No
 * listen, no scrobble, nothing of the song shown outside the player.
 */
export const useSample = create<{ by: 'blind' | 'recap' | null }>(() => ({ by: null }))

export const sampling = () => useSample.getState().by !== null
