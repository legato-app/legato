import { expect, it } from 'vitest'
import { systemOf } from './system'

const of = (userAgent: string, maxTouchPoints = 0) => systemOf({ userAgent, maxTouchPoints })

it('tells the systems apart by what their browsers say', () => {
  expect(of('Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36')).toBe('windows')
  expect(of('Mozilla/5.0 (X11; Linux x86_64; rv:140.0) Gecko/20100101 Firefox/140.0')).toBe('linux')
  // Android says Linux too.
  expect(of('Mozilla/5.0 (Linux; Android 16; K) AppleWebKit/537.36 Mobile', 5)).toBe('android')
  expect(of('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Mobile', 5)).toBe('iphone')
  expect(of('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15')).toBe('mac')
})

it('takes an iPad for one though it says Mac, and a desktop-mode tablet, a Chromebook or a TV for none of ours', () => {
  expect(of('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Safari/605.1.15', 5)).toBe('iphone')
  // An Android tablet in desktop mode.
  expect(of('Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/143 Safari/537.36', 5)).toBe('other')
  expect(of('Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36')).toBe('other')
  expect(of('Mozilla/5.0 (SMART-TV; Linux; Tizen 9.0) AppleWebKit/537.36')).toBe('other')
})
