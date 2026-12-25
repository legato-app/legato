import { Check, Plus } from '@phosphor-icons/react'
import { useState } from 'react'
import { notifyError } from '../../app/notifyError'
import { Button } from '../../shared/ui/Button'

/** Something the account has or not (an artist followed, a list saved): one click, one change asked, and the words follow what the account answered, never a guess. `on`: how it is as this mounts. */
export function AccountToggle({ on: before, yes, no, change }: { on: boolean; yes: string; no: string; change: (on: boolean) => Promise<void> }) {
  const [on, setOn] = useState(before)
  const [busy, setBusy] = useState(false)
  const toggle = () => {
    setBusy(true)
    void change(!on)
      .then(() => setOn(!on), notifyError)
      .finally(() => setBusy(false))
  }
  return (
    <Button variant="ghost" disabled={busy} onClick={toggle}>
      {on ? <Check size={16} weight="bold" /> : <Plus size={16} />} {on ? yes : no}
    </Button>
  )
}
