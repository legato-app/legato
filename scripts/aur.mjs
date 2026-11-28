// The AUR's two packages, filled at release from packaging/aur's templates: each PKGBUILD with the version and the sums
// of what it downloads, and the .SRCINFO the AUR reads (`makepkg` isn't on the runner). CI: release.yml `linux-attach`,
// which attaches them as one archive; publishing them to the AUR is done by hand.
// Usage: VERSION=1.2.3 node scripts/aur.mjs <folder of the release's .deb files> <output folder>
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

/** Each AUR package → its .deb files' first word. */
export const PACKAGES = { 'legato-bin': 'Legato', 'legato-lite-bin': 'Legato.Lite' }

/** `template` with every `@NAME@` replaced by `values.NAME`; none left without one. */
export function filled(template, values) {
  return template.replace(/@([A-Z0-9_]+)@/g, (placeholder, name) => {
    if (!values[name]) throw new Error(`Nothing to put for ${placeholder}`)
    return values[name]
  })
}

/**
 * The .SRCINFO of a filled PKGBUILD, written as these templates are: one assignment a line, quoted values, no variable
 * but `pkgver`.
 */
export function srcinfo(pkgbuild) {
  const fields = []
  for (const line of pkgbuild.split('\n')) {
    if (line.startsWith('package()')) break
    const [, name, value] = /^([a-z0-9_]+)=(.*)$/.exec(line) ?? []
    if (!name) continue
    const values = value.startsWith('(') ? [...value.matchAll(/'([^']*)'|"([^"]*)"/g)].map((match) => match[1] ?? match[2]) : [value.replace(/^'(.*)'$/, '$1')]
    fields.push(...values.map((each) => [name, each]))
  }
  const first = (wanted) => fields.find(([name]) => name === wanted)?.[1]
  const version = first('pkgver')
  const lines = fields.filter(([name]) => name !== 'pkgname').map(([name, value]) => `\t${name} = ${value.replace(/\$\{pkgver\}|\$pkgver/g, version)}`)
  return [`pkgbase = ${first('pkgname')}`, ...lines, '', `pkgname = ${first('pkgname')}`, ''].join('\n')
}

const sha256 = (path) => createHash('sha256').update(readFileSync(path)).digest('hex')

function main([packagesFolder, outputFolder]) {
  const { VERSION } = process.env
  if (!packagesFolder || !outputFolder || !VERSION) throw new Error('Usage: see the head of scripts/aur.mjs')
  const root = fileURLToPath(new URL('..', import.meta.url))
  for (const [name, product] of Object.entries(PACKAGES)) {
    const [amd64, arm64] = ['amd64', 'arm64'].map((architecture) => join(packagesFolder, `${product}_${VERSION}_${architecture}.deb`))
    // That edition's build failed for an architecture: no package that names a file the release doesn't have.
    if (!existsSync(amd64) || !existsSync(arm64)) {
      console.log(`${name}: a .deb of v${VERSION} is missing, not filled`)
      continue
    }
    const values = { VERSION, LICENSE_SHA256: sha256(join(root, 'LICENSE')), AMD64_SHA256: sha256(amd64), ARM64_SHA256: sha256(arm64) }
    const pkgbuild = filled(readFileSync(join(root, 'packaging', 'aur', name, 'PKGBUILD'), 'utf8'), values)
    const folder = join(outputFolder, name)
    mkdirSync(folder, { recursive: true })
    writeFileSync(join(folder, 'PKGBUILD'), pkgbuild)
    writeFileSync(join(folder, '.SRCINFO'), srcinfo(pkgbuild))
    console.log(`${name}: filled for v${VERSION}`)
  }
}

// Run as a script, not when a test imports the functions.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    main(process.argv.slice(2))
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
