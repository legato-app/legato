import { reportError } from '../../shared/diag'
import { readStored, writeStored } from '../../shared/stored'

const DONE = 'lyricsBackfill'

/**
 * Once per profile: the lyrics of the local files already known are read for the search (new and changed files bring
 * theirs at each scan). Started, never awaited: the first screen's signal doesn't wait. Cut short: the next launch
 * reads them again.
 */
export async function startLyricsBackfill(read: () => Promise<unknown>): Promise<() => void> {
  if (!readStored(DONE, false)) {
    void read()
      .then(() => writeStored(DONE, true))
      .catch((error) => reportError('library', error, 'The local files’ lyrics were not read'))
  }
  return () => {}
}
