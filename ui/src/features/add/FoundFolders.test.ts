import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { FoundRows } from './FoundFolders'

const rows = (ticked: string[]) =>
  renderToStaticMarkup(
    createElement(FoundRows, {
      found: [
        { path: 'C:\\Users\\someone\\Music', songs: 1234, more: false },
        { path: '/home/someone/Downloads', songs: 0, more: false },
        { path: '/mnt/huge', songs: 20000, more: true },
      ],
      ticked,
      onTick: () => {},
    }),
  ).split('<li>').slice(1)

describe('the folders offered with their song counts', () => {
  it('names each folder and counts its songs, with a plus when the count stopped early', () => {
    const [music, downloads, huge] = rows([])
    expect(music).toContain('Music — 1,234 songs')
    expect(downloads).toContain('Downloads — 0 songs')
    expect(huge).toContain('huge — 20,000+ songs')
  })
  it('ticks the chosen ones and greys an empty folder', () => {
    const [music, downloads, huge] = rows(['/mnt/huge'])
    expect(huge).toContain('checked=""')
    expect(music).not.toContain('checked=""')
    expect(music).not.toContain('disabled=""')
    expect(downloads).toContain('disabled=""')
  })
})
