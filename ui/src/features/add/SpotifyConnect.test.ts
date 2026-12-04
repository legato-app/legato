import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { EXPORTIFY } from '../../shared/links'
import { ExportifyGuide } from './ExportifyGuide'
import { PhoneSpotifyWays, SpotifyConnect } from './SpotifyConnect'

const device = vi.hoisted(() => ({ phone: false }))
vi.mock('../../shared/platform', async (original) => ({
  ...(await original<typeof import('../../shared/platform')>()),
  get phoneApp() {
    return device.phone
  },
}))
vi.mock('../../app/store', () => ({ useStore: () => undefined }))

const card = (phone: boolean) => {
  device.phone = phone
  return renderToStaticMarkup(createElement(SpotifyConnect))
}

it('offers a phone Exportify in its browser and the file it saves, never a window of the app', () => {
  const phone = card(true)
  expect(phone).toContain('>Open Exportify</button>')
  expect(phone).toContain('>Choose the Exportify file…</button>')
  expect(phone).toContain('It opens in your browser')
  expect(phone).not.toContain('>Connect</button>')
  expect(EXPORTIFY).toBe('https://exportify.app/')
})

it('keeps Connect and the data export on a PC', () => {
  const desktop = card(false)
  expect(desktop).toContain('>Connect</button>')
  expect(desktop).toContain('>Open Spotify’s data export…</button>')
  expect(desktop).not.toContain('Open Exportify')
})

it('puts Exportify first where a phone lists its Spotify account, your own key after it', () => {
  device.phone = true
  const row = renderToStaticMarkup(createElement(PhoneSpotifyWays, { ownKey: 'Your own key, 2 minutes.', onOwnKey: () => {} }))
  const places = ['>Open Exportify</button>', '>Choose the Exportify file…</button>', 'It opens in your browser', 'Your own key', '>Connect</button>'].map((part) => row.indexOf(part))
  expect(places).not.toContain(-1)
  expect(places).toEqual([...places].sort((a, b) => a - b))
})

it('draws Exportify’s way in four pictures with no word, framed for the device, nothing to click', () => {
  for (const [phone, frame] of [[false, 'desktop'], [true, 'phone']] as const) {
    device.phone = phone
    const guide = renderToStaticMarkup(createElement(ExportifyGuide))
    expect(guide.split(`data-frame="${frame}"`)).toHaveLength(5)
    expect(guide.split('aria-hidden="true"')).toHaveLength(5)
    expect(guide).not.toMatch(/<(button|a|input|text)\b|accent|#[0-9a-f]{3}/i)
    expect(guide.includes('Open Exportify')).toBe(phone)
    expect(guide.includes('by themselves')).toBe(!phone)
  }
})
