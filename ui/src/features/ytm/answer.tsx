import { ArrowCounterClockwise, CloudSlash, type Icon, SignIn } from '@phosphor-icons/react'
import { useEffect, useState } from 'react'
import { useStore } from '../../app/store'
import { inPlainWords } from '../../shared/diag'
import { tr } from '../../shared/i18n/i18n'
import { waitFailed } from '../../shared/loadTimes'
import { Button } from '../../shared/ui/Button'
import { EmptyState } from '../../shared/ui/EmptyState'

/**
 * What a page here asks YouTube Music: its `answer`, or the `error` said to the listener; neither while it waits. Another
 * `key` asks anew, the last answer gone at once. Never asked again by itself: only `retry` does.
 */
export function useAnswer<T>(key: string, ask: () => Promise<T>) {
  const [got, setGot] = useState<{ key: string; answer?: T; error?: string }>({ key })
  const [tries, setTries] = useState(0)
  useEffect(() => {
    let live = true
    setGot({ key })
    ask().then(
      (answer) => live && setGot({ key, answer }),
      (e) => (waitFailed('ytm'), live && setGot({ key, error: inPlainWords(e) })),
    )
    return () => void (live = false)
  }, [key, tries]) // key = what `ask` asks
  const now = got.key === key ? got : undefined
  return { answer: now?.answer, error: now?.error, retry: () => setTries((n) => n + 1) }
}

/** No answer from YouTube Music, or one with nothing in it (its own `icon`): why, and asking again. */
export function NoAnswer({ error, retry, icon = CloudSlash }: { error: string; retry: () => void; icon?: Icon }) {
  return (
    <EmptyState icon={icon} text={error}>
      <Button variant="ghost" onClick={retry}>
        <ArrowCounterClockwise size={14} /> {tr('Try again')}
      </Button>
    </EmptyState>
  )
}

/** A page of the account, signed out of it. */
export function SignInFirst() {
  return (
    <EmptyState icon={SignIn} title={tr('Sign in to YouTube Music')}>
      <Button onClick={() => useStore.getState().go({ name: 'settings', section: 'sources' })}>{tr('Sign in')}</Button>
    </EmptyState>
  )
}
