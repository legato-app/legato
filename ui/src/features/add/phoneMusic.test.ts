import { describe, expect, it, vi } from 'vitest'
import { installScreen } from '../../shared/screen'
import { folderList, onceAllowed, phoneFolders, pickPhoneFolder, treeOf, withPhone } from './phoneMusic'
import type { PhoneBridge } from './phoneMic'

/** Android's side, answering each message. */
function phone(answer: string) {
  const sent: string[] = []
  const music: PhoneBridge = {
    onmessage: null,
    postMessage(text) {
      sent.push(text)
      queueMicrotask(() => music.onmessage?.({ data: answer }))
    },
  }
  return { music, sent }
}

const FOLDERS = ['/storage/emulated/0/Music', '/storage/emulated/0/Download']

describe('phone songs', () => {
  it('refused, then allowed in Android’s settings: known as the user comes back, without a dialog', async () => {
    const win: { legatoScreen?: (on?: boolean) => void } = {}
    installScreen(win)
    const allowed = vi.fn()
    const still = phone('no')
    onceAllowed(allowed, still.music)()
    const stop = onceAllowed(allowed, still.music)
    win.legatoScreen!(false)
    expect(still.sent).toEqual([])
    win.legatoScreen!(true)
    await vi.waitFor(() => expect(still.sent).toEqual(['check']))
    expect(allowed).not.toHaveBeenCalled()
    stop()

    const now = phone(JSON.stringify(FOLDERS))
    const end = onceAllowed(allowed, now.music)
    win.legatoScreen!(true)
    await vi.waitFor(() => expect(allowed).toHaveBeenCalledTimes(1))
    expect(now.sent).toEqual(['check'])
    end()
  })

  it('asks Android and takes its folders', async () => {
    const yes = phone(JSON.stringify(FOLDERS))
    expect(await phoneFolders('ask', yes.music)).toEqual(FOLDERS)
    expect(yes.sent).toEqual(['ask'])
    expect(yes.music.onmessage).toBeNull()
    const check = phone('no')
    expect(await phoneFolders('check', check.music)).toBeNull()
    expect(check.sent).toEqual(['check'])
  })

  it('two questions at once each come back, one dialog for the same one', async () => {
    const sent: string[] = []
    const music: PhoneBridge = {
      onmessage: null,
      postMessage(text) {
        sent.push(text)
        setTimeout(() => music.onmessage?.({ data: text === 'ask' ? JSON.stringify(FOLDERS) : 'no' }), 1)
      },
    }
    const answers = await Promise.all([phoneFolders('ask', music), phoneFolders('ask', music), phoneFolders('check', music)])
    expect(answers).toEqual([FOLDERS, FOLDERS, null])
    expect(sent).toEqual(['ask', 'check'])
  })

  it('a PC has no bridge: no phone folders', async () => {
    expect(await phoneFolders('ask', undefined)).toBeNull()
  })

  it('keeps absolute paths only from the answer', () => {
    expect(folderList('no')).toBeNull()
    expect(folderList('not json')).toBeNull()
    expect(folderList(42)).toBeNull()
    expect(folderList('{"a":1}')).toBeNull()
    expect(folderList(JSON.stringify(['/storage/emulated/0/Music', 'relative', 7]))).toEqual(['/storage/emulated/0/Music'])
  })

  it('adds the phone folders once', () => {
    expect(withPhone(['/storage/emulated/0/Music'], FOLDERS)).toEqual(FOLDERS)
    expect(withPhone([], FOLDERS)).toEqual(FOLDERS)
  })

  it('reads the picked tree, a refusal or nothing', () => {
    const tree = { authority: 'com.android.externalstorage.documents', id: 'primary:Music/Rock', volumes: { primary: '/storage/emulated/0', bad: 7 } }
    expect(treeOf(JSON.stringify(tree))).toEqual({ ...tree, volumes: { primary: '/storage/emulated/0' } })
    expect(treeOf('no')).toBe('refused')
    expect(treeOf('cancel')).toBe('cancel')
    expect(treeOf(42)).toBe('cancel')
    expect(treeOf(JSON.stringify({ authority: 'x', id: 3, volumes: {} }))).toBe('cancel')
    expect(treeOf('null')).toBe('cancel')
  })

  it('a picked folder comes back as the path Rust gives, or unreadable', async () => {
    const tree = JSON.stringify({ authority: 'com.android.externalstorage.documents', id: '1234-ABCD:Music', volumes: { '1234-ABCD': '/storage/1234-ABCD' } })
    const asked: string[][] = []
    const realPath = async (authority: string, id: string, volumes: Record<string, string>) => (asked.push([authority, id, volumes['1234-ABCD']]), '/storage/1234-ABCD/Music')
    const picked = phone(tree)
    expect(await pickPhoneFolder(picked.music, realPath)).toEqual({ path: '/storage/1234-ABCD/Music' })
    expect(picked.sent).toEqual(['pick'])
    expect(asked).toEqual([['com.android.externalstorage.documents', '1234-ABCD:Music', '/storage/1234-ABCD']])
    expect(await pickPhoneFolder(phone(tree).music, async () => null)).toBe('unreadable')
  })

  it('a refusal, a cancel or a PC never asks Rust', async () => {
    const never = async () => {
      throw new Error('asked')
    }
    expect(await pickPhoneFolder(phone('no').music, never)).toBe('refused')
    expect(await pickPhoneFolder(phone('cancel').music, never)).toBe('cancel')
    expect(await pickPhoneFolder(undefined, never)).toBe('cancel')
  })
})
