import { expect, it } from 'vitest'
import { linkedPieces, parseNotes } from './notes'

it('reads grouped notes, older flat ones and a plain sentence', () => {
  expect(parseNotes('### New\n- Library health page\n\n### Fixed\n- No loop\n- Kept\n\nAnd 5 more.')).toEqual({
    parts: [
      { title: 'New', lines: ['Library health page'] },
      { title: 'Fixed', lines: ['No loop', 'Kept'] },
    ],
    more: 5,
    other: '',
  })
  expect(parseNotes('- Smoother fades\n- No loop\n- And 2 more')).toEqual({ parts: [{ title: null, lines: ['Smoother fades', 'No loop'] }], more: 2, other: '' })
  expect(parseNotes('Small fixes and improvements.')).toEqual({ parts: [], more: 0, other: 'Small fixes and improvements.' })
})

it('links the authors, the contributors and the changelog, nothing else', () => {
  const link = 'https://github.com/legato-app/legato/compare/v1.0.9...v1.0.11'
  const notes = parseNotes(`### Fixed\n- No loop by @some-author\n\n### Full Changelog\n- ${link}\n\n### Contributors\n- @some-author`)
  expect(notes.parts.map((part) => part.title)).toEqual(['Fixed', 'Full Changelog', 'Contributors'])
  const author = { text: '@some-author', href: 'https://github.com/some-author' }
  expect(notes.parts.map((part) => linkedPieces(part.lines[0]))).toEqual([[{ text: 'No loop by ' }, author], [{ text: 'v1.0.9...v1.0.11', href: link }], [author]])
  for (const line of ['Types from @types/node', 'Ask @someone first', 'https://example.com/a/b/compare/x', 'See https://github.com/a/b']) {
    expect(linkedPieces(line)).toEqual([{ text: line }])
  }
})

