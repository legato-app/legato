import { defineConfig } from 'vitest/config'

export default defineConfig({ test: { include: ['ui', 'crates', 'scripts', 'e2e', 'site/components'].map((folder) => `${folder}/**/*.test.{ts,tsx}`) } })
