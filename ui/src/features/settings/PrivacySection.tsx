import { ArrowSquareOut } from '@phosphor-icons/react'
import { openUrl } from '@tauri-apps/plugin-opener'
import { useEffect, useState } from 'react'
import { api, type Contact } from '../../shared/api'
import { formatCount, timeAgo } from '../../shared/format'
import { PRIVACY_PAGE } from '../../shared/links'
import { byVia, countText, VIA_LABELS, WHY_LABELS } from './privacy'
import { Button } from '../../shared/ui/Button'
import { tr } from '../../shared/i18n/i18n'
import { phoneApp } from '../../shared/platform'
import { Group } from './SettingsRows'

/** Every host talked to today (music_core::netlog), refreshed while open. */
export function PrivacySection() {
  const [contacts, setContacts] = useState<Contact[] | null>(null)
  useEffect(() => {
    const tick = () => api.netToday(-new Date().getTimezoneOffset() * 60).then(setContacts, () => setContacts([]))
    void tick()
    const id = setInterval(tick, 3000)
    return () => clearInterval(id)
  }, [])
  const groups = byVia(contacts ?? [])
  return (
    <div className="flex max-w-190 flex-col gap-6">
      <div className="flex flex-col items-start gap-3">
        <p className="text-[0.8125rem] text-ink-2">{phoneApp ? tr('Every host Legato talked to today, and why. Kept in memory on this phone only.') : tr('Every host Legato talked to today, and why: the app itself, its windows (YouTube’s player, sign-in pages) and plugins. Kept in memory on this PC only.')}</p>
        <Button variant="ghost" onClick={() => void openUrl(PRIVACY_PAGE).catch(() => {})}>
          <ArrowSquareOut size={14} /> {phoneApp ? tr('What leaves your phone') : tr('What leaves your PC')}
        </Button>
      </div>
      {contacts && !groups.length && <p className="text-[0.8125rem] text-ink-2">{tr('Nothing yet today.')}</p>}
      {groups.map((g) => (
        <Group key={g.via} title={VIA_LABELS[g.via]} count={g.rows.length}>
          <div className="divide-y divide-line rounded-xl border border-line bg-raised">
            {g.rows.map((c) => (
              <div key={c.host + c.why} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-0.5 px-4 py-2.5 text-[0.8125rem]">
                <span title={c.host} className="truncate font-mono">
                  {c.host}
                </span>
                <span className="text-end text-ink-2 tabular-nums">{countText(c)}</span>
                <span className="truncate text-ink-2">
                  {tr(WHY_LABELS[c.why])}
                  {c.blocked > 0 && ` · ${tr('Blocked: {n}', { n: formatCount(c.blocked) })}`}
                </span>
                <span className="text-end text-xs text-ink-3">{timeAgo(c.last)}</span>
              </div>
            ))}
          </div>
        </Group>
      ))}
    </div>
  )
}
