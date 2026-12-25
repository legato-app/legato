import { djMore } from './autoDj'
import { inPlayOrder } from './crowd'
import { endListen } from './listens'
import './shuffleRedraw'
import { similarForQueue } from './radio'
import { onQueueEnd, usePlayer } from './store'

/** Songs added when Up next runs out. */
const MORE = 15

/**
 * The songs added as Up next runs out (always: there is no switch any more, docs/recommendation.md): songs like the whole queue, scored by your taste with
 * a dose of the new and a cap per artist (similarRank.ts, score.ts, radio.ts).
 * The Auto-DJ on: its own picks instead (autoDj.ts).
 */
export async function similarSongs(): Promise<void> {
  if (usePlayer.getState().dj) return void djMore()
  // Next on the last song: its listen is over, and skipped early it asks for nothing like it.
  endListen(false)
  const { list, order, index, enqueue } = usePlayer.getState()
  const { queue, at } = inPlayOrder(list, order, index)
  const more = await similarForQueue(queue, at, MORE)
  const now = usePlayer.getState()
  // Something else played or queued while the answer came: these songs are not for that queue.
  if (!more.length || now.list !== list || now.index !== index) return
  // The app's pick, not the user's: at the end, outside "added by you".
  enqueue(more, false, false)
}

onQueueEnd(similarSongs)
