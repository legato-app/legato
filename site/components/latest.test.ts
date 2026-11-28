import { readFileSync } from 'node:fs'
import { expect, it } from 'vitest'
import { androidDownload, BETA_APK, installers, linuxDownloads } from './latest'

const asset = (name: string) => ({ name, browser_download_url: `https://example.test/${name}` })

it('takes each edition’s own installer, whatever the order of the files', () => {
  const files = ['latest.json', 'Legato.Lite_1.2.5_x64-setup.exe.sig', 'Legato.Lite_1.2.5_x64-setup.exe', 'Legato_1.2.5_x64-setup.exe', 'Legato_1.2.5_x64_en-US.msi'].map(asset)
  expect(installers(files)).toEqual({ full: 'https://example.test/Legato_1.2.5_x64-setup.exe', lite: 'https://example.test/Legato.Lite_1.2.5_x64-setup.exe' })
})

it('has no Lite on a release without one, and never takes it for the full app', () => {
  expect(installers([asset('Legato_1.2.0_x64-setup.exe')]).lite).toBeUndefined()
  expect(installers([asset('Legato.Lite_1.2.5_x64-setup.exe')]).full).toBeUndefined()
})

const release = (tag: string, ...files: string[]) => ({ tag_name: tag, assets: files.map(asset) })

it('links the Beta’s APK before GitHub answers, when it refuses, and never Stable’s page', () => {
  expect(androidDownload([])).toEqual({ href: BETA_APK, version: null })
  expect(BETA_APK.endsWith('/releases/download/beta/Legato_android-arm64.apk')).toBe(true)
})

it('links the newest listed APK itself: a Beta whose Android job failed is passed over, `beta`’s copy only says nothing', () => {
  const list = [release('beta', 'latest.json', 'Legato_android-arm64.apk'), release('v1.2.456', 'Legato_1.2.456_x64-setup.exe'), release('v1.2.455', 'Legato_1.2.455_android-arm64.apk'), release('v1.2.416', 'Legato_1.2.416_android-arm64.apk')]
  expect(androidDownload(list)).toEqual({ href: 'https://example.test/Legato_1.2.455_android-arm64.apk', version: '1.2.455' })
})

it('falls back on `beta`’s copy when no listed release has an APK', () => {
  expect(androidDownload([release('beta', 'latest.json', 'Legato_android-arm64.apk'), release('v1.2.456', 'Legato_1.2.456_x64-setup.exe')])).toEqual({ href: BETA_APK, version: null })
})

it('is the file the release workflow uploads to `beta`', () => {
  const workflow = readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8')
  expect(workflow).toContain(`gh release upload beta fixed/${BETA_APK.split('/').pop()} --clobber`)
})

it('lists each edition’s Linux files that are there, in a fixed order, never a signature', () => {
  const files = ['Legato_1.2.5_arm64.deb', 'Legato_1.2.5_amd64.AppImage.sig', 'Legato_1.2.5_amd64.AppImage', 'Legato_1.2.5_aarch64.AppImage', 'Legato.Lite_1.2.5_amd64.deb', 'Legato_1.2.5_x64-setup.exe'].map(asset)
  expect(linuxDownloads(files, 'Legato')).toEqual([
    { name: 'AppImage x86_64', href: 'https://example.test/Legato_1.2.5_amd64.AppImage' },
    { name: 'AppImage ARM64', href: 'https://example.test/Legato_1.2.5_aarch64.AppImage' },
    { name: '.deb ARM64', href: 'https://example.test/Legato_1.2.5_arm64.deb' },
  ])
  expect(linuxDownloads(files, 'Legato.Lite')).toEqual([{ name: '.deb x86_64', href: 'https://example.test/Legato.Lite_1.2.5_amd64.deb' }])
  expect(linuxDownloads([asset('Legato_1.2.5_x64-setup.exe')], 'Legato')).toEqual([])
})

it('gives each edition its own .rpm, named with dashes', () => {
  const files = ['Legato.Lite-1.2.5-1.x86_64.rpm', 'Legato-1.2.5-1.aarch64.rpm', 'Legato-1.2.5-1.x86_64.rpm', 'Legato.Lite-1.2.5-1.aarch64.rpm'].map(asset)
  expect(linuxDownloads(files, 'Legato')).toEqual([
    { name: '.rpm x86_64', href: 'https://example.test/Legato-1.2.5-1.x86_64.rpm' },
    { name: '.rpm ARM64', href: 'https://example.test/Legato-1.2.5-1.aarch64.rpm' },
  ])
  expect(linuxDownloads(files, 'Legato.Lite')).toEqual([
    { name: '.rpm x86_64', href: 'https://example.test/Legato.Lite-1.2.5-1.x86_64.rpm' },
    { name: '.rpm ARM64', href: 'https://example.test/Legato.Lite-1.2.5-1.aarch64.rpm' },
  ])
})

it('lists the .flatpak, which the full app alone has, under the name the release workflow gives it', () => {
  const files = ['Legato_1.2.5_aarch64.flatpak', 'Legato_1.2.5_x86_64.flatpak'].map(asset)
  expect(linuxDownloads(files, 'Legato').map((download) => download.name)).toEqual(['.flatpak x86_64', '.flatpak ARM64'])
  expect(linuxDownloads(files, 'Legato.Lite')).toEqual([])
  const workflow = readFileSync(new URL('../../.github/workflows/release.yml', import.meta.url), 'utf8')
  expect(workflow).toContain('bundle: Legato_${{ steps.package.outputs.version }}_${{ matrix.arch }}.flatpak')
})
