import { describe, expect, it } from 'vitest'
import { latestOnly } from './latestOnly'

/** A job the test finishes by hand, one per input, in the order they were started. */
function jobs() {
  const started: { input: string; finish: () => void; fail: () => void }[] = []
  const work = (input: string) =>
    new Promise<string>((resolve, reject) => {
      started.push({ input, finish: () => resolve(input.toUpperCase()), fail: () => reject(new Error(input)) })
    })
  return { started, work }
}

const settle = () => new Promise((resolve) => setTimeout(resolve, 0))

describe('one job at a time, the latest asked', () => {
  it('runs a job at once when nothing runs', async () => {
    const { started, work } = jobs()
    const answers: string[] = []
    const run = latestOnly(work, (_input, output) => answers.push(output), () => {})
    run('a')
    expect(started.map((job) => job.input)).toEqual(['a'])
    started[0].finish()
    await settle()
    expect(answers).toEqual(['A'])
  })

  it('keeps only the last of the inputs asked while a job runs, and starts it once that job ends', async () => {
    const { started, work } = jobs()
    const answers: string[] = []
    const run = latestOnly(work, (input, output) => answers.push(`${input}:${output}`), () => {})
    run('r')
    run('ri')
    run('riv')
    run('rive')
    expect(started.map((job) => job.input)).toEqual(['r'])
    started[0].finish()
    await settle()
    expect(started.map((job) => job.input)).toEqual(['r', 'rive'])
    started[1].finish()
    await settle()
    expect(answers).toEqual(['r:R', 'rive:RIVE'])
  })

  it('goes on after a failed job, and tells the error', async () => {
    const { started, work } = jobs()
    const errors: unknown[] = []
    const run = latestOnly(work, () => {}, (error) => errors.push(error))
    run('a')
    run('b')
    started[0].fail()
    await settle()
    expect(errors).toHaveLength(1)
    expect(started.map((job) => job.input)).toEqual(['a', 'b'])
  })
})
