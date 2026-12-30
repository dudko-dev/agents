// The app's addresses: a saved chat has a path of its own, so a link (a bookmark, another tab)
// opens exactly that chat - on THIS device: chats are kept in the browser they were made in.
//
//   /app/                 the chat: the latest one when the page opens, or a new one
//   /app/chat/<chat id>   that saved chat
//   /app/voice            the chat, with the conversation by voice offered (the start dialog, never
//                         the microphone); with that switched off, its setting
//
// A chat's id is the React package's `newChatId()`: a UUID in lower case (`crypto.randomUUID()`).
// Chats saved before that keep the id they were made with - `chat-<time, base 36>-<random, base
// 36>` (an older version made a shorter random part) - and their addresses stay valid: nothing is
// migrated. So a path accepts exactly those two shapes and nothing else: no other segment, no
// capital letter, no trailing slash, no percent-escape, no `..`, at most `MAX_CHAT_ID` characters.
// Anything else is `unknown` (said in words, nothing read). An id is used only after this check,
// and only as the key of the chats' store - never as HTML.
//
// Where the host has no paths (the Chrome extension's side panel: one page, `APP_BASE=./`) the
// same chat goes in the history entry's STATE instead (`chatAddress(false)`): Back / Forward still
// move between chats, and the address never changes. The site rewrites `/app/chat/<id>` to the
// app's page (apps/site/public/_redirects); every other path under /app/ stays a 404.
// Pure apart from `chatAddress`, which reads and writes `window.history`: tests/routes.test.ts.

/** The app's base path on the site. */
export const APP_BASE = '/app/'

/** The longest chat id read: a UUID is 36; a legacy id at most `chat-` + 12 + `-` + 12 = 30. */
export const MAX_CHAT_ID = 40

/** The longest path read at all (characters): anything longer is `unknown` before any parsing. */
export const MAX_PATH_CHARS = 120

/** A new chat's id: a UUID in lower case, as `crypto.randomUUID()` makes it. */
const CHAT_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/
/** A chat saved by an earlier version: `chat-<time, base 36>-<random, base 36>`. */
const LEGACY_CHAT_ID = /^chat-[0-9a-z]{1,12}-[0-9a-z]{1,12}$/

/** Whether `id` has the shape of a chat's id (`newChatId()`, or a legacy one), exactly. */
export const isChatId = (id: unknown): id is string =>
  typeof id === 'string' &&
  id.length <= MAX_CHAT_ID &&
  (CHAT_UUID.test(id) || LEGACY_CHAT_ID.test(id))

export type AppRoute =
  /** The app's own address: no chat named. */
  | { kind: 'home' }
  /** A saved chat (if it is on this device). */
  | { kind: 'chat'; id: string }
  /** The chat, with the conversation by voice offered. */
  | { kind: 'voice' }
  /** An address that names nothing the app knows: said in words, nothing read. */
  | { kind: 'unknown' }

/** The base as Vite gives it, made `/…/`. */
const baseOf = (base: string): string => `/${base.replace(/^\/+|\/+$/g, '')}/`.replace('//', '/')

/** What a path (`location.pathname`) names. */
export const parseAppPath = (pathname: string, base: string = APP_BASE): AppRoute => {
  const root = baseOf(base)
  if (typeof pathname !== 'string' || pathname.length > MAX_PATH_CHARS) return { kind: 'unknown' }
  if (pathname === root || pathname === root.slice(0, -1) || pathname === `${root}index.html`)
    return { kind: 'home' }
  if (!pathname.startsWith(root)) return { kind: 'unknown' }
  const parts = pathname.slice(root.length).split('/')
  if (parts.length === 2 && parts[0] === 'chat' && isChatId(parts[1]))
    return { kind: 'chat', id: parts[1] }
  if (parts.length === 1 && parts[0] === 'voice') return { kind: 'voice' }
  return { kind: 'unknown' }
}

/** The path of a chat (the app's own address without one, or for an id that does not pass). */
export const chatPath = (id: string | undefined, base: string = APP_BASE): string => {
  const root = baseOf(base)
  return id !== undefined && isChatId(id) ? `${root}chat/${id}` : root
}

/** The chat a history entry's state names (the hosts without paths), checked like a path. */
export const chatOfState = (state: unknown): string | undefined => {
  if (!state || typeof state !== 'object') return undefined
  const chat = (state as { chat?: unknown }).chat
  return isChatId(chat) ? chat : undefined
}

/**
 * A history state with the chat of `from` kept: a screen opened over the chat (Settings) keeps
 * the chat it was opened from in its entry, so Back to it - or a reload of it - opens that chat.
 */
export const keepChat = <T extends object>(next: T, from: unknown): T & { chat?: string } => {
  const chat = chatOfState(from)
  return chat ? { ...next, chat } : next
}

/** Where this tab's open chat is kept: in the path (the web app) or the history state (no paths). */
export interface ChatAddress {
  /** What the address names now. */
  read(): AppRoute
  /** Name `id` (undefined: a new chat, not saved yet) - in a new entry, or in place of this one. */
  write(id: string | undefined, how: 'push' | 'replace'): void
}

/** The address of the page: by path where the host has paths, else by the history state. */
export const chatAddress = (paths: boolean, base: string = APP_BASE): ChatAddress => ({
  read: () => {
    if (paths) return parseAppPath(window.location.pathname, base)
    const chat = chatOfState(window.history.state)
    return chat ? { kind: 'chat', id: chat } : { kind: 'home' }
  },
  write: (id, how) => {
    const state = (window.history.state ?? {}) as Record<string, unknown>
    const { chat: _was, ...rest } = state
    const next = id !== undefined && isChatId(id) ? { ...rest, chat: id } : rest
    // With paths, the path names the chat and the state carries it too (a screen opened over it
    // keeps it); without, only the state - the address (the extension's page) never changes.
    const url = paths ? chatPath(id, base) : window.location.href
    try {
      window.history[how === 'push' ? 'pushState' : 'replaceState'](next, '', url)
    } catch {
      // a browser that refuses: the chat shown is right, the address only stays as it was
    }
  },
})
