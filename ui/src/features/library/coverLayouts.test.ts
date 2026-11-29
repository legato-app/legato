import { expect, it, vi } from 'vitest'
import { layoutOf } from './coverLayouts'

vi.mock('@tauri-apps/api/core', () => ({ convertFileSrc: (p: string) => p, invoke: vi.fn() }))
vi.mock('../../app/notifyError', () => ({ notifyError: () => {} }))

it('draws a layout only over a grid cover, and a newer one as the grid', () => {
  const layouts = { a: 'split', b: 'vinyl' }
  expect(layoutOf({ mode: 'grid', order: 'playlist' }, layouts, 'a')).toBe('split')
  expect(layoutOf({ mode: 'grid', order: 'playlist' }, layouts, 'b')).toBeUndefined()
  expect(layoutOf({ mode: 'grid', order: 'playlist' }, layouts, 'c')).toBeUndefined()
  expect(layoutOf({ mode: 'first', order: 'playlist' }, layouts, 'a')).toBeUndefined()
  expect(layoutOf(undefined, layouts, 'a')).toBeUndefined()
})
