// A window's chats for `chat-store.test.ts`: the database in `dir`, the workspace state in memory.
// Run as a program (`node chat-window.ts <dir> <name>`) it is another window on the same file:
// turns of its own chat and of a shared one, one after another.
import { createChatHistory, type SavedChat } from '../../src/chat-history.ts'
import {
  createStoredChatHistory,
  openChatStore,
  type StoredChatsOptions,
} from '../../src/chat-store.ts'

/** VS Code's workspace state, as far as the chats use it. */
export const memento = <T>(initial?: unknown) => {
  let value = initial
  return {
    get: (): unknown => (value === undefined ? undefined : structuredClone(value)),
    set: async (next: T) => void (value = structuredClone(next)),
  }
}

let clock = 1_000_000
export const tick = () => (clock += 1)

export const chatWindow = (dir: string, options: Partial<StoredChatsOptions> = {}) => {
  const state = memento<SavedChat[]>()
  const deletions = memento<string[]>()
  const warnings: string[] = []
  const chats = createStoredChatHistory({
    open: () => openChatStore(dir, undefined),
    workspace: 'ws-test',
    old: createChatHistory(state, tick),
    deletions,
    warn: (reason) => void warnings.push(reason),
    now: tick,
    ...options,
  })
  return { chats, state, deletions, warnings }
}

if (process.argv[1]?.endsWith('chat-window.ts')) {
  const [dir, name] = process.argv.slice(2)
  const w = chatWindow(dir!, { now: Date.now })
  for (let i = 0; i < 25; i += 1) {
    await w.chats.addTurn(`own-${name}`, { input: `${name} ${i}`, text: 'ok' })
    await w.chats.addTurn('shared', { input: `${name} ${i}`, text: 'ok' })
  }
  await w.chats.close()
  if (w.warnings.length) {
    console.error(w.warnings.join('\n'))
    process.exitCode = 1
  }
}
