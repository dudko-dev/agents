import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { VirtualFileSystem } from '@dudko.dev/agent-web'
import { MessageList, type ChatMessage } from '../../dist/index.js'
import styles from '../../dist/styles.css'

/**
 * A TEST-ONLY page: `<MessageList>` with many finished answers that NAME workspace files (and
 * some that wrote one), over a workspace whose `list` is COUNTED - what the transcript costs the
 * workspace, the image viewer off, and the defaults of `showNamedFiles`. The demo cannot show
 * these: its transcript is the agent's, and it has one answer at a time.
 *
 * Not part of the demo, not part of any published package and never deployed: `page-server.ts`
 * bundles this file when the browser test starts and serves it on loopback for that test alone.
 */

export interface NamedFilesPageOptions {
  /** How many answers name the files (every third one also wrote `/out/w.md` and names it). */
  answers: number
  imageViewer?: boolean
  showFileChips?: boolean
  showNamedFiles?: boolean
}

export interface NamedFilesPageApi {
  show: (options: NamedFilesPageOptions) => Promise<void>
  /** `list` calls on the workspace since `show`. */
  lists: () => number
  /** One more file: a change the transcript's listing follows. */
  write: (path: string, text: string) => Promise<void>
}

/** A 1×1 PNG. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

const style = document.createElement('style')
style.textContent = styles
document.head.appendChild(style)

let root: Root | undefined
let vfs: VirtualFileSystem | undefined
let lists = 0

const messagesOf = (answers: number): ChatMessage[] => {
  const out: ChatMessage[] = [{ id: 'u0', role: 'user', content: 'What do I have?' }]
  for (let i = 0; i < answers; i++) {
    const wrote = i % 3 === 0
    out.push({
      id: `a${i}`,
      role: 'assistant',
      content:
        `Answer ${i}: your photo is \`/attachments/a.png\`, the notes are [here](/notes/n.md), ` +
        `and \`/missing.md\` is not there.${wrote ? ' I wrote `/out/w.md`.' : ''}`,
      ...(wrote
        ? {
            writtenFiles: [{ path: '/out/w.md', mediaType: 'text/markdown', bytes: 5, writes: 1 }],
          }
        : {}),
    })
  }
  // An answer that names only a path the workspace does not have: no group at all.
  out.push({ id: 'none', role: 'assistant', content: 'Nothing at `/nowhere/x.md`.' })
  return out
}

const api: NamedFilesPageApi = {
  show: async ({ answers, ...props }) => {
    root?.unmount()
    vfs = new VirtualFileSystem({ memory: true })
    await vfs.write('/attachments/a.png', PNG, { mimeType: 'image/png', encoding: 'base64' })
    await vfs.write('/notes/n.md', '# Notes')
    await vfs.write('/out/w.md', 'wrote')
    const list = vfs.list.bind(vfs)
    lists = 0
    vfs.list = (prefix?: string) => {
      lists++
      return list(prefix)
    }
    document.getElementById('chat')?.remove()
    const host = document.createElement('div')
    host.id = 'chat'
    host.className = 'awr-theme'
    host.style.maxWidth = '640px'
    document.body.appendChild(host)
    root = createRoot(host)
    root.render(createElement(MessageList, { messages: messagesOf(answers), files: vfs, ...props }))
  },
  lists: () => lists,
  write: async (path, text) => {
    await vfs?.write(path, text)
  },
}

;(window as unknown as { namedFilesPage: NamedFilesPageApi }).namedFilesPage = api
document.getElementById('status')!.textContent = 'ready'
