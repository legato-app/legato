import { discordText } from '../library/discordDrop'

type EnterKey = { key: string; shiftKey: boolean; nativeEvent: { isComposing: boolean } }

/** Enter sends one line; in a list it goes on to the next one (Shift+Enter starts a list). A phone's Enter has no Shift:
 * always a new line there. Enter that ends a Japanese or Chinese word is the keyboard's. */
export const sendsAtEnter = (e: EnterKey, text: string, phone: boolean) => e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing && !phone && !text.trim().includes('\n')

/** The text a drop brings to the field; null: files and Discord's links are the window's (windowDrop.ts). */
export function droppedText(data: DataTransfer): string | null {
  if (data.files.length || discordText(data)) return null
  return (data.getData('text/plain') || data.getData('text/uri-list')).trim() || null
}

/** What is dropped joins what is there, on its own line. */
export const withDropped = (text: string, dropped: string) => [text.trimEnd(), dropped].filter(Boolean).join('\n')
