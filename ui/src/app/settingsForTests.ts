import { create } from 'zustand'
import { DEFAULTS } from '../shared/theme/theme'

/** `app/settings` for a test, as on a first start (the real one needs a window): `vi.mock('…/app/settings', () => import('…/app/settingsForTests'))`. */
export const useSettings = create(() => ({ settings: DEFAULTS, update: () => {}, current: () => DEFAULTS }))
