/**
 * Runs one job at a time, and of those asked while it runs only the last: each sealing of a share link costs an
 * Argon2 derivation (64 MiB, 3 passes), and a phone typing with pauses stacked one per pause, all running at once.
 * `run` gives each job's answer to `done`, or its error to `failed`; a job overtaken before it starts never runs.
 */
export function latestOnly<Input, Output>(work: (input: Input) => Promise<Output>, done: (input: Input, output: Output) => void, failed: (error: unknown) => void) {
  let running = false
  let next: { input: Input } | undefined
  const start = (input: Input) => {
    running = true
    work(input)
      .then((output) => done(input, output), failed)
      .finally(() => {
        running = false
        const waiting = next
        next = undefined
        if (waiting) start(waiting.input)
      })
  }
  return (input: Input) => {
    if (running) next = { input }
    else start(input)
  }
}
