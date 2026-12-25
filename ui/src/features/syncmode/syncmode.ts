import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { offered } from '../../shared/liteCuts'
import { onScreen } from '../../shared/screen'
import { loadSong, useEditor } from '../editor/editor'
import { warnIfSyncBlocked } from './networkBlocked'
import { unreadableText } from './merged'
import { startPickup } from './startPickup'

/**
 * Sync Mode in the interface (mounted once): another PC's changes reload what they touched. OneDrive on this PC and
 * the question never asked: asked once, the answer is in Settings › Sync Mode.
 */
export function startSyncMode(): () => void {
  // Dec 2026: no toast here. A device syncs every few seconds while both are open, and its plays and songs aren't
  // news (the owner: a stream of toasts for nothing). A sync asked for says what it brought (`syncedText`).
  const off = api.onSync((m) => {
    if (m.settings) void useSettings.getState().reload()
    void useStore.getState().refreshChanged()
    // Edits from a full app stay in Lite's library, unread.
    if (m.edits && offered('liveEditor')) void loadSong(useEditor.getState().song)
  })
  const unreadable = api.onSyncUnreadable((names) => {
    for (const name of names) useStore.getState().notify(unreadableText(name), { kind: 'info' })
  })
  void api
    .syncStatus()
    .then((s) => {
      if (s.folder || s.asked || !s.onedrive.length) return
      void api.syncDismiss()
      useStore.getState().notify(tr('OneDrive is on this PC: sync your library and settings with your other PCs?'), { kind: 'info', action: { label: tr('Set up'), run: () => useStore.getState().go({ name: 'settings', section: 'sync' }) } })
    })
    .catch(() => {})
  void warnIfSyncBlocked().catch(() => {})
  const pickup = startPickup()
  // Back on screen (a phone woken, a window restored): your devices sync now, no visit to the Sync screen needed. Leaving
  // it too: a phone's last changes go out before Android freezes the app (its playback service lingers 30 s for that).
  const back = () => void api.devicesWake().catch(() => {})
  document.addEventListener('visibilitychange', back)
  // Android: the page always looks visible (MainActivity.kt's KeepVisible): onResume and onPause call this instead (shared/screen.ts).
  const offScreen = onScreen(back)
  return () => {
    document.removeEventListener('visibilitychange', back)
    offScreen()
    pickup()
    void off.then((f) => f())
    void unreadable.then((f) => f())
  }
}
