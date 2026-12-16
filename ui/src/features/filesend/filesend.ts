import { api } from '../../shared/api'
import { formatBytes } from '../../shared/format'
import { tr, trn } from '../../shared/i18n/i18n'
import { songs, transferText, trustedDevices } from './transferText'
import { ask } from '../../shared/ui/Ask'
import { notifyError } from '../../app/notifyError'
import { useStore } from '../../app/store'
import type { FileOffer, FileTransfer, SyncDeviceRow } from '../../shared/generated'

/** Paired devices files can go to, kept for the menus (they are built at once, no call on opening). */
let devices: SyncDeviceRow[] = []

export const sendableDevices = (): SyncDeviceRow[] => devices

/** One toast per direction, said again as the transfer goes. */
const toasts: { sending?: number; receiving?: number } = {}

function showTransfer(t: FileTransfer) {
  const said = transferText(t)
  if (!said) return
  const side = t.sending ? 'sending' : 'receiving'
  const { notify } = useStore.getState()
  const action = said.running ? { label: tr('Cancel'), run: () => void api.filesCancel(t.sending).catch(notifyError) } : undefined
  toasts[side] = notify(said.text, { kind: said.kind, sticky: said.running, action, id: toasts[side] })
  if (!said.running) toasts[side] = undefined
  if (t.sending && t.stage === 'asking' && t.leftOut > 0) notify(trn(t.leftOut, '{n} song has no file here and stays behind', '{n} songs have no file here and stay behind'), { kind: 'info' })
}

/** The question on the receiving device. */
async function answerOffer(offer: FileOffer) {
  const where = tr('{size}, into {folder}', { size: formatBytes(offer.bytes), folder: offer.folder })
  const left = offer.left === null ? '' : ` · ${tr('{left} will be left', { left: formatBytes(offer.left) })}`
  const yes = await ask({ title: tr('{device} wants to send you {songs}', { device: offer.device, songs: songs(offer.files) }), body: where + left, ok: tr('Receive'), cancel: tr('Not now') })
  await api.filesAnswer(yes).catch(notifyError)
}

/** Sends the local files of `tracks` to `device`; the rest is told by toasts. */
export function sendTo(device: SyncDeviceRow, trackIds: number[]) {
  void api.filesSend(device.id, trackIds).catch(notifyError)
}

/** Listens for offers and transfers, and keeps the paired devices for the menus. Returns cleanup. */
export function startFileSend(): () => void {
  const refresh = () =>
    void api
      .devicesStatus()
      .then((status) => (devices = trustedDevices(status.rows)))
      .catch(() => {})
  refresh()
  const offs = [api.onDevices(refresh), api.onFileOffer((offer) => void answerOffer(offer)), api.onFileTransfer(showTransfer)]
  return () => offs.forEach((off) => void off.then((stop) => stop()))
}
