import { useSettings } from '../../app/settings'
import { useStore } from '../../app/store'
import { tr } from '../../shared/i18n/i18n'
import { due } from './autosyncDue'
import { wasCutShort } from './firstImport'
import { importPlaylists } from './google'

/** Legato closed in the middle of the first import: said at the next launch, unless the automatic sync brings the rest. */
function offerTheRest() {
  const { status, notify } = useStore.getState()
  if (!wasCutShort() || !status.youtube.connected || useSettings.getState().settings.autoSync) return
  notify(tr('Legato closed before all your YouTube Music playlists came in.'), { kind: 'info', sticky: true, action: { label: tr('Import playlists now'), run: () => void importPlaylists() } })
}

/** Looked at every minute: a sync is due 15 min after the last one, whoever ran it. */
const LOOK = 60_000

/**
 * Settings › Accounts › Update every 15 minutes (off by default, offered at sign-in): YouTube Music's lists come in
 * again by themselves while the app is open. Not while another sync or an import runs; quiet (no toast). Started after
 * the first screen (deferred.ts). Returns cleanup.
 */
export function startAutoSync(): () => void {
  const look = () => {
    const s = useStore.getState()
    if (!useSettings.getState().settings.autoSync || s.busy || s.importRun || !s.status.youtube.connected) return
    if (!due(s.lastSync && { at: s.lastSync.at, refused: s.lastSync.report.refused }, Date.now())) return
    void s.sync({ auto: true })
  }
  offerTheRest()
  look()
  const timer = setInterval(look, LOOK)
  return () => clearInterval(timer)
}
