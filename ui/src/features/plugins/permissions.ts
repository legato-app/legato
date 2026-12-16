import { tr } from '../../shared/i18n/i18n'

/** Permission → what it lets a plugin, or a theme's code, do: for the approval dialogs. */
export function permissionText(p: string): { text: string; risky: boolean; warning?: string } {
  if (p.startsWith('network:')) return { text: tr('Send and receive data from {host} (it can send there what it can read)', { host: p.slice(8) }), risky: true }
  switch (p) {
    case 'discord:presence':
      return { text: tr('Show what you play on Discord'), risky: true, warning: tr('Can show any text and links on your Discord profile, through the Discord app on this PC') }
    case 'player:queue':
      return { text: tr('See the play queue'), risky: false }
    case 'history:read':
      return { text: tr('Read your listening history'), risky: true, warning: tr('Sees what you listened to and when') }
    case 'player:read':
      return { text: tr('See what plays and when it changes'), risky: false }
    case 'player:control':
      return { text: tr('Play, pause, skip and choose songs'), risky: false }
    case 'library:read':
      return { text: tr('Read your songs and playlists'), risky: false }
    case 'library:write':
      return { text: tr('Make playlists and add songs to them'), risky: false }
    case 'ui':
      return { text: tr('Add menu items, a panel and notifications'), risky: false }
    case 'ui:style':
      return { text: tr('Restyle the whole interface'), risky: true }
    case 'editor':
      return { text: tr('Read and change the Live Editor’s settings'), risky: false }
    case 'lyrics:read':
      return { text: tr('See the lyrics of what plays'), risky: false }
    case 'visualizer':
      return { text: tr('Draw a look for the visualizer from the music’s levels'), risky: false }
  }
  return { text: p, risky: true }
}
