import type { Bridge } from './bridge'

/** Android's side of links (`Links.kt`, the app's own page only); none on a PC and in the demo. */
export const linksBridge = () => (globalThis as unknown as { LegatoLinks?: Bridge }).LegatoLinks

/** Android's own share sheet is there (the WebView has no `navigator.share`). */
export const canShareOut = () => !!linksBridge()

/** A link to any app of the phone, picked by the user in Android's sheet. */
export const shareOut = (text: string) => linksBridge()?.postMessage(`share:${text}`)

/** A PNG the same way. */
export async function sharePictureOut(picture: Blob) {
  const bytes = new Uint8Array(await picture.arrayBuffer())
  let binary = ''
  for (const byte of bytes) binary += String.fromCharCode(byte)
  linksBridge()?.postMessage(`picture:${btoa(binary)}`)
}
