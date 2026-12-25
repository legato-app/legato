import { notifyError } from '../../app/notifyError'
import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { tr, trn } from '../../shared/i18n/i18n'
import { askText } from '../../shared/ui/Ask'
import { nameOk } from '../ytm/playlistChange'

/** An empty playlist made here, and its page opened. */
export async function newPlaylist() {
  const { editPlaylist, go } = useStore.getState()
  const id = await editPlaylist({ type: 'create', name: tr('New playlist') })
  if (id !== null) go({ name: 'playlist', id })
}

/** A private playlist made on YouTube Music, with these library songs, and its page opened. Asked once: a refusal is said, nothing is made here. */
export async function newYoutubePlaylist(songs: () => number[] | Promise<number[]> = () => []) {
  const name = await askText({ title: tr('New playlist on YouTube Music'), ok: tr('Create'), value: tr('New playlist'), wrong: (typed) => (nameOk(typed) ? undefined : tr('1 to 100 characters, without < or >')) })
  if (!name) return
  const { notify, dismissToast, refreshChanged, go } = useStore.getState()
  // Several hundred songs take a while: nothing seen, it would be asked for twice.
  const shown = notify(tr('Making “{name}” on YouTube Music…', { name }), { kind: 'info', sticky: true })
  try {
    const { id, leftOut } = await api.ytmPlaylistCreate(name, await songs())
    notify([tr('“{name}” is on YouTube Music, private', { name }), leftOut > 0 && trn(leftOut, '{n} song has no YouTube version: left out', '{n} songs have no YouTube version: left out')].filter(Boolean).join(' · '), { kind: 'ok' })
    await refreshChanged()
    go({ name: 'playlist', id })
  } catch (e) {
    notifyError(e)
  } finally {
    dismissToast(shown)
  }
}
