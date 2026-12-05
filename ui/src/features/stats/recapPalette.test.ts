import { describe, expect, it } from 'vitest'
import { contrast, mix } from '../../shared/theme/theme'
import { GRAIN_ALPHA, recapHue, recapLight, recapPalette } from './recapPalette'

describe('recap palette', () => {
  it('keeps both texts at 4.5:1 round the hue wheel, both looks, pools and grain on', () => {
    const faint: string[] = []
    for (let degrees = 0; degrees < 360; degrees++)
      for (const dark of [true, false]) {
        const { field, text, secondText, pools } = recapPalette(degrees, dark)
        const [first, second] = pools
        const lit = mix(mix(field, first.color, first.alpha), second.color, second.alpha)
        const backs = [field, lit].flatMap((under) => [under, mix(under, '#FFFFFF', GRAIN_ALPHA), mix(under, '#000000', GRAIN_ALPHA)])
        const least = Math.min(...backs.flatMap((back) => [contrast(text, back), contrast(secondText, back)]))
        // The pools give way for the texts, never all the way.
        if (least < 4.5 || first.alpha < 0.1) faint.push(`${degrees} ${dark ? 'dark' : 'light'}: ${least.toFixed(2)}, pool ${first.alpha.toFixed(2)}`)
      }
    expect(faint).toEqual([])
  })

  it('gives the drawn fields', () => {
    expect([192, 330].map((degrees) => recapPalette(degrees, true).field)).toEqual(['#0C2A31', '#310C1F'])
    expect([192, 330, 22].map((degrees) => recapPalette(degrees, false).field)).toEqual(['#42CDF0', '#F797C7', '#F39E6D'])
  })

  it('lights the display brightly enough on black, with or without a cover colour', () => {
    for (const rgb of [[200, 30, 30], [30, 30, 90], [120, 125, 130], null] as const) expect(contrast(recapLight(rgb && [...rgb]), '#0F0F0F')).toBeGreaterThanOrEqual(3)
  })

  it('takes the cover’s hue, blue-grey for a grey or missing one', () => {
    expect([recapHue([200, 30, 30]), recapHue([120, 125, 130]), recapHue(null)]).toEqual([0, 210, 210])
  })
})
