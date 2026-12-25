// The chats kept for a workspace: each conversation's turns (what the person asked, the answer
// shown, the answer as the agent's history holds it), so the chat's list of past chats survives a
// reload of VS Code and a chat picked from it goes on where it stopped. This is the workspace
// state's way (`extension.ts` passes it - never the workspace's files): `chat-store.ts` keeps the
// chats in the extension's database and falls back to it. No `vscode` here: the storage comes in
// as a function. Bounded: the newest chats, the last turns, each capped.
import type { ConversationTurn } from './gateway.ts'

export const CHAT_LIMITS = {
  chats: 50,
  turns: 40,
  /** Characters of one message kept. */
  textChars: 20_000,
  titleChars: 80,
} as const

/** One turn as kept: the question, the answer shown, the answer as the agent's history has it. */
export interface SavedTurn {
  input: string
  text: string
  historyText?: string
}

export interface SavedChat {
  id: string
  title: string
  updatedAt: number
  turns: SavedTurn[]
}

/** What the chat's list shows of a chat (no text but its title). */
export interface ChatSummary {
  id: string
  title: string
  updatedAt: number
  turns: number
}

export interface ChatStorage {
  get(): unknown
  set(value: SavedChat[]): PromiseLike<void>
}

const ID = /^[A-Za-z0-9_-]{1,128}$/
const cap = (s: string, n: number): string => (s.length > n ? `${s.slice(0, n - 1)}…` : s)

/** A chat's title: its first question, on one line, capped. */
export const titleOf = (input: string): string =>
  cap(input.replace(/\s+/g, ' ').trim() || 'New chat', CHAT_LIMITS.titleChars)

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** What is in the storage, checked (anything out of shape dropped). */
const read = (raw: unknown): SavedChat[] => {
  if (!Array.isArray(raw)) return []
  const out: SavedChat[] = []
  for (const c of raw) {
    if (!isRecord(c) || typeof c.id !== 'string' || !ID.test(c.id)) continue
    if (typeof c.title !== 'string' || typeof c.updatedAt !== 'number') continue
    if (!Array.isArray(c.turns)) continue
    const turns: SavedTurn[] = []
    for (const t of c.turns) {
      if (!isRecord(t) || typeof t.input !== 'string' || typeof t.text !== 'string') continue
      turns.push({
        input: t.input,
        text: t.text,
        ...(typeof t.historyText === 'string' ? { historyText: t.historyText } : {}),
      })
    }
    out.push({ id: c.id, title: c.title, updatedAt: c.updatedAt, turns })
  }
  return out
}

export const createChatHistory = (storage: ChatStorage, now: () => number = Date.now) => {
  const all = (): SavedChat[] => read(storage.get())
  return {
    /** Every chat with its turns. */
    all,
    list: (): ChatSummary[] =>
      all()
        .sort((a, b) => b.updatedAt - a.updatedAt)
        .map((c) => ({ id: c.id, title: c.title, updatedAt: c.updatedAt, turns: c.turns.length })),
    get: (id: string): SavedChat | undefined => all().find((c) => c.id === id),
    /** A turn ended: it is added to its chat (a new chat is made for a new session). */
    addTurn: async (id: string, turn: SavedTurn): Promise<void> => {
      if (!ID.test(id)) return
      const chats = all()
      let chat = chats.find((c) => c.id === id)
      if (!chat) {
        chat = { id, title: titleOf(turn.input), updatedAt: now(), turns: [] }
        chats.push(chat)
      }
      chat.turns.push({
        input: cap(turn.input, CHAT_LIMITS.textChars),
        text: cap(turn.text, CHAT_LIMITS.textChars),
        ...(turn.historyText && turn.historyText !== turn.text
          ? { historyText: cap(turn.historyText, CHAT_LIMITS.textChars) }
          : {}),
      })
      chat.turns = chat.turns.slice(-CHAT_LIMITS.turns)
      chat.updatedAt = now()
      const kept = chats.sort((a, b) => b.updatedAt - a.updatedAt).slice(0, CHAT_LIMITS.chats)
      await storage.set(kept)
    },
    remove: async (id: string): Promise<void> => {
      await storage.set(all().filter((c) => c.id !== id))
    },
    clear: async (): Promise<void> => {
      await storage.set([])
    },
  }
}

export type ChatHistory = ReturnType<typeof createChatHistory>

/** A saved chat as the agent's history (what the next turn is given). */
export const historyOf = (chat: SavedChat): ConversationTurn[] =>
  chat.turns.flatMap((t) => [
    { role: 'user' as const, content: t.input },
    { role: 'assistant' as const, content: t.historyText ?? t.text },
  ])
