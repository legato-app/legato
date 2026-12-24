import { useEffect, useState } from 'react'
import { useSettings } from '../../app/settings'
import { api } from '../../shared/api'
import { formatCount } from '../../shared/format'
import { Button } from '../../shared/ui/Button'
import { Led, Toggle } from '../../shared/ui/controls'
import { labelOf } from './catalog'
import { msg, tr } from '../../shared/i18n/i18n'
import { offered } from '../../shared/liteCuts'
import { Row } from './SettingsRows'

export function ShieldSection() {
  const { settings, update } = useSettings()
  const [blocked, setBlocked] = useState(0)
  const [changed, setChanged] = useState(false)
  useEffect(() => {
    const tick = () => api.shieldStatus().then((s) => setBlocked(s.blocked))
    void tick()
    const id = setInterval(tick, 2000)
    return () => clearInterval(id)
  }, [])
  return (
    // On Privacy (2026-12-16): it was its own page, Shield.
    <section className="flex max-w-190 flex-col gap-6">
      <h2 className="kicker group-title">{tr(labelOf('Block ads and trackers'))}</h2>
      <p className="text-[0.8125rem] text-ink-2">{tr('Blocks ads and trackers with Brave’s engine (adblock-rust) and the EasyList and EasyPrivacy lists, updated every 4 days. In the YouTube player, ad slots are removed before playback.')}</p>
      <div className="rounded-xl border border-line bg-raised">
        <Row label={msg('Block ads and trackers')} sub={tr('Network: right away. YouTube player: on next launch.')}>
          <Toggle
            label={tr(labelOf('Block ads and trackers'))}
            checked={settings.shield}
            onChange={(shield) => {
              update({ shield })
              void api.setShield(shield)
              setChanged(true)
            }}
          />
        </Row>
        {offered('blockedCount') && (
          <Row label={msg('Blocked requests')} sub={tr('Since app launch')}>
            <span className="text-2xl font-semibold tabular-nums">{formatCount(blocked)}</span>
          </Row>
        )}
        <Row label={msg('Lists')} sub={tr('EasyList · EasyPrivacy · built-in rules (offline)')}>
          <span className="flex items-center gap-2 kicker">
            <Led on={settings.shield} /> {settings.shield ? tr('Active') : tr('Inactive')}
          </span>
        </Row>
      </div>
      {changed && (
        <div className="flex items-center gap-4 rounded-lg border border-line bg-recess px-4 py-3">
          <p className="flex-1 text-xs">{tr('Restart the app to apply the change to the YouTube player.')}</p>
          <Button onClick={() => void api.restartApp()}>{tr('Restart')}</Button>
        </div>
      )}
      <p className="text-xs text-ink-2">{tr('Note: YouTube’s terms forbid blocking ads in its player. Risks: YouTube may restrict your account, and playback breaks when YouTube changes its player. YouTube Premium removes ads without this risk.')}</p>
    </section>
  )
}
