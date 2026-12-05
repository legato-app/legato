// Legato's mark, Tilted (Figma "Legato" › Brand v6): two record sleeves making an L, one standing, one lying in the
// sky blue. As numbers: the header draws it as SVG, a canvas as paths. Rules: docs/design.md › Logo.
export const LOGO_MARK = {
  /** The lying sleeve's blue. The standing one takes the text's colour. */
  sky: '#7CB8FF',
  /** The small drawing on its 24 px grid, 1 px between the sleeves: from 16 to 32 px. */
  small: {
    side: 24,
    standing: 'M5 3C5 2.334 5.33 2.047 5.99 2.141L10.01 2.716C10.67 2.81 11 3.191 11 3.857V12.857L5 12Z',
    lying: 'M5 14C5 13.334 5.33 13.047 5.99 13.141L18.01 14.859C18.67 14.953 19 15.334 19 16V20C19 20.667 18.67 20.953 18.01 20.859L5.99 19.141C5.33 19.047 5 18.667 5 18Z',
  },
  /** The app icon: the master on its night square (`icon.svg` in `site/app` and `src-tauri/icons` are the same). */
  tile: {
    side: 256,
    corner: 56,
    night: '#131313',
    standing: 'M64.16 53.52c0-2.419.826-4.623 2.297-6.128 1.471-1.505 3.466-2.188 5.546-1.898l36.602 5.108c2.08.29 4.075 1.529 5.546 3.445 1.471 1.915 2.297 4.35 2.297 6.769v76l-52.288-7.296Z',
    lying: 'm184.422 152.381-112.419-15.687c-4.332-.604-7.843 2.989-7.843 8.026v39.52c0 5.037 3.511 9.61 7.843 10.214l112.419 15.687c4.332.604 7.844-2.989 7.844-8.026v-39.52c0-5.037-3.512-9.61-7.844-10.214Z',
  },
  /** The master's two shapes, each started at the middle of its bottom edge: the loading mark draws them from there. */
  loading: {
    viewBox: '-12 -8 182 222',
    standing: 'M32.25 109.5L0 105V11.25C0 8.266 1.019 5.547 2.834 3.69C4.648 1.834 7.109 0.992 9.675 1.35L54.825 7.65C57.391 8.008 59.852 9.537 61.666 11.9C63.481 14.263 64.5 17.266 64.5 20.25V114Z',
    lying: 'M79.01 194.775L148.35 204.45C153.693 205.196 158.025 200.763 158.025 194.55V145.8C158.025 139.587 153.693 133.946 148.35 133.2L9.675 113.85C4.332 113.104 0 117.537 0 123.75V172.5C0 178.713 4.332 184.354 9.675 185.1Z',
  },
  /** The master drawing: from 48 px. */
  master: {
    width: 158,
    height: 206,
    standing: 'M0 11.25C0 8.266 1.019 5.547 2.834 3.69C4.648 1.834 7.109 0.992 9.675 1.35L54.825 7.65C57.391 8.008 59.852 9.537 61.666 11.9C63.481 14.263 64.5 17.266 64.5 20.25V114L0 105V11.25Z',
    lying: 'M148.35 133.2L9.675 113.85C4.332 113.104 0 117.537 0 123.75V172.5C0 178.713 4.332 184.354 9.675 185.1L148.35 204.45C153.693 205.196 158.025 200.763 158.025 194.55V145.8C158.025 139.587 153.693 133.946 148.35 133.2Z',
  },
}
