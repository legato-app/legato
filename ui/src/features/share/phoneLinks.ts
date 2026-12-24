import { openSearch, showLibrary } from '../../app/places'
import { useStore } from '../../app/store'
import { msg, tr } from '../../shared/i18n/i18n'
import { offered } from '../../shared/liteCuts'
import { linksBridge } from '../../shared/phoneShare'
import { ask } from '../../shared/ui/Ask'
import { isRemixLink } from '../editor/remixLink'
import { playLastSession } from '../player/session'
import { usePlayer } from '../player/store'
import { openInvite, ROOM_LINK } from '../rooms/room'
import { isListLink, linkKind, songLink } from '../welcome/firstRun'
import { openLink } from './openLink'
import { isShareCode } from './shareCode'

/** The first web address of a shared text ("Song title https://…"), without what a sentence puts after it. */
export const sharedAddress = (text: string) => /https?:\/\/[^\s<>"]+/i.exec(text)?.[0].replace(/[).,;:!?'’»]+$/, '') ?? ''

/** What the user is asked before a link from outside does anything; null: not a link Legato opens. */
export function questionFor(link: string): { title: string; ok: string } | null {
  if (isShareCode(link) || (offered('liveEditor') && isRemixLink(link)) || linkKind(link) === 'spotifySong') return { title: msg('Open this link in Legato?'), ok: msg('Open') }
  if (isListLink(link)) return { title: msg('Import this playlist or album?'), ok: msg('Import') }
  return songLink(link) ? { title: msg('Add this song to your library?'), ok: msg('Add') } : null
}

/** The icon's shortcuts: Android's side made sure they are ours (`Links.shortcut`). */
function goTo(place: string) {
  if (place === 'resume') return void playLastSession()
  usePlayer.getState().setFull(false)
  if (place === 'search') openSearch()
  if (place === 'library') showLibrary(true)
}

const LINK_SHOWN = 120

/** `link:<legato://…>` or `text:<shared text>` (`Links.message`). Any app can send one: read as a pasted link, never as a file. */
async function take(message: string) {
  if (message.startsWith('go:')) return goTo(message.slice(3))
  const link = message.startsWith('link:') ? message.slice(5) : message.startsWith('text:') ? sharedAddress(message.slice(5)) : ''
  // The room's own view waits for a Join.
  if (offered('listeningRooms') && link.startsWith(ROOM_LINK)) return openInvite(link)
  const question = questionFor(link)
  if (!question) return void useStore.getState().notify(tr('There is no link here that Legato can open'), { kind: 'info' })
  const body = link.length > LINK_SHOWN ? `${link.slice(0, LINK_SHOWN)}…` : link
  if (await ask({ title: tr(question.title), body, ok: tr(question.ok) })) openLink(link)
}

/** The phone only: a `legato://` link opened, a text shared into Legato or a shortcut of its icon, now (it may have started the app) and later. */
export function startPhoneLinks() {
  const bridge = linksBridge()
  if (!bridge) return
  bridge.onmessage = (event) => void take(String(event.data))
  bridge.postMessage('ready')
}
