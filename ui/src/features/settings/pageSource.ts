// For tests only: the settings page's source, its groups being spread over this folder's files.
import { readdirSync, readFileSync } from 'node:fs'

export function pageSource(): string {
  const files = readdirSync(new URL('./', import.meta.url)).filter((file) => file.endsWith('.tsx'))
  return files.map((file) => readFileSync(new URL(`./${file}`, import.meta.url), 'utf8')).join('\n')
}
