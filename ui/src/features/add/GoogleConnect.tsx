import { GoogleLogo, YoutubeLogo } from '@phosphor-icons/react'
import { useStore } from '../../app/store'
import { tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { Led } from '../../shared/ui/controls'
import { useGoogleAccounts } from '../sources/google'
import { Card, useInRows } from './Card'

/** YouTube Music: Google's own sign-in page, then the playlists come in on their own. */
export function GoogleConnect() {
  const { data, waiting, signIn } = useGoogleAccounts()
  const busy = useStore((s) => s.busy)
  const inRows = useInRows()
  return (
    <Card icon={YoutubeLogo} title="YouTube Music" sub={inRows ? tr('Your playlists and Liked Music') : tr('Sign in with Google to import your YouTube Music playlists and Liked Music. No keys.')}>
      {data?.signedIn ? (
        <p className="mt-auto flex items-center gap-2 text-xs text-ink-2">
          <Led on /> {busy ? tr('Importing…') : tr('Connected')}
        </p>
      ) : (
        <Button variant={inRows ? 'ghost' : 'primary'} onClick={() => signIn(false)} className="mt-auto self-start">
          <GoogleLogo size={14} weight="bold" /> {waiting ? tr('Waiting for Google…') : tr('Sign in with Google')}
        </Button>
      )}
    </Card>
  )
}
