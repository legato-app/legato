// The ways a drawn picture leaves: a file the user picks, the clipboard, or on the phone the app they pick in Android's
// share sheet. Nothing else is sent.
import { notifyError } from '../../app/notifyError'
import { useStore } from '../../app/store'
import { api } from '../../shared/api'
import { saveFile } from '../../shared/files'
import { fileName } from '../../shared/format'
import { tr } from '../../shared/i18n/i18n'
import { sharePictureOut } from '../../shared/phoneShare'
import { cardBlob } from './drawCard'

/** Asks where and writes the canvas as a PNG (or JPEG) file; says so. `link`: a share link hidden in the file. */
export async function savePictureAs(canvas: HTMLCanvasElement, name: string, link?: string) {
  const { notify } = useStore.getState()
  try {
    const bytes = new Uint8Array(await (await cardBlob(canvas)).arrayBuffer())
    const filters = [
      { name: tr('PNG image'), extensions: ['png'] },
      { name: tr('JPEG image'), extensions: ['jpg'] },
    ]
    const saved = await saveFile({ title: tr('Save picture'), defaultPath: `${fileName(name)}.png`, filters }, (path) => api.savePicture(bytes, path, link))
    if (saved) notify(tr('Picture saved: {file}', { file: saved }))
  } catch (e) {
    notifyError(e)
  }
}

export async function copyPicture(canvas: HTMLCanvasElement) {
  const { notify } = useStore.getState()
  try {
    await navigator.clipboard.write([new ClipboardItem({ 'image/png': await cardBlob(canvas) })])
    notify(tr('Picture copied'))
  } catch {
    notify(tr('The picture could not be copied'))
  }
}

export const sharePicture = async (canvas: HTMLCanvasElement) => {
  try {
    await sharePictureOut(await cardBlob(canvas))
  } catch (e) {
    notifyError(e)
  }
}
