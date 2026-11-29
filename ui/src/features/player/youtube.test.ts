import { afterEach, describe, expect, it, vi } from 'vitest'
import { embedUrl, loadVideo, parseYt, relayUrl, setRelay, YT_ORIGIN, ytPost } from './youtube'

const msg = (o: object) => JSON.stringify(o)

describe('parseYt', () => {
  it('ignores other origins and junk', () => {
    expect(parseYt('https://evil.example', msg({ event: 'onError', info: 2 }))).toBeUndefined()
    expect(parseYt(YT_ORIGIN, 'not json')).toBeUndefined()
    expect(parseYt(YT_ORIGIN, { event: 'onError' })).toBeUndefined()
  })

  it('reads progress and state', () => {
    expect(parseYt(YT_ORIGIN, msg({ event: 'infoDelivery', info: { currentTime: 12.5, duration: 200, playerState: 1 } }))).toEqual({
      state: 1,
      time: 12.5,
      duration: 200,
    })
    expect(parseYt(YT_ORIGIN, msg({ event: 'infoDelivery', info: { currentTime: 3 } }))).toEqual({ time: 3 })
    expect(parseYt(YT_ORIGIN, msg({ event: 'onStateChange', info: 0 }))).toEqual({ state: 0 })
  })

  it('reports referrer error 153', () => {
    expect(parseYt(YT_ORIGIN, msg({ event: 'onError', info: 153 }))).toEqual({ error: 153 })
  })

  it('reads a refusal said by refused.js, from YouTube only', () => {
    expect(parseYt(YT_ORIGIN, msg({ legato: 'refused', status: 403 }))).toEqual({ refused: 403 })
    expect(parseYt(YT_ORIGIN, msg({ legato: 'refused' }))).toBeUndefined()
    expect(parseYt('https://evil.example', msg({ legato: 'refused', status: 403 }))).toBeUndefined()
  })
})

describe('embedUrl', () => {
  const origin = 'http://tauri.localhost'
  it('bare video by default, YouTube controls on request', () => {
    const bare = embedUrl('dQw4w9WgXcQ', origin)
    expect(bare).toContain('controls=0')
    expect(bare).toContain('rel=0')
    expect(bare).toContain(`origin=${encodeURIComponent(origin)}`)
    expect(embedUrl('dQw4w9WgXcQ', origin, { controls: true })).not.toContain('controls=0')
  })

  it('starts at a whole second, never for less than one', () => {
    expect(embedUrl('x', origin, { start: 61.8 })).toContain('&start=61&')
    expect(embedUrl('x', origin, { autoplay: false })).toContain('autoplay=0')
    expect(embedUrl('x', origin, { start: 0.4 })).not.toContain('start=')
  })
})

describe('the local page around the embed (Linux)', () => {
  const relay = 'http://127.0.0.1:4321'
  afterEach(() => setRelay(null))
  const sentTo = () => {
    const postMessage = vi.fn()
    ytPost({ contentWindow: { postMessage } } as unknown as HTMLIFrameElement, 'listening')
    return postMessage.mock.calls[0][1]
  }

  it('carries the embed’s address, with itself as the embed’s origin', () => {
    const address = relayUrl(relay, 'dQw4w9WgXcQ', { start: 61 })
    expect(address.startsWith(`${relay}/embed?dQw4w9WgXcQ?enablejsapi=1&`)).toBe(true)
    expect(address).toContain('&start=61&')
    expect(address).toContain(`origin=${encodeURIComponent(relay)}`)
  })

  it('is heard and written to once known, and no third origin is', () => {
    const progress = msg({ event: 'onStateChange', info: 1 })
    expect(parseYt(relay, progress)).toBeUndefined()
    expect(sentTo()).toBe(YT_ORIGIN)
    setRelay(relay)
    expect(parseYt(relay, progress)).toEqual({ state: 1 })
    expect(sentTo()).toBe(relay)
    for (const other of ['http://127.0.0.1:4322', 'https://evil.example']) expect(parseYt(other, progress)).toBeUndefined()
  })
})

describe('another video for the player already there', () => {
  const postMessage = vi.fn()
  const frame = { contentWindow: { postMessage } } as unknown as HTMLIFrameElement
  const sent = () => postMessage.mock.calls.map(([message]) => JSON.parse(message))

  it('is loaded, or cued when it must not start', () => {
    expect(loadVideo(frame, 'dQw4w9WgXcQ', { start: 12, autoplay: true })).toBe(true)
    expect(loadVideo(frame, 'dQw4w9WgXcQ', { start: 0, autoplay: false })).toBe(true)
    expect(sent()).toMatchObject([{ func: 'loadVideoById', args: ['dQw4w9WgXcQ', 12] }, { func: 'cueVideoById', args: ['dQw4w9WgXcQ', 0] }])
  })

  it('is not sent to a player that answered with an error', () => {
    postMessage.mockClear()
    expect(loadVideo(frame, 'dQw4w9WgXcQ', { start: 0, autoplay: true, failed: true })).toBe(false)
    expect(postMessage).not.toHaveBeenCalled()
  })
})
