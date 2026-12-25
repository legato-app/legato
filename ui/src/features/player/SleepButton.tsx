import { Moon } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { tr } from '../../shared/i18n/i18n'
import { openMenu } from '../../shared/ui/ContextMenu'
import { sleepLabel, sleepMenu, useSleep } from './sleep'

/**
 * Sleep timer: a moon; on, it shows the time left (minute steps). Without `always`: only while a timer runs (set from
 * More). `stacked`: the time under the moon, for the phone's mini player where the width goes to the song.
 */
export function SleepButton({ always = false, stacked = false }: { always?: boolean; stacked?: boolean }) {
  const ends = useSleep((s) => s.ends)
  const [, tick] = useState(0)
  useEffect(() => {
    if (typeof ends !== 'number') return
    const id = setInterval(() => tick((n) => n + 1), 15_000)
    return () => clearInterval(id)
  }, [ends])
  const left = sleepLabel(ends)
  if (!always && !left) return null
  return (
    <button type="button" title={tr('Sleep timer')} aria-label={left ? `${tr('Sleep timer')}: ${left}` : tr('Sleep timer')} onClick={(e) => openMenu(e, sleepMenu(), { place: 'above' })} className={`flex shrink-0 items-center rounded-full font-semibold transition hover:bg-raised ${stacked ? 'min-h-10 max-w-14 flex-col justify-center px-1 text-center text-[0.6875rem] leading-tight' : 'h-8 gap-1.5 px-2 text-xs'} ${left ? 'text-accent-ink' : 'text-ink-3 hover:text-ink'}`}>
      <Moon size={16} weight={left ? 'fill' : 'regular'} />
      {left && <span className="tabular-nums">{left}</span>}
    </button>
  )
}
