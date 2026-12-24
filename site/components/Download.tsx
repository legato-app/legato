'use client'

import { AndroidLogo, DownloadSimple, LinuxLogo, WindowsLogo } from '@phosphor-icons/react'
import { useEffect, useState, type ReactNode } from 'react'
import { linked } from './content'
import { useCopy } from './copy'
import { useAndroid, useLatest } from './latest'
import { systemOf, type System } from './system'

/** The visitor's system. Windows until the browser has told: the page as built, and most visitors. */
export function useSystem(): System {
  const [system, setSystem] = useState<System>('windows')
  useEffect(() => setSystem(systemOf(navigator)), [])
  return system
}

/**
 * What the visitor can get, for every download button of the page: their own file, or where to choose one (Linux has
 * several, a Mac and an iPhone none yet: `note` says so). `base`: the home page's address, from another page.
 */
export function useDownload(base = ''): { system: System; href: string; label: string; Icon: typeof WindowsLogo; note: ReactNode } {
  const c = useCopy()
  const system = useSystem()
  const { href } = useLatest()
  const android = useAndroid()
  const all = `${base}#start`
  const inText = 'underline decoration-line underline-offset-4 hover:decoration-ink'
  if (system === 'windows')
    return {
      system,
      href,
      label: c.hero.download,
      Icon: WindowsLogo,
      note: (
        <>
          {c.hero.free} ·{' '}
          <a href={all} className={inText}>
            Linux, Android
          </a>
        </>
      ),
    }
  if (system === 'android') return { system, href: android.href, label: c.story.android, Icon: AndroidLogo, note: `${c.hero.android} · APK` }
  if (system === 'linux') return { system, href: all, label: c.hero.linux, Icon: LinuxLogo, note: 'AppImage · .deb · .rpm · .flatpak' }
  return { system, href: all, label: c.hero.all, Icon: DownloadSimple, note: system === 'mac' ? c.hero.mac : system === 'iphone' ? linked(c.story.iphone, `${base}#faq`, inText) : null }
}
