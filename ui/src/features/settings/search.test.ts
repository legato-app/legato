import { afterEach, describe, expect, it } from 'vitest'
import { loadLang, useLang } from '../../shared/i18n/i18n'
import { searchSettings, SETTINGS_INDEX, shownHere } from './search'

const labels = (q: string) => searchSettings(q).map((e) => e.label)

describe('settings search', () => {
  it('leaves out the rows this copy doesn’t have', () => {
    const shown = (phone: boolean, selfUpdate: boolean) => searchSettings('automatic updates').filter((entry) => shownHere(entry, { phone, selfUpdate, flatpak: false })).map((entry) => entry.label)
    expect(shown(false, true)).toContain('Automatic updates')
    expect(shown(false, false)).not.toContain('Automatic updates')
    expect(shown(true, true)).not.toContain('Automatic updates')
    const startup = (flatpak: boolean) => searchSettings('open at startup').filter((entry) => shownHere(entry, { phone: false, selfUpdate: false, flatpak })).map((entry) => entry.label)
    expect(startup(false)).toContain('Open at startup')
    expect(startup(true)).not.toContain('Open at startup')
  })

  it('finds the sidebar’s entries by each page’s name', () => {
    for (const page of ['home', 'explore', 'mixes', 'radio', 'stats', 'history', 'add music']) expect(labels(page), page).toContain('Sidebar entries')
  })

  it('finds by label or keyword, every word must match', () => {
    expect(labels('fade')[0]).toBe('Fade between songs')
    expect(labels('crossfade')).toContain('Fade between songs')
    expect(labels('resume')).toEqual(['Resume playback on launch'])
    expect(labels('google playlists')).toEqual(['YouTube Music'])
    expect(labels('credits')).toEqual(['Third-party licenses'])
    expect(labels('beta')).toEqual(['Update channel'])
    expect(labels('variety')[0]).toBe('Variety')
    expect(labels('adventurous')).toContain('Variety')
    expect(labels('zzz')).toEqual([])
    expect(labels('  ')).toEqual([])
  })

  it('finds Volume normalisation by the names of the two settings it replaced', () => {
    for (const old of ['adaptive sound', 'volume levelling', 'replaygain', 'normalize', 'agc', 'lufs']) expect(labels(old), old).toContain('Volume normalisation')
  })

  it('ignores case and accents', () => {
    expect(labels('THÈME')).toContain('Theme')
  })

  it('label matches come before keyword matches', () => {
    const r = labels('cover')
    expect(r.indexOf('Covers')).toBeLessThan(r.indexOf('Fade between songs') === -1 ? Infinity : r.indexOf('Fade between songs'))
    expect(r.slice(0, 3)).toEqual(['Covers', 'Cover tint', 'Covers in lists'])
  })

  it('labels are unique per section (highlight target)', () => {
    const keys = SETTINGS_INDEX.map((e) => `${e.section}/${e.label}`)
    expect(new Set(keys).size).toBe(keys.length)
  })

  describe('in French', () => {
    afterEach(() => useLang.setState({ lang: 'en' }))

    it('finds French labels and keywords, English still works', async () => {
      await loadLang('fr')
      useLang.setState({ lang: 'fr' })
      expect(labels('fondu')[0]).toBe('Fade between songs')
      expect(labels('langue')).toContain('Language')
      expect(labels('micro')).toContain('Voice search')
      expect(labels('fade')[0]).toBe('Fade between songs')
      // The names Volume normalisation's two older settings had.
      for (const old of ['son adaptatif', 'nivellement du volume', 'normalisation', 'adaptive sound']) expect(labels(old), old).toContain('Volume normalisation')
    })
  })
})
