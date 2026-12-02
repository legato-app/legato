/** The file a theme is saved as, from the button picked in the export question: the small `.ltheme` is the first (primary) button, the plain `.theme`, the only one an older Legato opens, the second. */
export const exportExtension = (choice: 'ok' | 'other'): 'ltheme' | 'theme' => (choice === 'ok' ? 'ltheme' : 'theme')
