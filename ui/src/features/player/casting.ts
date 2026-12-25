import { create } from 'zustand'
import type { CastDevice, CastStatus } from '../../shared/api'

/** The cast under way, kept past its box: where it plays and what the device last said (`castStore.ts` runs it). */
export const useCasting = create<{ device: CastDevice | null; status: CastStatus | null }>(() => ({ device: null, status: null }))
