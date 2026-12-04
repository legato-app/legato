import type { Credentials } from '../../shared/api'
import { msg } from '../../shared/i18n/i18n'
import { phoneApp } from '../../shared/platform'

export interface Step {
  title: string
  text: string
  link?: { label: string; url: string }
  copy?: string
}

export interface Guide {
  pitch: string
  callout: string
  steps: Step[]
  fields: { key: keyof Credentials; label: string; secret?: boolean; placeholder: string }[]
}

/** Spotify "bring your key" walkthrough (Spotify has no keyless sign-in). Checked 2026-10; re-check when Spotify changes its dashboard. */
export const guides: Record<'spotify', Guide> = {
  spotify: {
    pitch: msg('Import your playlists and link them to other services. Your own key, 2 minutes.'),
    callout: msg('Spotify requires the key owner to have Premium, and limits each key to 5 accounts.'),
    steps: [
      {
        title: msg('Create a Spotify app'),
        text: msg('Developer dashboard → Create app. Any name and description, tick “Web API”.'),
        link: { label: msg('Open the Spotify dashboard'), url: 'https://developer.spotify.com/dashboard' },
      },
      {
        title: msg('Add the redirect address'),
        text: phoneApp ? msg('Under “Redirect URIs”, paste exactly this address, click Add, then Save:') : msg('Under “Redirect URIs”, paste exactly this address (no port), click Add, then Save:'),
        // The phone's: `PHONE_REDIRECT` (spotify.rs), a link back to the app. The PC's: its loopback.
        copy: phoneApp ? 'legato://spotify-callback' : 'http://127.0.0.1/callback',
      },
      { title: msg('Paste your Client ID'), text: msg('Your app’s Settings → Client ID. The Client secret is not needed.') },
    ],
    fields: [{ key: 'spotifyClientId', label: 'Client ID', placeholder: msg('e.g. 3f9a…7c21e') }],
  },
}

export type ExportifyPicture = 'open' | 'signIn' | 'accept' | 'pick'

/**
 * Exportify's way in four pictures (`ExportifyGuide`). A phone's differs at both ends: Exportify opens in its browser
 * and the file it saves is chosen here, where a computer's window brings every list in by itself.
 */
export const exportifySteps: { picture: ExportifyPicture; text: string; phoneText?: string }[] = [
  { picture: 'open', text: msg('Legato opens Exportify’s page in a window.'), phoneText: msg('Open Exportify') },
  { picture: 'signIn', text: msg('Sign in on Spotify’s page, only if it asks.') },
  { picture: 'accept', text: msg('Accept, so Exportify can read your lists.') },
  { picture: 'pick', text: msg('Your lists come into Legato by themselves.'), phoneText: msg('Export your lists to a file, then choose it here.') },
]
