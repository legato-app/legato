import { useEffect, useState } from 'react'
import { useSettings } from '../../app/settings'
import { notifyError } from '../../app/notifyError'
import { api, type ThemeCodeReview } from '../../shared/api'
import { tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { reviewThemeCode, themeCodeHere, useCodeAllowed } from './themeCode'
import { forgetThemeCode } from './themeCodeHost'

/** Appearance, under "Let themes run code": where the current theme's code stands on this PC, and the way to change it. */
export function ThemeCodeStatus() {
  const allowed = useSettings((state) => state.settings.themeCode)
  // Only a theme of one's own has code (presets and System have none); the stored object, so the same between renders.
  const theme = useSettings((state) => state.settings.customThemes.find((own) => own.id === state.settings.theme))
  // The import's own dialog allows it while this shows.
  const allowedTimes = useCodeAllowed((state) => state.times)
  const [review, setReview] = useState<ThemeCodeReview | null>(null)
  const script = theme?.script
  const id = theme?.id
  useEffect(() => {
    setReview(null)
    if (!id || !script || !themeCodeHere || !allowed) return
    let gone = false
    api.themeCodeReview(id, script).then((read) => !gone && setReview(read), notifyError)
    return () => void (gone = true)
  }, [id, script, allowed, allowedTimes])
  if (!review || !theme) return null
  const name = theme.name
  const askAgain = async () => setReview(await reviewThemeCode(theme, 'asked'))
  const takeBack = async () => {
    await forgetThemeCode(theme).catch(notifyError)
    setReview({ ...review, status: 'pending' })
  }
  const said = {
    allowed: tr('The code of “{name}” is allowed on this PC.', { name }),
    pending: tr('“{name}” comes with code you haven’t allowed on this PC.', { name }),
    newer: tr('This theme’s code needs a newer Legato: its colors, CSS and layout apply.'),
    refused: tr('This theme’s code can’t run: {problem}', { problem: review.problem ?? '' }),
  }[review.status]
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line px-4 py-3 text-xs text-ink-2">
      <div className="flex min-w-0 flex-col gap-1">
        <p>{said}</p>
        {review.safeStart && <p>{review.safeStart === 'shiftHeld' ? tr('No theme runs code until Legato restarts: Shift was held as it started.') : tr('No theme runs code until Legato restarts: the last run didn’t close properly.')}</p>}
      </div>
      {review.status === 'pending' && (
        <Button variant="ghost" onClick={() => void askAgain()}>
          {tr('Review…')}
        </Button>
      )}
      {review.status === 'allowed' && (
        <Button variant="ghost" onClick={() => void takeBack()}>
          {tr('Take back')}
        </Button>
      )}
    </div>
  )
}
