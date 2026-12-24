import { djMore } from './autoDj'
import { inPlayOrder } from './crowd'
import './shuffleRedraw'
import { endListen } from './listens'
import { similarForQueue } from './radio'
import { onQueueEnd, usePlayer } from './store'

/** Songs added when Up next runs out. */
const MORE = 15

/**
 * Up next ran out (always: there is no switch any more, docs/recommendation.md): songs like the whole queue, scored by your taste with
 * a dose of the new and a cap per artist (similarRank.ts, score.ts, radio.ts).
 * The Auto-DJ on: its own picks instead (autoDj.ts). False = nothing to add.
 */
async function similarSongs(): Promise<boolean> {
  if (usePlayer.getState().dj) return djMore()
  // Next on the last song: its listen is over, and skipped early it asks for nothing like it.
  endListen(false)
  const { list, order, index, enqueue } = usePlayer.getState()
  const { queue, at } = inPlayOrder(list, order, index)
  const more = await similarForQueue(queue, at, MORE)
  if (!more.length) return false
  const now = usePlayer.getState()
  // The queue changed while the answer came: the songs like a searched one, already there (playSong.ts), or another queue.
  if (now.list !== list || now.index !== index) return now.list[0] === list[0]
  // The app's pick, not the user's: at the end, outside "added by you".
  enqueue(more, false, false)
  return true
}

onQueueEnd(similarSongs)
