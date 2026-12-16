import { tr } from '../../shared/i18n/i18n'
import { permissionText } from '../plugins/permissions'

/** The review's words for a theme's code: what it is, where it runs, what it may do besides restyling the app. */
export function reviewText(name: string, permissions: string[]): string {
  const lines = [tr('Besides its colors, “{name}” comes with code that changes how Legato looks.', { name }), tr('It runs on this PC only, cut off from the network, your files, your accounts and your library.')]
  if (permissions.length) lines.push('', tr('It may also:'), ...permissions.map((permission) => `• ${permissionText(permission).text}`))
  lines.push('', tr('You can take it back at any time in Settings › Appearance.'))
  return lines.join('\n')
}
