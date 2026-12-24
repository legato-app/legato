import { afterEach, expect, it, vi } from 'vitest'
import { canShareOut, shareOut, sharePictureOut } from './phoneShare'

afterEach(() => vi.unstubAllGlobals())

it('hands a link and a picture to Android’s share sheet, and nothing on a PC', async () => {
  expect(canShareOut()).toBe(false)
  shareOut('https://youtu.be/5NV6Rdv1a3I')
  const postMessage = vi.fn()
  vi.stubGlobal('LegatoLinks', { postMessage })
  expect(canShareOut()).toBe(true)
  shareOut('https://youtu.be/5NV6Rdv1a3I')
  await sharePictureOut(new Blob([new Uint8Array([0, 128, 255])]))
  expect(postMessage.mock.calls).toEqual([['share:https://youtu.be/5NV6Rdv1a3I'], ['picture:AID/']])
})
