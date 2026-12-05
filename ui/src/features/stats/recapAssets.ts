// The recap story's pictures, bundled: nothing is fetched. The grain is made by scripts/recap-grain.mjs.
// shortcut: the note and headphones are the landing's small renders (about 140 px, layers 5 and 6 of
// site/public/landing/float-*.svg), until scripts/landing/scene.py renders them at 512 px (needs Blender).
import grain from './assets/grain.png'
import headphonesDark from './assets/headphones-dark.webp'
import headphonesLight from './assets/headphones-light.webp'
import note from './assets/note.webp'

export const RECAP_ASSETS = { grain, note, headphones: { dark: headphonesDark, light: headphonesLight } }
