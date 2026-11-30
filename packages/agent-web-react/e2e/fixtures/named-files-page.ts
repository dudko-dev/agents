import { Profiler, createElement, memo } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { VirtualFileSystem } from '@dudko.dev/agent-web'
import { MessageList, WorkspaceFileLink, type ChatMessage } from '../../dist/index.js'
import styles from '../../dist/styles.css'
import { addStyles, mountPoint } from './mount.ts'

/**
 * A TEST-ONLY page: `<MessageList>` with many finished answers that NAME workspace files (and
 * some that wrote one), over a workspace whose `list` is COUNTED - what the transcript costs the
 * workspace, the image viewer off, and the defaults of `showNamedFiles`; with `links`, each answer
 * drawn (memoised, as a host's Markdown is) with `WorkspaceFileLink`s whose renders are counted,
 * over a workspace whose files can be removed or made unreadable. The demo cannot show these: its
 * transcript is the agent's, and it has one answer at a time.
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
  /** Each answer's text as links to the files (`WorkspaceFileLink`), not as plain text. */
  links?: boolean
  /**
   * The preview of `/notes/n.md` links on (`renderFileContent`): to `/out/w.md` and to the photo -
   * a dialog opened from a dialog, the one on top taking the keys.
   */
  nested?: boolean
}

export interface NamedFilesPageApi {
  show: (options: NamedFilesPageOptions) => Promise<void>
  /** `list` calls on the workspace since `show`. */
  lists: () => number
  /** One more file: a change the transcript's listing follows. */
  write: (path: string, text: string) => Promise<void>
  remove: (path: string) => Promise<void>
  /** `read` of `path` answers nothing (the listing still has it) - or, with `false`, again. */
  unreadable: (path: string, on: boolean) => void
  /** Renders of the answers' links since `show` (React's Profiler around each answer). */
  renders: () => number
  /** The same transcript again, with a NEW `renderFileContent` (as a host's inline function). */
  rerender: () => void
}

/** A 1×1 PNG. */
const PNG =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

// In the document, or adopted by the shadow root it is mounted in (the `shadow` project).
addStyles(styles)

let root: Root | undefined
let vfs: VirtualFileSystem | undefined
let lists = 0
let renders = 0
const broken = new Set<string>()
let current: (() => void) | undefined

/** One answer as a host's Markdown draws it: memoised, its links `WorkspaceFileLink`s. */
const Answer = memo(({ id }: { id: string }) =>
  createElement(
    Profiler,
    { id, onRender: () => void renders++ },
    createElement(
      'p',
      null,
      'Open ',
      createElement(WorkspaceFileLink, { path: '/notes/n.md', text: 'the notes' }, 'the notes'),
      ', ',
      createElement(
        WorkspaceFileLink,
        { path: '/attachments/a.png', text: 'the photo' },
        'the photo',
      ),
      ' or ',
      createElement(
        WorkspaceFileLink,
        { path: '/missing.md', text: 'the missing one' },
        'the missing one',
      ),
      '.',
    ),
  ),
)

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
  show: async ({ answers, links, nested, ...props }) => {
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
    const read = vfs.read.bind(vfs)
    broken.clear()
    vfs.read = (path: string) => (broken.has(path) ? Promise.resolve(undefined) : read(path))
    renders = 0
    const host = mountPoint('chat')
    host.className = 'awr-theme'
    host.style.maxWidth = '640px'
    root = createRoot(host)
    const messages = messagesOf(answers)
    current = () =>
      root?.render(
        createElement(MessageList, {
          messages,
          files: vfs,
          ...props,
          ...(links
            ? {
                renderContent: (m: ChatMessage) =>
                  m.role === 'assistant' ? createElement(Answer, { id: m.id }) : m.content,
              }
            : {}),
          // A new function each render, as a host writes it inline.
          renderFileContent: (file: { path: string }) =>
            nested && file.path === '/notes/n.md'
              ? createElement(
                  'p',
                  null,
                  'See ',
                  createElement(
                    WorkspaceFileLink,
                    { path: '/out/w.md', text: 'what I wrote' },
                    'what I wrote',
                  ),
                  ' and ',
                  createElement(
                    WorkspaceFileLink,
                    { path: '/attachments/a.png', text: 'the picture' },
                    'the picture',
                  ),
                  '.',
                )
              : undefined,
        }),
      )
    current()
  },
  lists: () => lists,
  write: async (path, text) => {
    await vfs?.write(path, text)
  },
  remove: async (path) => {
    await vfs?.delete(path)
  },
  unreadable: (path, on) => {
    if (on) broken.add(path)
    else broken.delete(path)
  },
  renders: () => renders,
  rerender: () => current?.(),
}

;(window as unknown as { namedFilesPage: NamedFilesPageApi }).namedFilesPage = api
document.getElementById('status')!.textContent = 'ready'
