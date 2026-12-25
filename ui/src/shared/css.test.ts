import { describe, expect, it } from 'vitest'
import { BRAND_GUARD, cleanCss } from './css'

describe('cleanCss', () => {
  it('holds when a removal joins banned pieces back', () => {
    expect(cleanCss('</st</styleyle>.a{}')).not.toMatch(/<\/?style/i)
    expect(cleanCss('.a{background:urexpression(l(https://evil.example/x)}')).not.toMatch(/url\(/i)
    expect(cleanCss('@im@import;port "https://evil.example/x.css";.a{}')).toBe('.a{}')
    expect(cleanCss('/@import;* hidden */.a{}')).toBe('.a{}')
  })

  it('leaves a normal theme as it is', () => {
    const theme = ':root { --ink: #123 } .a { background: url(data:image/png;base64,AA); color: var(--ink) }'
    expect(cleanCss(theme)).toBe(theme)
  })

  it('leaves no style tag and no comment, however they are nested', () => {
    for (const nested of ['<sty<style>le>', '</sty</style>le>', '<<style>style>', '<STY<StYlE>LE>', '</st</styleyle>', '<sty/**/le>', '<sty@import;le>']) {
      expect(cleanCss(`.a{}${nested}`), nested).not.toMatch(/<\/?style/i)
    }
    for (const nested of ['/*/**/*/', '//**/* hidden */', '/*/*/**/', '/@import;* x */']) expect(cleanCss(`${nested}.a{}`), nested).not.toMatch(/\/\*[\s\S]*\*\//)
  })

  it('keeps a theme written before: queries, strings, pictures', () => {
    const theme = [
      ':root { --ink: #1d1d1f; --accent: #3aa0ff }',
      '@media (400px <= width < 900px) { .kicker { letter-spacing: 0.2em } }',
      '.crumb::after { content: "<" }',
      '.player > .title::before { content: "</>" }',
      '.cover { background: url(data:image/svg+xml;utf8,<svg/>) no-repeat }',
    ].join('\n')
    expect(cleanCss(theme)).toBe(theme)
  })

  it('reads an address however it is written, keeping data: pictures', () => {
    const outside = ['a{background:url(https://x.example/a)}', 'a{background:\\75 rl(http://art.localhost/x)}', 'a{background:u\\r\\l(https://x.example/a)}', 'a{background:image-set("http://art.localhost/x" 1x)}', 'a{background:-webkit-image-set("https://x.example/a" 1x)}', '@font-face{font-family:f;src:\\75rl("http://art.localhost/y")}']
    for (const css of outside) expect(cleanCss(css), css).not.toMatch(/https?:/)
    for (const kept of ['a{background:image-set(url(data:image/png;base64,AA) 1x)}', 'a{background:image-set("data:image/png;base64,AA" type("image/png") 1x)}', '.a::after{content:"\\201C \\2014"}']) expect(cleanCss(kept), kept).toBe(kept)
  })

  it('reads what nothing closes, and an address in escapes, as the browser does', () => {
    const outside = [
      'a{background:url(https://x.example/a',
      'a{background:url("https://x.example/a',
      'a{background:image-set("https://x.example/a" 1x',
      'a{background:image-set("https\\3a //x.example/a" 1x)}',
      'a{background:image-set("https:\\2f\\2fx.example/a" 1x)}',
      'a{background:image-set("\\/\\/x.example/a" 1x)}',
      'a{background:image-set("\\5c\\5cx.example/a" 1x)}',
      'a{background:image-set("ht\\9tps://x.example/a" 1x)}',
      'a{background:image\\2dset("https://x.example/a" 1x)}',
      'a{background:image-set("https://x.example/a(" 1x)}',
      'a{background:image-set("https://x.example/a" calc(1x * (1 + (1 * (1)))))}',
    ]
    for (const css of outside) for (const localArt of [false, true]) expect(cleanCss(css, 100_000, { localArt }), css).not.toContain('x.example')
    const kept = '.md\\:row::after{content:"\\3a \\2f";background:image-set("data:image/svg+xml,%3Csvg/%3E" 1x)}.b{color:red}'
    expect(cleanCss(kept)).toBe(kept)
  })

  it('drops an image-set() that takes its address from elsewhere', () => {
    for (const from of ['var(--a)', 'VAR(--a)', 'v\\61r(--a)', 'attr(title)', '--mine()']) {
      expect(cleanCss(`.b{background:image-set(${from} 1x)}`), from).toBe('.b{background:none}')
    }
    const kept = '.b{color:var(--a);background:image-set(url(data:image/png;base64,AA) calc(1x * 2))}'
    expect(cleanCss(kept)).toBe(kept)
  })

  it('gives nothing for text that never settles', () => {
    const nested = '@im'.repeat(50) + '@import;' + 'port;'.repeat(50)
    expect(cleanCss(nested)).toBe('')
  })
})


describe('BRAND_GUARD', () => {
  // The mark alone: other icons inside a guarded box (a toast, the arrange bar, the recap story) keep their colour.
  it('holds the colour of Legato’s name and mark, and of nothing else', () => {
    const coloured = BRAND_GUARD.split('\n').filter((rule) => /[{;] color:/.test(rule))
    expect(coloured.map((rule) => rule.match(/data-brand-\w+/)?.[0])).toEqual(['data-brand-name', 'data-brand-mark'])
  })

  // Same specificity as the top bar's rule: the recap story's wins by coming after it.
  it('holds the name’s size, the recap story’s own after the top bar’s', () => {
    const sizes = BRAND_GUARD.split('\n').flatMap((rule) => rule.match(/^:root (\[data-brand-name[^ ]*) .*font-size: (\d+px) !important/)?.slice(1, 3).join(' ') ?? [])
    expect(sizes).toEqual(['[data-brand-name][data-brand-name][data-brand-name] 15px', '[data-brand-name=story][data-brand-name][data-brand-name] 17px'])
  })

  // The loading mark moves its pieces by opacity, transform and clip-path: nothing else of them is a theme's.
  it('holds a drawing’s pieces to visibility, filter and mask', () => {
    const drawing = BRAND_GUARD.split('\n').find((rule) => rule.startsWith(':root [data-brand-drawing]'))
    expect(drawing?.match(/[a-z-]+(?=: [a-z]+ !important)/g)).toEqual(['visibility', 'filter', 'mask'])
  })
})
