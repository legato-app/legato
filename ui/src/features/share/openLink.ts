import { useStore } from '../../app/store'
import { offered } from '../../shared/liteCuts'
import { isRemixLink } from '../editor/remixLink'
import { addsSong, linkKind } from '../welcome/firstRun'
import { isShareCode } from './shareCode'

/**
 * A pasted link, or one from another app the user said yes to: share code → import, Spotify / Deezer / Apple Music /
 * YouTube playlist or album → import, a song from YouTube, SoundCloud, Deezer, Apple Music or another service → library,
 * Spotify song → the search finds it. Any other text: nothing. Settled once the import or the song is in, or failed.
 */
export async function openLink(text: string) {
  const kind = linkKind(text)
  const { importSpotify, importLink, addLink, searchFor } = useStore.getState()
  if (offered('liveEditor') && isRemixLink(text)) await import('../editor/remixFile').then((m) => m.openRemixLink(text))
  else if (isShareCode(text)) useStore.setState({ incoming: text })
  else if (kind === 'spotify') await importSpotify(text)
  else if (kind === 'deezer' || kind === 'apple' || kind === 'youtubeList') await importLink(text, kind)
  else if (addsSong(kind)) await addLink(text)
  else if (kind === 'spotifySong') searchFor(text)
}
