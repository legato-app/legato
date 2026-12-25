import { afterEach, expect, it, vi } from 'vitest'
import { api, type YtmHome } from '../../shared/api'
import { youtubeHome } from './youtubeHome'

const settle = () => new Promise((done) => setTimeout(done))
const home = (title: string): YtmHome => ({ shelves: [{ title, items: [], more: null }], moods: [] })

afterEach(() => vi.restoreAllMocks())

it('a mood that failed leaves the others shown, and is asked again on demand only', async () => {
  const asked = vi.spyOn(api, 'ytmHome').mockImplementation(async (mood) => home(mood ?? 'plain'))
  const { getState } = youtubeHome()
  getState().ask(null)
  await settle()
  asked.mockRejectedValueOnce('offline')
  getState().ask('focus')
  await settle()
  getState().ask('party')
  await settle()
  const { answers } = getState()
  expect(answers['']).toEqual({ home: home('plain') })
  expect(answers.focus).toEqual({ error: 'offline' })
  expect(answers.party).toEqual({ home: home('party') })
  expect(asked).toHaveBeenCalledTimes(3)

  getState().ask('focus')
  // Its error goes while the new answer is on its way.
  expect(getState().answers.focus).toEqual({})
  await settle()
  expect(getState().answers.focus).toEqual({ home: home('focus') })
})

it('a mood shown, or on its way, is not asked again', async () => {
  const asked = vi.spyOn(api, 'ytmHome').mockResolvedValue(home('focus'))
  const { getState } = youtubeHome()
  getState().ask('focus')
  getState().ask('focus')
  await settle()
  getState().ask('focus')
  expect(asked).toHaveBeenCalledTimes(1)
})
