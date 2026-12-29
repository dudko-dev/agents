import { createElement, useMemo } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { VirtualFileSystem } from '@dudko.dev/agent-web'
import {
  AgentChat,
  ChatHistoryStore,
  useAgent,
  useChatHistory,
  type ChatRecord,
  type ChatRecordStore,
  type UseChatHistoryReturn,
} from '../../dist/index.js'
import styles from '../../dist/styles.css'
import { scriptedModel } from '../../../agent-web/tests/helpers/scripted-model.ts'
import { addStyles, mountPoint } from './mount.ts'

/**
 * A TEST-ONLY page for the search of the chats and files panels: `<AgentChat>` over the real
 * `useAgent` and `useChatHistory`, a memory chat store and a memory workspace the test fills,
 * with whatever props the test gives. The store can be made slow or unable to read a chat.
 *
 * Not part of the demo, not part of any published package and never deployed: `page-server.ts`
 * bundles this file when the browser test starts and serves it on loopback for that test alone.
 */

export interface SearchMount {
  chats?: { id: string; title: string; at: number; messages: [string, string][] }[]
  files?: [string, string][]
  /** Props of `<AgentChat>`. */
  props?: Record<string, unknown>
  width?: number
  height?: number
  /** Every read of a chat for the search takes this long. */
  delayMs?: number
  /** Chats that cannot be read. */
  broken?: string[]
}

export interface SearchPageApi {
  mount: (options: SearchMount) => Promise<void>
  /** How many chats the search read, and how many files. */
  reads: () => { chats: number; files: number }
  write: (path: string, content: string) => Promise<void>
  removeChat: (id: string) => Promise<void>
}

addStyles(styles)

let root: Root | undefined
let vfs: VirtualFileSystem
let history: UseChatHistoryReturn
const reads = { chats: 0, files: 0 }

const recordOf = (chat: NonNullable<SearchMount['chats']>[number]): ChatRecord => ({
  id: chat.id,
  title: chat.title,
  createdAt: chat.at,
  updatedAt: chat.at,
  messages: chat.messages.map(([role, content], i) => ({
    id: `${chat.id}-${i}`,
    role: role as 'user' | 'assistant',
    content,
    pending: false,
  })),
})

const storeOf = (
  store: ChatHistoryStore,
  { delayMs, broken = [] }: SearchMount,
): ChatRecordStore => ({
  list: () => store.list(),
  get: (id) => store.get(id),
  peek: async (id) => {
    reads.chats += 1
    if (delayMs) await new Promise((r) => setTimeout(r, delayMs))
    if (broken.includes(id)) throw new Error('cannot be read')
    return store.get(id)
  },
  save: (...args) => store.save(...args),
  delete: (id) => store.delete(id),
})

const Page = ({ store, props }: { store: ChatRecordStore; props: Record<string, unknown> }) => {
  const config = useMemo(
    () => ({ model: scriptedModel(() => ({ text: '{"thought":"x","steps":[]}' })).model }),
    [],
  )
  const agent = useAgent(config)
  history = useChatHistory(agent, { store })
  return createElement(AgentChat, {
    controller: agent,
    speech: false,
    history,
    files: vfs,
    ...props,
  } as never)
}

const api: SearchPageApi = {
  mount: async (options) => {
    root?.unmount()
    reads.chats = 0
    reads.files = 0
    const chats = new ChatHistoryStore({ memory: true })
    for (const chat of options.chats ?? []) await chats.put(recordOf(chat))
    vfs = new VirtualFileSystem({ memory: true })
    for (const [path, content] of options.files ?? []) await vfs.write(path, content)
    const read = vfs.read.bind(vfs)
    vfs.read = (path) => {
      reads.files += 1
      return read(path)
    }
    const host = mountPoint('chat')
    host.className = 'awr-theme'
    host.style.height = `${options.height ?? 620}px`
    host.style.width = `${options.width ?? 1000}px`
    host.style.maxWidth = '100%'
    root = createRoot(host)
    root.render(createElement(Page, { store: storeOf(chats, options), props: options.props ?? {} }))
  },
  reads: () => ({ ...reads }),
  write: async (path, content) => {
    await vfs.write(path, content)
  },
  removeChat: (id) => history.remove(id),
}

;(window as unknown as { searchPage: SearchPageApi }).searchPage = api
document.getElementById('status')!.textContent = 'ready'
