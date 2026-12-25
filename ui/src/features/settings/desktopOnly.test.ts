import { describe, expect, it } from 'vitest'
import { groupDef } from './catalog'
import { DESKTOP_ONLY } from './desktopOnly'
import { SETTINGS_INDEX } from './search'

describe('desktop-only settings', () => {
  it('names rows the settings search knows, or groups of the page', () => {
    const labels = new Set(SETTINGS_INDEX.map((e) => e.label))
    for (const id of DESKTOP_ONLY) expect(labels.has(id) || !!groupDef(id), id).toBe(true)
  })

  // Dec 2026: the phone reopens the last screen too; with the switch hidden, "Open on" could never be used there.
  it('keeps the switch "Open on" depends on', () => {
    expect(DESKTOP_ONLY.has('Reopen where you left off')).toBe(false)
  })
})
