import { formatBytes } from '../../shared/format'
import { tr, trn } from '../../shared/i18n/i18n'
import type { FileTransfer, SyncDeviceRow } from '../../shared/generated'

/** Trusted devices, the ones that still know this one. Away ones too: `here` can miss a device a network keeps quiet about,
 *  and sending to one that is really away says so (`files_send`). */
export const trustedDevices = (rows: SyncDeviceRow[]): SyncDeviceRow[] => rows.filter((row) => row.trusted && !row.refused)

export const songs = (n: number) => trn(n, '{n} song', '{n} songs')

/** What a transfer's toast says at each stage; null when nothing is said (the receiving side's question is a dialog). */
export function transferText(t: FileTransfer): { text: string; kind?: 'error' | 'info'; running: boolean } | null {
  const progress = { device: t.device, done: formatBytes(t.doneBytes), total: formatBytes(t.bytes) }
  switch (t.stage) {
    case 'asking':
      return t.sending ? { text: tr('Waiting for {device} to say yes…', { device: t.device }), kind: 'info', running: true } : null
    case 'running':
      return { text: t.sending ? tr('Sending to {device}: {done} of {total}', progress) : tr('Receiving from {device}: {done} of {total}', progress), kind: 'info', running: true }
    case 'done':
      return { text: t.sending ? tr('Sent to {device}: {songs}', { device: t.device, songs: songs(t.doneFiles) }) : tr('Received from {device}: {songs}', { device: t.device, songs: songs(t.doneFiles) }), running: false }
    case 'declined':
      return t.sending ? { text: tr('{device} said no', { device: t.device }), kind: 'info', running: false } : null
    case 'noRoom':
      return { text: t.sending ? tr('Not enough room on {device}', { device: t.device }) : tr('Not enough room on this device'), kind: 'error', running: false }
    case 'busy':
      return { text: tr('{device} is busy with another transfer', { device: t.device }), kind: 'info', running: false }
    case 'cancelled':
      return { text: tr('Transfer stopped'), kind: 'info', running: false }
    case 'failed':
      return { text: tr('The transfer stopped before the end'), kind: 'error', running: false }
  }
}

