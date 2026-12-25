import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it } from 'vitest'
import { Toggle } from './controls'

// Dec 2026: `raised` is a share of the ink in Now Playing (immersive.ts): the Live Editor's knobs were ink on ink.
it('draws a toggle\'s knob, once on, in a solid colour whatever `raised` is', () => {
  const html = renderToStaticMarkup(createElement(Toggle, { checked: true, onChange: () => {}, label: 'x' }))
  expect(html).toContain('bg-[var(--bg-solid,var(--bg))]')
  expect(html).not.toContain('bg-raised')
})
