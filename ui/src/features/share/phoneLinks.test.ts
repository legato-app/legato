import { beforeEach, expect, it, vi } from 'vitest'
import type { Bridge } from '../../shared/bridge'

const ask = vi.fn<(o: { title: string; body?: string }) => Promise<boolean>>()
const openLink = vi.fn()
const openInvite = vi.fn()
const notify = vi.fn()
vi.mock('../../shared/ui/Ask', () => ({ ask }))
const places = { openSearch: vi.fn(), showLibrary: vi.fn() }
const playLastSession = vi.fn()
vi.mock('../../app/places', () => places)
vi.mock('../player/session', () => ({ playLastSession }))
vi.mock('../player/store', () => ({ usePlayer: { getState: () => ({ setFull: vi.fn() }) } }))
vi.mock('./openLink', () => ({ openLink }))
vi.mock('../rooms/room', () => ({ openInvite, ROOM_LINK: 'legato://room?' }))
vi.mock('../../app/store', () => ({ useStore: { getState: () => ({ notify }) } }))
const { questionFor, sharedAddress, startPhoneLinks } = await import('./phoneLinks')

const bridge: Bridge = { onmessage: null, postMessage: vi.fn() }
const hand = async (data: string) => {
  bridge.onmessage?.({ data })
  await new Promise((resolve) => setTimeout(resolve, 0))
}

beforeEach(() => {
  vi.clearAllMocks()
  Object.assign(globalThis, { LegatoLinks: bridge })
  startPhoneLinks()
})

it('finds the address in what another app shares', () => {
  expect(sharedAddress('https://youtu.be/5NV6Rdv1a3I?si=abc')).toBe('https://youtu.be/5NV6Rdv1a3I?si=abc')
  expect(sharedAddress('Écoute « Title »\nhttps://www.deezer.com/track/3135556.')).toBe('https://www.deezer.com/track/3135556')
  expect(sharedAddress('no link')).toBe('')
})

it('says what the link will do, and knows no other link', () => {
  expect(questionFor('https://youtu.be/5NV6Rdv1a3I')?.ok).toBe('Add')
  expect(questionFor('https://open.spotify.com/album/4m2880jivSbbyEGAKfITCa')?.ok).toBe('Import')
  for (const link of ['legato://playlist/ABC', 'legato://remix/abc', 'https://open.spotify.com/track/4uLU6hMCjMI75M1A2tKUQC']) expect(questionFor(link)?.ok, link).toBe('Open')
  for (const link of ['', 'https://evil.example/youtube.com/watch?v=x', 'legato://pair?c=1', 'file:///data/x.lmix', '/data/x.lmix']) expect(questionFor(link), link).toBeNull()
})

it('opens an outside link only after a yes', async () => {
  expect(bridge.postMessage).toHaveBeenCalledWith('ready')
  ask.mockResolvedValueOnce(false)
  await hand('text:A song https://youtu.be/5NV6Rdv1a3I')
  expect(ask).toHaveBeenCalledOnce()
  expect(openLink).not.toHaveBeenCalled()
  ask.mockResolvedValueOnce(true)
  await hand('link:legato://playlist/ABC')
  expect(openLink).toHaveBeenCalledExactlyOnceWith('legato://playlist/ABC')
})

it('shows an invitation in the room’s view, and says when there is nothing to open', async () => {
  await hand('link:legato://room?c=042917&r=0123456789abcdef')
  expect(openInvite).toHaveBeenCalledOnce()
  for (const message of ['text:/data/x.lmix', 'link:legato://pair?c=1', 'other']) await hand(message)
  expect(notify).toHaveBeenCalledTimes(3)
  expect(ask).not.toHaveBeenCalled()
  expect(openLink).not.toHaveBeenCalled()
})

it('goes where the icon’s shortcut says, without a question', async () => {
  for (const place of ['resume', 'search', 'library', 'elsewhere']) await hand(`go:${place}`)
  expect([playLastSession, places.openSearch, places.showLibrary].map((call) => call.mock.calls)).toEqual([[[]], [[]], [[true]]])
  expect(ask).not.toHaveBeenCalled()
})
