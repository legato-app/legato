import { expect, it, vi } from 'vitest'
import { LocalNetworkRefused } from '../shared/localNetwork'
import { notifyError } from './notifyError'

const notify = vi.fn(() => 7)
vi.mock('./store', () => ({ useStore: { getState: () => ({ notify }) } }))

it('shows any error as an error toast', () => {
  expect(notifyError(new Error('offline'))).toBe(7)
  expect(notify).toHaveBeenCalledWith('Error: offline', { kind: 'error' })
})

it('says nothing of the local network refusal: its own toast has said it', () => {
  notify.mockClear()
  expect(notifyError(new LocalNetworkRefused())).toBe(0)
  expect(notify).not.toHaveBeenCalled()
})
