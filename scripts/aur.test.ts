import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, it } from 'vitest'
import { filled, PACKAGES, srcinfo } from './aur.mjs'

const read = (path: string) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')
const values = { VERSION: '1.2.3', LICENSE_SHA256: 'a'.repeat(64), AMD64_SHA256: 'b'.repeat(64), ARM64_SHA256: 'c'.repeat(64) }

it.each(Object.entries(PACKAGES))('fills %s and says the same in its .SRCINFO', (name, product) => {
  const pkgbuild = filled(read(`packaging/aur/${name}/PKGBUILD`), values)
  expect(pkgbuild).not.toMatch(/@[A-Z0-9_]+@/)
  const info = srcinfo(pkgbuild)
  expect(info.startsWith(`pkgbase = ${name}\n`)).toBe(true)
  expect(info.endsWith(`\n\npkgname = ${name}\n`)).toBe(true)
  const download = 'https://github.com/legato-app/legato/releases/download/v1.2.3'
  for (const line of [
    'pkgver = 1.2.3',
    'arch = x86_64',
    'arch = aarch64',
    'depends = webkit2gtk-4.1',
    'options = !strip',
    'source = LICENSE-1.2.3::https://raw.githubusercontent.com/legato-app/legato/v1.2.3/LICENSE',
    `sha256sums = ${values.LICENSE_SHA256}`,
    `source_x86_64 = ${download}/${product}_1.2.3_amd64.deb`,
    `sha256sums_x86_64 = ${values.AMD64_SHA256}`,
    `source_aarch64 = ${download}/${product}_1.2.3_arm64.deb`,
    `sha256sums_aarch64 = ${values.ARM64_SHA256}`,
  ])
    expect(info).toContain(`\n\t${line}\n`)
  expect(info).not.toContain('$')
})

it('leaves no placeholder unfilled', () => {
  expect(() => filled('pkgver=@VERSION@ @OTHER@', values)).toThrow('@OTHER@')
})

it('writes the editions whose two .deb files are there, run as the release does', () => {
  const folder = mkdtempSync(join(tmpdir(), 'legato-aur-'))
  try {
    for (const file of ['Legato_1.2.3_amd64.deb', 'Legato_1.2.3_arm64.deb', 'Legato.Lite_1.2.3_amd64.deb']) writeFileSync(join(folder, file), file)
    execFileSync('node', [fileURLToPath(new URL('./aur.mjs', import.meta.url)), folder, join(folder, 'aur')], { env: { ...process.env, VERSION: '1.2.3' } })
    expect(readFileSync(join(folder, 'aur', 'legato-bin', '.SRCINFO'), 'utf8')).toContain('pkgname = legato-bin')
    expect(readFileSync(join(folder, 'aur', 'legato-bin', 'PKGBUILD'), 'utf8')).toContain('pkgver=1.2.3\n')
    expect(existsSync(join(folder, 'aur', 'legato-lite-bin'))).toBe(false)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
})

it('is filled by the release workflow, from the packages it attaches', () => {
  const workflow = read('.github/workflows/release.yml')
  expect(workflow).toContain('node scripts/aur.mjs linux aur')
  expect(workflow).toContain('gh release upload "v$VERSION" "Legato_${VERSION}_aur.tar.gz" --clobber')
})
