import { useStore } from '../../app/store'
import { tr } from '../../shared/i18n/i18n'

/** An empty playlist made here, and its page opened. */
export async function newPlaylist() {
  const { editPlaylist, go } = useStore.getState()
  const id = await editPlaylist({ type: 'create', name: tr('New playlist') })
  if (id !== null) go({ name: 'playlist', id })
}
