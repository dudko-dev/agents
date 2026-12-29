/**
 * Search over the saved chats of a `ChatRecordStore`, on this device: the titles, then what the
 * person and the assistant said, one chat read at a time.
 *
 * Only what is SEEN in a transcript is searched - the person's messages, the assistant's answers
 * as the words they are drawn as, and what the person said to a run while it went. Not the
 * thoughts, the steps and their arguments, the files attached or anything of the settings.
 */
import type { ChatRecord, ChatRecordStore } from './chat-history.js'
import type { ChatMessage } from './types.js'
import {
  findTerms,
  searchTerms,
  snippetOf,
  visibleTextOf,
  type SearchSnippet,
  type TextRange,
} from './search.js'

/** A chat that holds what was looked for. */
export interface ChatSearchHit {
  id: string
  title: string
  updatedAt: number
  messageCount: number
  /** `'title'`: every word is in the title. `'messages'`: found with what was said. */
  found: 'title' | 'messages'
  /** What to mark in `title`. */
  titleRanges: TextRange[]
  /** `'messages'`: the message to show when the chat is opened. */
  messageId?: string
  /** `'messages'`: the line of that message around the first match. */
  snippet?: SearchSnippet
  /** `'messages'`: how many places of the messages hold a word of the query. */
  matches?: number
}

/**
 * A search of your own (a server's, an index of yours): what `<ChatHistoryList search>` and
 * `<AgentChat chatSearch>` take. The hits as they come (an async generator) or all at once, newest
 * first within `found`; end early when `signal` aborts.
 */
export type ChatSearchProvider = (
  query: string,
  signal: AbortSignal,
) => AsyncIterable<ChatSearchHit> | Promise<readonly ChatSearchHit[]>

/**
 * What a search reads of a store. `peek`, when the store has it, is taken for `get`: a read that
 * is only looked at, which a store that remembers what it hands out need not remember.
 */
export interface ChatSearchStore {
  list: ChatRecordStore['list']
  get(id: string): Promise<ChatRecord | undefined>
  peek?(id: string): Promise<ChatRecord | undefined>
}

/** Thrown at the END of a search that could not read everything, after what it did find. */
export class SearchUnreadError extends Error {
  /** How many could not be read; 0 when not even the list could. */
  readonly unread: number
  constructor(unread: number, cause?: unknown) {
    super('not everything could be read', cause === undefined ? undefined : { cause })
    this.name = 'SearchUnreadError'
    this.unread = unread
  }
}

/** The visible texts of a message, in the order they are drawn. */
export const messageTextsOf = (message: ChatMessage): string[] => {
  const out: string[] = []
  if (message.content) {
    out.push(message.role === 'assistant' ? visibleTextOf(message.content) : message.content)
  }
  for (const note of message.notes ?? []) if (note.text) out.push(note.text)
  return out
}

/** Whether a chat whose title does not hold the whole query holds it with its messages. */
export const chatHitOf = (
  record: ChatRecord,
  terms: readonly string[],
): ChatSearchHit | undefined => {
  if (!terms.length) return undefined
  const title = findTerms(record.title, terms)
  const found = [...title.found]
  let matches = 0
  // The message to show: the first that holds all the title does not, else the first with any.
  let best: { id: string; text: string; ranges: TextRange[]; rank: number } | undefined
  for (const message of record.messages) {
    for (const text of messageTextsOf(message)) {
      const hit = findTerms(text, terms)
      if (!hit.ranges.length) continue
      matches += hit.ranges.length
      hit.found.forEach((yes, i) => {
        if (yes) found[i] = true
      })
      const rank = hit.found.every(Boolean)
        ? 3
        : hit.found.every((yes, i) => yes || title.found[i])
          ? 2
          : 1
      if (!best || rank > best.rank) best = { id: message.id, text, ranges: hit.ranges, rank }
    }
  }
  if (!best || !found.every(Boolean)) return undefined
  return {
    id: record.id,
    title: record.title,
    updatedAt: record.updatedAt,
    messageCount: record.messages.length,
    found: 'messages',
    titleRanges: title.ranges,
    messageId: best.id,
    snippet: snippetOf(best.text, best.ranges),
    matches,
  }
}

/** Longest stretch of work before the page gets a turn (typing, drawing). */
const SLICE_MS = 8

/** A turn for the page when the work since the last one has been long. */
export const turnTaker = (): (() => Promise<void> | undefined) => {
  let since = Date.now()
  return () => {
    if (Date.now() - since < SLICE_MS) return undefined
    return new Promise<void>((resolve) => {
      setTimeout(() => {
        since = Date.now()
        resolve()
      }, 0)
    })
  }
}

/**
 * The chats of `store` that hold every word of `query`: first those whose title does, then those
 * found with their messages, each group in the list's order. One chat is read at a time and
 * dropped. Stops when `signal` aborts; throws `SearchUnreadError` at the end when something could
 * not be read.
 */
export async function* searchChats(
  store: ChatSearchStore,
  query: string,
  signal: AbortSignal,
): AsyncGenerator<ChatSearchHit, void, undefined> {
  const terms = searchTerms(query)
  if (!terms.length || signal.aborted) return
  let list
  try {
    list = await store.list()
  } catch (error) {
    throw new SearchUnreadError(0, error)
  }
  const rest: string[] = []
  const turn = turnTaker()
  for (const chat of list) {
    if (signal.aborted) return
    const title = findTerms(chat.title, terms)
    if (title.found.every(Boolean)) {
      yield {
        id: chat.id,
        title: chat.title,
        updatedAt: chat.updatedAt,
        messageCount: chat.messageCount,
        found: 'title',
        titleRanges: title.ranges,
      }
    } else rest.push(chat.id)
    await turn()
  }
  let unread = 0
  let cause: unknown
  for (const id of rest) {
    if (signal.aborted) return
    let hit: ChatSearchHit | undefined
    try {
      const record = await (store.peek ? store.peek(id) : store.get(id))
      // A chat deleted since the list was read: nothing of it.
      hit = record && chatHitOf(record, terms)
    } catch (error) {
      unread++
      cause = error
    }
    if (signal.aborted) return
    if (hit) yield hit
    await turn()
  }
  if (unread) throw new SearchUnreadError(unread, cause)
}
