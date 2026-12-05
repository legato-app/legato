import { describe, expect, it } from 'vitest'
import { useLang } from '../i18n/i18n'
import { radioTarget } from './radio'

describe('radio arrows', () => {
  it('picks the one before or after, round the ends', () => {
    expect(['ArrowRight', 'ArrowDown', 'ArrowLeft', 'ArrowUp'].map((key) => radioTarget(key, 1, 3))).toEqual([2, 2, 0, 0])
    expect([radioTarget('ArrowRight', 2, 3), radioTarget('ArrowLeft', 0, 3)]).toEqual([0, 2])
    expect([radioTarget('a', 1, 3), radioTarget('ArrowRight', -1, 3)]).toEqual([null, null])
  })

  it('turns left and right round right to left', () => {
    useLang.setState({ lang: 'ar' })
    expect(['ArrowRight', 'ArrowLeft', 'ArrowDown'].map((key) => radioTarget(key, 1, 3))).toEqual([0, 2, 2])
    useLang.setState({ lang: 'en' })
  })
})
