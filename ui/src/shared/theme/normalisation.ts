import type { AdaptiveLevel, Settings } from './theme'

/** What Volume levelling, the setting before 2026-12-25, brought songs to: Normal. */
const LEVELLED = -14

type Saved = Pick<Settings, 'adaptiveSound' | 'adaptiveLevel' | 'levelling'>

/**
 * Volume normalisation as the settings hold it. It took the place of two settings and reads both: an older version on
 * another PC (Sync Mode) or profile still sets them, and still understands what is written here. `album`: ReplayGain's
 * album gain wherever a file has one, not only in an album played in order (who had chosen Album).
 */
export function normalisation({ adaptiveSound, adaptiveLevel, levelling }: Saved): { on: boolean; level: AdaptiveLevel; album: boolean } {
  return { on: adaptiveSound || levelling !== 'off', level: adaptiveSound ? adaptiveLevel : LEVELLED, album: levelling === 'album' }
}

/** The settings to write for a level picked, or off: both, since either one alone keeps it on. */
export const normalise = (level: AdaptiveLevel | null): Partial<Saved> => (level === null ? { adaptiveSound: false, levelling: 'off' } : { adaptiveSound: true, adaptiveLevel: level })
