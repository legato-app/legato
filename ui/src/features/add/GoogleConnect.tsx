import { GoogleLogo, YoutubeLogo } from '@phosphor-icons/react'
import { useStore } from '../../app/store'
import { tr } from '../../shared/i18n/i18n'
import { Button } from '../../shared/ui/Button'
import { Led } from '../../shared/ui/controls'
import { importPlaylists, useGoogleAccounts } from '../sources/google'
import { Card, useInRows } from './Card'

/** YouTube Music: Google's own sign-in page, then the playlists come in on their own. As a card (the welcome) it says where the password goes. */
export function GoogleConnect() {
  const { data, waiting, signIn } = useGoogleAccounts()
  const busy = useStore((s) => s.busy)
  const nothingYet = useStore((s) => !s.playlists.some((p) => p.source === 'youtube'))
  const inRows = useInRows()
  return (
    <Card icon={YoutubeLogo} title="YouTube Music" sub={inRows ? tr('Your playlists and Liked Music') : tr('Sign in with Google to import your YouTube Music playlists and Liked Music. No keys.')} more={!inRows && !data?.signedIn && <p className="text-xs text-ink-2">{tr('You type your password on Google’s own page, never in Legato. The session stays in the app’s browser storage on this PC, like in a browser.')}</p>}>
      {data?.signedIn ? (
        <>
          <p className="mt-auto flex items-center gap-2 text-xs text-ink-2">
            <Led on /> {busy ? tr('Importing…') : tr('Connected')}
          </p>
          {/* Canceled, refused or offline: the way to ask again. */}
          {nothingYet && !busy && (
            <Button variant={inRows ? 'ghost' : 'primary'} onClick={() => void importPlaylists()} className="self-start">
              {tr('Import playlists now')}
            </Button>
          )}
        </>
      ) : (
        <Button variant={inRows ? 'ghost' : 'primary'} onClick={() => signIn(false)} className="mt-auto self-start">
          <GoogleLogo size={14} weight="bold" /> {waiting ? tr('Waiting for Google…') : tr('Sign in with Google')}
        </Button>
      )}
    </Card>
  )
}
