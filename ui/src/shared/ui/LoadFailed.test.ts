import type { ReactElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { expect, it, vi } from 'vitest'
import { LoadFailed } from './LoadFailed'

it('says the page failed, aloud too, and tries again once per press, never by itself', () => {
  const retry = vi.fn()
  const drawn = LoadFailed({ onRetry: retry })
  const html = renderToStaticMarkup(drawn)
  expect(html).toContain('role="alert"')
  expect(html).toContain('Couldn’t load this page.')
  expect(retry).not.toHaveBeenCalled()
  const button = (drawn.props as { children: ReactElement<{ children: ReactElement<{ children: string; onClick: () => void }> }> }).children.props.children
  expect(button.props.children).toBe('Try again')
  button.props.onClick()
  expect(retry).toHaveBeenCalledOnce()
})
