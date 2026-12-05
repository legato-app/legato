import { Info } from '@phosphor-icons/react'
import { useEffect, useMemo, useState } from 'react'
import { api, type LibraryTrack, type Play } from '../../../shared/api'
import { tr } from '../../../shared/i18n/i18n'
import { playsIn, type RecapSpan } from '../recap'
import { addsUp } from '../recapChecks'

/** Devices Sync Mode knows beside this one: those met in this run, or those paired, whichever are more. */
async function otherDevices() {
  const [sync, network] = await Promise.all([api.syncStatus().catch(() => null), api.devicesStatus().catch(() => null)])
  return Math.max(sync?.devices.length ?? 0, network?.rows.filter((row) => row.trusted).length ?? 0)
}

/** Whether the span's plays hold nothing impossible. Null until the devices are known. */
export function useAddsUp(history: Play[], tracks: LibraryTrack[], span: RecapSpan): boolean | null {
  const [others, setOthers] = useState<number | null>(null)
  useEffect(() => void otherDevices().then(setOthers), [])
  return useMemo(() => (others === null ? null : addsUp(playsIn(history, span), tracks, others)), [history, tracks, span, others])
}

/** Under the last card, for the user's eyes: what the check found, and on demand what it can and cannot tell. */
export function Checked({ passed, secondText }: { passed: boolean; secondText: string }) {
  const [open, setOpen] = useState(false)
  if (!passed) return <p className="text-xs" style={{ color: secondText }}>{tr('Some plays don’t add up (for example, a clock changed), so this recap carries no check.')}</p>
  return (
    <div className="flex max-w-md flex-col gap-1 text-xs" style={{ color: secondText }}>
      <p className="flex items-center gap-1.5">
        {tr('Checked by Legato: no impossible plays')}
        <button type="button" aria-expanded={open} aria-label={tr('About this check')} title={tr('About this check')} onClick={() => setOpen(!open)} className="grid size-6 place-items-center rounded-full phone:size-11">
          <Info size={14} />
        </button>
      </p>
      {open && <p>{tr('Legato looked for what a real history can’t hold: plays in the future, more listening than there was time, one play many times longer than its song. It can’t tell a careful edit from real listening: no app without a server can.')}</p>}
    </div>
  )
}
