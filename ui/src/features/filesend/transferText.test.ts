import { describe, expect, it } from 'vitest'
import { transferText, trustedDevices } from './transferText'
import type { FileTransfer, SyncDeviceRow } from '../../shared/generated'

const transfer = (change: Partial<FileTransfer>): FileTransfer => ({ sending: true, device: 'Desk', files: 3, bytes: 3 * 1024 * 1024, doneFiles: 0, doneBytes: 0, stage: 'asking', leftOut: 0, failed: 0, ...change })

describe('transferText', () => {
  it('tells each stage, and nothing on the receiving side while its dialog asks', () => {
    expect(transferText(transfer({}))?.text).toBe('Waiting for Desk to say yes…')
    expect(transferText(transfer({ sending: false }))).toBeNull()
    expect(transferText(transfer({ stage: 'running', doneBytes: 1024 * 1024 }))).toMatchObject({ text: 'Sending to Desk: 1.0 MB of 3.0 MB', running: true })
    expect(transferText(transfer({ stage: 'done', doneFiles: 3 }))).toMatchObject({ text: 'Sent to Desk: 3 songs', running: false })
    expect(transferText(transfer({ stage: 'done', doneFiles: 1, sending: false }))?.text).toBe('Received from Desk: 1 song')
    expect(transferText(transfer({ stage: 'noRoom', sending: false }))?.kind).toBe('error')
    expect(transferText(transfer({ stage: 'declined', sending: false }))).toBeNull()
  })

  it('keeps the trusted devices that still know this one, on the network or away', () => {
    const row = (id: string, change: Partial<SyncDeviceRow>): SyncDeviceRow => ({ id, name: id, os: 'windows', form: 'desktop', trusted: true, here: false, offering: false, synced: null, refused: false, ...change })
    expect(trustedDevices([row('a', {}), row('b', { trusted: false }), row('c', { refused: true }), row('d', { here: true })]).map((r) => r.id)).toEqual(['a', 'd'])
  })
})
