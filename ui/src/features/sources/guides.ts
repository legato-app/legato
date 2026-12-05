import { msg } from '../../shared/i18n/i18n'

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
