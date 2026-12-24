import { createElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'

vi.mock('../../shared/platform', async (original) => ({ ...(await original<object>()), phoneApp: true }))
vi.mock('../../app/settings', () => ({ useSettings: (select: (s: object) => unknown) => select({ settings: {} }) }))
vi.mock('../../shared/ui/Dialog', () => ({ Dialog: ({ children }: { children: ReactNode }) => children }))
vi.mock('../share/webcam', () => ({ scanWebcam: vi.fn() }))
vi.mock('../../app/copyText', () => ({ copyText: vi.fn() }))
vi.mock('./RoomPill', () => ({ RoomFloats: () => null }))
vi.mock('./rooms', () => ({}))
// A static render reads a store's first state: here, the one set now.
vi.mock('./room', async (original) => {
  const { useRoom, ...rest } = await original<typeof import('./room')>()
  return { ...rest, useRoom: Object.assign((select: (s: ReturnType<typeof useRoom.getState>) => unknown) => select(useRoom.getState()), useRoom) }
})
const { openInvite } = await import('./room')
const { RoomDialog } = await import('./RoomDialog')

it('the phone shows an opened invitation with its Join, and no empty field for one', () => {
  expect(renderToStaticMarkup(createElement(RoomDialog))).not.toContain('Invite link')
  const link = 'legato://room?c=042917&h=192.168.1.20:47823&r=0123456789abcdef'
  openInvite(link)
  const drawn = renderToStaticMarkup(createElement(RoomDialog))
  expect(drawn).toContain(`value="${link.replaceAll('&', '&amp;')}"`)
  // One for the code, still empty; the invitation's own can be pressed.
  expect([...drawn.matchAll(/<button([^>]*)>Join</g)].map(([, attributes]) => attributes.includes('disabled=""'))).toEqual([true, false])
  expect(drawn).not.toContain('Over the internet')
})
