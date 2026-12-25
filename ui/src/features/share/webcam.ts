import { create } from 'zustand'
import { tr } from '../../shared/i18n/i18n'
import { phoneApp } from '../../shared/platform'

/** What the setting "Scan QR codes with the webcam" does. A phone scans a device's or a room's code without it. */
export const webcamScanSays = () =>
  phoneApp
    ? tr('Lets Add music scan a friend’s QR code. The camera is asked for only when you press it; nothing is recorded and no picture leaves this phone.')
    : tr('Adds a Scan with the webcam button to Add a device and Listening rooms, and lets Add music scan a friend’s QR code. The camera is asked for only when you press it; nothing is recorded and no picture leaves this PC.')

/** The text of a QR code in one camera frame (RGBA pixels), or null. jsQR loads on first use, so nothing is paid until a scan. */
export async function readFrame(data: Uint8ClampedArray, width: number, height: number): Promise<string | null> {
  const { default: jsQR } = await import('jsqr')
  return jsQR(data, width, height, { inversionAttempts: 'dontInvert' })?.data || null
}

/** The scan window's request: null while closed. `done` gets the code's text, or null when cancelled or refused. */
export const useWebcam = create<{ open: { id: number; done: (text: string | null) => void } | null }>(() => ({ open: null }))

let ids = 0

/** Opens the webcam window (`WebcamScan`) and waits for one QR code: the camera is asked for there, at this call, never before. */
export const scanWebcam = () =>
  new Promise<string | null>((done) => {
    useWebcam.setState({ open: { id: ++ids, done } })
  })

/** The camera asked for: the back one on a phone (a QR code is held in front of it), `ideal` so a PC's only webcam,
 *  which faces the user, still opens. Small: a code is big in the picture. */
export const CAMERA: MediaTrackConstraints = { width: { ideal: 640 }, facingMode: { ideal: 'environment' } }

type Shown = Pick<Document, 'hidden' | 'addEventListener' | 'removeEventListener'>
type Unsubscribe = () => void

/** Calls `leave` when the window hides (minimized, closed to the tray), the page changes (`onPage`) or the phone's
 *  screen stops showing the app (`onScreen`: Android's page never hears `visibilitychange`, shared/screen.ts): the
 *  camera is never kept for a view nobody sees. Returns the unsubscribe. */
export function untilLeft(
  leave: () => void,
  doc: Shown,
  onPage: (changed: () => void) => Unsubscribe,
  onScreen: (heard: (on: boolean) => void) => Unsubscribe,
): Unsubscribe {
  const seen = () => {
    if (doc.hidden) leave()
  }
  doc.addEventListener('visibilitychange', seen)
  const offPage = onPage(leave)
  const offScreen = onScreen((on) => {
    if (!on) leave()
  })
  return () => {
    doc.removeEventListener('visibilitychange', seen)
    offPage()
    offScreen()
  }
}
