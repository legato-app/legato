import { expect, it } from 'vitest'
import { exportExtension } from './themeExport'

it('saves the small .ltheme file first and the plain .theme file second', () => {
  expect(exportExtension('ok')).toBe('ltheme')
  expect(exportExtension('other')).toBe('theme')
})
