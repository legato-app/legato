import { readFileSync } from 'node:fs'
import { afterEach, expect, it } from 'vitest'

const src = readFileSync(new URL('./refused.js', import.meta.url), 'utf8')
const g = globalThis as Record<string, unknown>
const saved = { location: g.location, parent: g.parent, PerformanceObserver: g.PerformanceObserver, PerformanceResourceTiming: g.PerformanceResourceTiming, fetch: g.fetch, XMLHttpRequest: g.XMLHttpRequest, window: g.window }
afterEach(() => void Object.assign(g, saved))

type Seen = (list: { getEntries: () => { name: string; responseStatus: number }[] }) => void

/** Run the script in a fake frame at `url`: what it posts to its parent, and resource timings fed to it. Chromium's
 *  timings carry the status; WebKit's don't. */
function inject(url: string, { statusInTimings = true } = {}) {
  const { hostname, pathname, search } = new URL(url)
  const posted: [unknown, string][] = []
  let seen: Seen | undefined
  g.location = { hostname, pathname, search }
  g.parent = { postMessage: (m: string, origin: string) => posted.push([JSON.parse(m), origin]) }
  g.PerformanceResourceTiming = class {}
  if (statusInTimings) Object.defineProperty((g.PerformanceResourceTiming as { prototype: object }).prototype, 'responseStatus', { get: () => 0 })
  g.window = g
  g.PerformanceObserver = class {
    constructor(cb: Seen) {
      seen = cb
    }
    observe() {}
  }
  new Function(src)()
  return { posted, answer: (name: string, responseStatus: number) => seen?.({ getEntries: () => [{ name, responseStatus }] }) }
}

const APP = 'http://tauri.localhost'
const EMBED = `https://www.youtube.com/embed/abc?enablejsapi=1&controls=0&origin=${encodeURIComponent(APP)}`

it('tells the app that loaded the embed when Google refuses the player request', () => {
  const { posted, answer } = inject(EMBED)
  answer('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', 403)
  answer('https://www.youtube.com/youtubei/v1/player', 429)
  expect(posted).toEqual([
    [{ legato: 'refused', status: 403 }, APP],
    [{ legato: 'refused', status: 429 }, APP],
  ])
})

it('stays quiet for answers, other requests and other pages', () => {
  const { posted, answer } = inject(EMBED)
  answer('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', 200)
  answer('https://www.youtube.com/youtubei/v1/next?prettyPrint=false', 403)
  answer('https://www.youtube.com/youtubei/v1/player/heartbeat?alt=json', 403)
  answer('https://www.youtube.com/ptracking?html5=1', 403)
  expect(posted).toEqual([])
  // Watch page, an embed with no app named, a page that isn't YouTube's.
  for (const url of ['https://www.youtube.com/watch?v=abc', 'https://www.youtube.com/embed/abc', `https://evil.example/embed/abc?origin=${APP}`]) {
    const other = inject(url)
    other.answer('https://www.youtube.com/youtubei/v1/player', 403)
    expect(other.posted).toEqual([])
  }
})

/** WebKit: what YouTube's code asks for passes through, its answers read on the way. */
function injectWebKit(url: string) {
  const asked: string[] = []
  let answers: Record<string, number> = {}
  const fetchFirst = async (address: string) => {
    asked.push(address)
    return { url: address, status: answers[address] ?? 200 }
  }
  g.fetch = fetchFirst
  class FakeRequest {
    responseURL = ''
    status = 0
    listeners: (() => void)[] = []
    open(_method: string, address: string) {
      this.responseURL = address
    }
    addEventListener(_kind: string, listener: () => void) {
      this.listeners.push(listener)
    }
    send() {
      asked.push(this.responseURL)
      this.status = answers[this.responseURL] ?? 200
      for (const listener of this.listeners) listener()
      return 'sent'
    }
  }
  g.XMLHttpRequest = FakeRequest
  const frame = inject(url, { statusInTimings: false })
  return { ...frame, asked, fetchFirst, setAnswers: (next: Record<string, number>) => void (answers = next) }
}

it('hears a refusal on WebKit, whose timings carry no status, by fetch or by request', async () => {
  const { posted, asked, setAnswers } = injectWebKit(EMBED)
  const player = 'https://www.youtube.com/youtubei/v1/player?prettyPrint=false'
  setAnswers({ [player]: 403, 'https://www.youtube.com/youtubei/v1/player': 429, 'https://www.youtube.com/youtubei/v1/next': 403 })
  const response = await (g.fetch as (address: string) => Promise<{ status: number }>)(player)
  // YouTube's code gets the answer as it came.
  expect(response.status).toBe(403)
  const request = new (g.XMLHttpRequest as new () => { open: (m: string, a: string) => void; send: () => string })()
  request.open('POST', 'https://www.youtube.com/youtubei/v1/player')
  expect(request.send()).toBe('sent')
  await (g.fetch as (address: string) => Promise<unknown>)('https://www.youtube.com/youtubei/v1/next')
  await (g.fetch as (address: string) => Promise<unknown>)('https://www.youtube.com/youtubei/v1/player/heartbeat')
  await Promise.resolve()
  expect(asked).toHaveLength(4)
  expect(posted).toEqual([
    [{ legato: 'refused', status: 403 }, APP],
    [{ legato: 'refused', status: 429 }, APP],
  ])
})

it('leaves fetch and requests as they are where the timings carry the status, and on other pages', () => {
  const fetchFirst = async () => ({})
  g.fetch = fetchFirst
  inject(EMBED)
  expect(g.fetch).toBe(fetchFirst)
  const watchPage = injectWebKit('https://www.youtube.com/watch?v=abc')
  expect(g.fetch).toBe(watchPage.fetchFirst)
  // WebKit's embed: wrapped.
  const embed = injectWebKit(EMBED)
  expect(g.fetch).not.toBe(embed.fetchFirst)
})
