import { create } from 'zustand'
import { api, type YtmHome } from '../../shared/api'
import { inPlainWords } from '../../shared/diag'

/** One mood's answer: its shelves, or why it failed; neither yet = on its way. */
interface MoodAnswer {
  home?: YtmHome
  error?: string
}

/** YouTube Music's home by mood ('' = the plain one), each asked once while Home is open. A failed one is asked again
 *  only by another `ask`: a chip picked, Try again. */
export const youtubeHome = () =>
  create<{ answers: Record<string, MoodAnswer>; ask: (mood: string | null) => void }>((set, get) => ({
    answers: {},
    ask(mood) {
      const key = mood ?? ''
      const before = get().answers[key]
      if (before && !before.error) return
      const land = (answer: MoodAnswer) => set(({ answers }) => ({ answers: { ...answers, [key]: answer } }))
      land({})
      api.ytmHome(mood ?? undefined).then(
        (home) => land({ home }),
        (error) => land({ error: inPlainWords(error) }),
      )
    },
  }))
