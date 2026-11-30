// What the page does with a drag over the window. On Windows it gets every drop (lib.rs turns the app's own handler off:
// it took files on disk only, so a link dragged from Discord was refused); elsewhere files never reach the page.
import { discordText, takeLink } from './discordDrop'

/** WebView2's channel to Rust; absent on the other systems. */
type WebView2 = { postMessageWithAdditionalObjects?: (message: unknown, objects: FileList) => void }

const carriesFilesOrLink = (e: DragEvent) => !!e.dataTransfer?.types.some((type) => type === 'Files' || type === 'text/uri-list')
const overTextField = (e: DragEvent) => !!(e.target as Element | null)?.closest?.('input, textarea, [contenteditable]')

export function onWindowDragOver(e: DragEvent) {
  if (carriesFilesOrLink(e)) e.preventDefault()
}

/** A Discord link is fetched (it may come with a file that has no path); files go to Rust for their paths (file_drop.rs). */
export function onWindowDrop(e: DragEvent) {
  const link = discordText(e.dataTransfer)
  const files = e.dataTransfer?.files
  if (link) {
    e.preventDefault()
    void takeLink(link)
  } else if (files?.length) {
    // Never left to the web view: it would open the file in place of the app.
    e.preventDefault()
    ;(window as { chrome?: { webview?: WebView2 } }).chrome?.webview?.postMessageWithAdditionalObjects?.({ legatoDrop: true }, files)
  } else if (carriesFilesOrLink(e) && !overTextField(e)) {
    // Any other link neither, except as text in a field.
    e.preventDefault()
  }
}
