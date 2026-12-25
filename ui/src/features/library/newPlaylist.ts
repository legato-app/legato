import { notifyError } from '../../app/notifyError'
import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { tr, trn } from '../../shared/i18n/i18n'
import { askText } from '../../shared/ui/Ask'

/** An empty playlist made here, and its page opened. */
export async function newPlaylist() {
  const { editPlaylist, go } = useStore.getState()
  const id = await editPlaylist({ type: 'create', name: tr('New playlist') })
  if (id !== null) go({ name: 'playlist', id })
}

/** A private playlist made on YouTube Music, with these library songs, and its page opened. Asked once: a refusal is said, nothing is made here. */
export async function newYoutubePlaylist(songs: () => number[] | Promise<number[]> = () => []) {
  const name = await askText({ title: tr('New playlist on YouTube Music'), ok: tr('Create'), value: tr('New playlist') })
  if (!name) return
  const { notify, refreshChanged, go } = useStore.getState()
  try {
    const { id, leftOut } = await api.ytmPlaylistCreate(name, await songs())
    notify([tr('“{name}” is on YouTube Music, private', { name }), leftOut > 0 && trn(leftOut, '{n} song has no YouTube version: left out', '{n} songs have no YouTube version: left out')].filter(Boolean).join(' · '), { kind: 'ok' })
    await refreshChanged()
    go({ name: 'playlist', id })
  } catch (e) {
    notifyError(e)
  }
}
