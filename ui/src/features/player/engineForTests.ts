import { vi } from 'vitest'
import { api } from '../../shared/api'

/** The number of the last run the engine was given (`api.player` spied on): its reports name it. */
export const lastRun = () => vi.mocked(api.player).mock.calls.reduce((run, [command]) => (command.type === 'play' ? command.run : run), 0)
