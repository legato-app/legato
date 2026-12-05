import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { reportError } from '../../shared/diag'
import { tr } from '../../shared/i18n/i18n'
import { offered } from '../../shared/liteCuts'
import { phoneApp } from '../../shared/platform'

/** No Spotify row here to turn the direction back on, and an Exportify file still follows it. Written only when it stops
 *  imports: the directions travel between PCs (Sync Mode), and a write would undo a choice made on one with the row. */
async function allowImports() {
  const { spotify } = await api.syncDirections()
  if (spotify === 'off' || spotify === 'push') await api.setSyncDirection('spotify', 'both')
}

/** The app-key path is gone (2026-12-01): its leftovers leave the keychain, and who had a key or sign-in is told once. */
export function startSpotifyKeyNotice(): () => void {
  api.spotifyKeyRetire().then(
    (retired) => {
      if (!retired) return
      if (phoneApp || !offered('playerPageImports')) void allowImports().catch((e: unknown) => reportError('spotify', e, 'the sync direction was not reset'))
      const { notify, go } = useStore.getState()
      notify(tr('Legato no longer uses your Spotify key: it was removed. Your playlists and songs stay, and Connect Spotify, in Add music, brings in what changes.'), {
        kind: 'info',
        sticky: true,
        action: { label: tr('Connect Spotify'), run: () => go({ name: 'add' }) },
      })
    },
    (e: unknown) => reportError('spotify', e, 'the old app key was not cleared'),
  )
  return () => {}
}
