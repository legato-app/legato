import { existsSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'

const app = dirname(fileURLToPath(import.meta.url))
const fileOf = (from: string, path: string) => ['.ts', '.tsx', ''].map((end) => join(dirname(from), path + end)).find((file) => /\.tsx?$/.test(file) && existsSync(file))

/** `{ type A, type B }`: nothing of the file is loaded. */
const onlyTypes = (names: string) =>
  /^\{[^}]+\}$/.test(names) &&
  names
    .slice(1, -1)
    .split(',')
    .every((name) => !name.trim() || name.trim().startsWith('type '))

/** Our own files a file loads with it: its imports, those of types alone left out. */
const loadedWith = (file: string) =>
  [...readFileSync(file, 'utf8').matchAll(/^(?:import|export)\s+(?!type\b)(?:([^'"]*?)\s+from\s+)?['"](\.[^'"]+)['"]/gm)]
    .filter(([, names]) => !onlyTypes(names ?? ''))
    .flatMap(([, , path]) => fileOf(file, path) ?? [])

// Dec 2026: the A–B loop was imported by the shortcuts too, so waiting for the first screen saved nothing.
it('starts nothing the launch already loaded', () => {
  const launch = new Set([join(app, '../main.tsx')])
  for (const file of launch) for (const next of loadedWith(file)) launch.add(next)
  expect(launch).toContain(join(app, 'deferred.ts'))
  const deferred = join(app, 'deferred.ts')
  const started = [...readFileSync(deferred, 'utf8').matchAll(/\bimport\('([^']+)'\)/g)].map(([, path]) => fileOf(deferred, path)!)
  expect(started.length).toBeGreaterThan(30)
  expect(started.filter((file) => launch.has(file))).toEqual([])
})
