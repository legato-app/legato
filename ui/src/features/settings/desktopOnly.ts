/** Settings that mean nothing on a phone (a window, a tray, a keyboard, a PC's sound, a list's columns, a window's sign-in): hidden there, in the page and in the search. Ids are the rows' and groups' English labels (`data-setting`). */
export const DESKTOP_ONLY: ReadonlySet<string> = new Set([
  'Interface size',
  'Let themes arrange the app',
  'Let themes run code',
  'Hidden parts',
  'List columns',
  'Mini player',
  'Mini player place',
  'Phone remote',
  'Streaming overlay',
  'Visualizer on the overlay',
  'Update channel',
  'Automatic updates',
  'Open at startup',
  'Keep running in the notification area',
  'Picture-in-picture on minimize',
  'Voice search',
  'Discord sign-in',
  'Volume per output device',
  'Music Detector',
  // It only serves the Detector's "This PC"; a phone listens with its microphone.
  'Ask this PC’s media players first',
  // A tap always plays on a phone (usePlaysOnClick).
  'Clicks',
  'Play with',
  'Pause during calls',
  // Android stops a background app's timers: a phone's alarm needs its AlarmManager.
  'Alarm',
  // A phone has one profile. Its group is left out of the page itself (GeneralSection), so only the row is listed.
  'Add a profile',
  // Accounts: Spotify's import window (FromPc says where it is).
  'Connect Spotify',
])

/** Pages with no phone use (plugins run on a PC): left out of the search's pages there. */
export const DESKTOP_ONLY_PAGES: ReadonlySet<string> = new Set(['addons'])

/** Whole sections with no phone use. */
export const DESKTOP_ONLY_SECTIONS: ReadonlySet<string> = new Set(['shortcuts'])

/** The other way round: rows a PC doesn't have. */
export const PHONE_ONLY: ReadonlySet<string> = new Set(['Copy over mobile data'])
