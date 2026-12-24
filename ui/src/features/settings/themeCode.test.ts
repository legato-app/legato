import { expect, it, vi } from 'vitest'
import type { Theme } from '../../shared/theme/theme'

const { api, ask } = vi.hoisted(() => ({ api: { themeCodeReview: vi.fn(), themeCodeAllow: vi.fn() }, ask: vi.fn() }))
vi.mock('../../shared/api', () => ({ api }))
vi.mock('../../shared/ui/Ask', () => ({ ask }))
vi.mock('../../app/settings', () => ({ useSettings: { getState: () => ({ settings: { themeCode: true } }) } }))
vi.mock('../../app/store', () => ({ useStore: { getState: () => ({ notify: vi.fn() }) } }))
vi.mock('./themeCodeHost', () => ({ followThemeCode: vi.fn() }))

const { reviewThemeCode, useCodeAllowed } = await import('./themeCode')

it('tells Appearance to read again where a theme’s code stands, once Rust has kept the yes', async () => {
  const theme = { id: 'custom-night', name: 'Night', script: { api: 1, code: '' } } as Theme
  api.themeCodeReview.mockResolvedValue({ status: 'pending', permissions: [] })
  const told = vi.fn()
  useCodeAllowed.subscribe(told)
  ask.mockResolvedValue(false)
  await reviewThemeCode(theme)
  expect(told).not.toHaveBeenCalled()
  ask.mockResolvedValue(true)
  api.themeCodeAllow.mockImplementation(async () => expect(told).not.toHaveBeenCalled())
  expect(await reviewThemeCode(theme)).toMatchObject({ status: 'allowed' })
  expect(told).toHaveBeenCalledTimes(1)
})
