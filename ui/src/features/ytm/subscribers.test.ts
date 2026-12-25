import { expect, it } from 'vitest'
import { subscribersText } from './subscribers'

it('says YouTube’s count of subscribers in our words, nothing else', () => {
  expect(['5.2M', '1.23K subscribers', '987', '1 subscriber'].map(subscribersText)).toEqual(['5.2M subscribers', '1.23K subscribers', '987 subscribers', '1 subscriber'])
  expect([null, '', 'Artist', '5,2 M', '1.2M monthly audience', 'subscribers'].map(subscribersText)).toEqual(Array(6).fill(undefined))
})
