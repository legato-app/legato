import { DEFAULTS, type HomeSection } from '../../shared/theme/theme'

const asDefault = (sections: HomeSection[]) => sections.every((section, i) => section.id === DEFAULTS.homeSections[i]?.id && section.on === DEFAULTS.homeSections[i].on)

/**
 * Home's sections as shown. For someone who never played anything, there is no week to sum up and nothing to jump back in:
 * YouTube Music's shelves come first when signed in. The saved layout isn't rewritten, and one the user arranged is left
 * alone.
 */
export function homeOrder(sections: HomeSection[], { plays, signedIn }: { plays: boolean; signedIn: boolean }): HomeSection[] {
  if (plays || !asDefault(sections)) return sections
  const rest = sections.filter((section) => section.id !== 'week')
  // Signed out: YouTube Music's public new releases take this place once Explore reads them.
  if (!signedIn) return rest
  return [...rest.filter((section) => section.id === 'youtube'), ...rest.filter((section) => section.id !== 'youtube')]
}
