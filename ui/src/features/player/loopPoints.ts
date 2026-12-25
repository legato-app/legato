import { create } from 'zustand'

/**
 * A–B loop for practising: from the Live Editor's panel (Lite, which has none: the player's menu) or the L key, the moment now becomes the loop's start (A) or end
 * (B); at B the song goes back to A, until the loop is cleared or another song starts. A playback aid only: never saved
 * with the song's edit, a version, a preset or a `.lmix`. Done from the position the player reports (a quarter of a
 * second late for a file, so B is reached a moment after it), no change to the engine. `abLoop.ts` runs it, after the first screen.
 */
export const useLoop = create<{ song: string | null; a: number | null; b: number | null }>(() => ({ song: null, a: null, b: null }))
