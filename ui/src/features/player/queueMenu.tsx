import { ClipboardText, FloppyDisk, MinusCircle, X } from '@phosphor-icons/react'
import { copyText } from '../../app/copyText'
import { notifyError } from '../../app/notifyError'
import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { dateLocale, tr, trn } from '../../shared/i18n/i18n'
import { askText } from '../../shared/ui/Ask'
import type { MenuEntry } from '../../shared/ui/ContextMenu'
import { CaretRight } from '../../shared/ui/directional'
import { shaped } from '../menusLater'
import { repeatsAhead } from './queue'
import { isRemote, usePlayer } from './store'

/** The whole queue in play order as a new playlist (recommendations join the library on the way). */
async function saveQueue() {
  const { list, order } = usePlayer.getState()
  const { refreshChanged, notify, go } = useStore.getState()
  const name = await askText({ title: tr('Save the queue as a playlist'), ok: tr('Save'), value: tr('Queue of {date}', { date: new Date().toLocaleDateString(dateLocale()) }) })
  if (!name) return
  try {
    const ids: number[] = []
    for (const i of order) {
      const t = list[i]
      if (t) ids.push(isRemote(t) ? await api.addTrack(t) : t.id)
    }
    const id = await api.editPlaylist({ type: 'create', name })
    if (id === null) return
    await api.editPlaylist({ type: 'add', id, trackIds: ids })
    await refreshChanged()
    notify(tr('Saved as the playlist “{name}”', { name }), { action: { label: tr('Open'), run: () => go({ name: 'playlist', id }) } })
  } catch (e) {
    notifyError(e)
  }
}

/** Up next's own menu (right-click on the panel, not on a row): the whole queue. */
export function queueMenu(onHide: () => void): Promise<MenuEntry[]> {
  const { list, order, index, shuffle, toggleShuffle, clearNext, dequeue } = usePlayer.getState()
  const queue = order.length > 0
  const ahead = repeatsAhead(order, index, (i) => list[i]?.id)
  const songs = order.flatMap((i) => list[i] ?? [])
  return shaped('queue', [
    queue && { id: 'saveQueue', label: tr('Save the queue as a playlist'), icon: <FloppyDisk size={16} />, onSelect: () => void saveQueue() },
    queue && { id: 'shuffle', label: tr('Shuffle'), checked: shuffle, onSelect: toggleShuffle },
    ahead.length > 0 && { id: 'removeRepeats', label: trn(ahead.length, 'Remove {n} repeat', 'Remove {n} repeats'), icon: <MinusCircle size={16} />, onSelect: () => dequeue(ahead) },
    queue && order.indexOf(index) < order.length - 1 && { id: 'clearNext', label: tr('Clear what’s next'), icon: <X size={16} />, onSelect: clearNext },
    songs.length > 1 && { id: 'copyList', label: tr('Copy song list'), icon: <ClipboardText size={16} />, onSelect: () => void copyText(songs.map((t) => `${t.artist} – ${t.title}`).join('\n'), trn(songs.length, '{n} song copied', '{n} songs copied')) },
    '-',
    { id: 'hideUpNext', label: tr('Hide up next'), icon: <CaretRight size={16} />, onSelect: onHide },
  ])
}
