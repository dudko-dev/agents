// The agent's own memory of a conversation - what the MODEL sees - kept between runs:
// `config.memory` (the browser, Dart and Rust cores call it the same). Opt-in: without it the
// agent keeps nothing and the host passes `history` to each run.
//
// The stored form is the one every core writes: `user` and `assistant` turns, and a `system`
// message for the summary that stands for compacted turns.
import { isSummaryTurn, SUMMARY_PREFIX } from './compaction.ts'
import type { IConversationTurn } from './types.ts'

export interface StoredMessage {
  role: 'system' | 'user' | 'assistant'
  content: string
  /** When it was said, in milliseconds since the epoch. */
  ts?: number
}

export interface ContextStore {
  /** A session's messages, oldest first; [] for a session it has nothing of. */
  load: (sessionId: string) => Promise<StoredMessage[]>
  /** Add one message at the end. */
  append: (sessionId: string, message: StoredMessage) => Promise<void>
  /** Put these in place of everything the session holds (compaction). */
  replace: (sessionId: string, messages: StoredMessage[]) => Promise<void>
  /** Forget the session. */
  clear: (sessionId: string) => Promise<void>
}

/** A `ContextStore` in this process's memory: gone when the process is. */
export class MemoryStore implements ContextStore {
  readonly #sessions = new Map<string, StoredMessage[]>()

  async load(sessionId: string): Promise<StoredMessage[]> {
    return (this.#sessions.get(sessionId) ?? []).map((m) => ({ ...m }))
  }

  async append(sessionId: string, message: StoredMessage): Promise<void> {
    const list = this.#sessions.get(sessionId) ?? []
    list.push({ ...message })
    this.#sessions.set(sessionId, list)
  }

  async replace(sessionId: string, messages: StoredMessage[]): Promise<void> {
    this.#sessions.set(
      sessionId,
      messages.map((m) => ({ ...m })),
    )
  }

  async clear(sessionId: string): Promise<void> {
    this.#sessions.delete(sessionId)
  }
}

export const DEFAULT_SESSION_ID = 'default'

// config.memory, checked when the agent is made: a store missing a method would otherwise be
// found out at the first run, or - best-effort as the writes are - not at all.
export const assertContextStore = (memory: unknown): void => {
  if (memory === undefined) {
    return
  }
  for (const method of ['load', 'append', 'replace', 'clear'] as const) {
    if (typeof (memory as Partial<ContextStore> | null)?.[method] !== 'function') {
      throw new Error(`config.memory.${method} must be a function`)
    }
  }
}

export const sessionIdOf = (value: unknown, label: string): string | undefined => {
  if (value === undefined) {
    return undefined
  }
  if (typeof value !== 'string' || value === '') {
    throw new Error(`${label} must be a non-empty string`)
  }
  return value
}

// The heading the browser, Dart and Rust cores store a summary under.
const STORED_SUMMARY_HEAD = 'Summary of earlier conversation:\n'

const turnOfStored = (message: StoredMessage): IConversationTurn => {
  if (message.role !== 'system') {
    return { role: message.role, content: message.content }
  }
  const said = message.content.startsWith(STORED_SUMMARY_HEAD)
    ? message.content.slice(STORED_SUMMARY_HEAD.length)
    : message.content
  return { role: 'assistant', content: `${SUMMARY_PREFIX}\n${said}` }
}

const storedOfSummary = (turn: IConversationTurn, ts: number | undefined): StoredMessage => ({
  role: 'system',
  content: `${STORED_SUMMARY_HEAD}${turn.content.slice(SUMMARY_PREFIX.length).replace(/^\n/, '')}`,
  ...(ts !== undefined ? { ts } : {}),
})

const isStored = (m: unknown): m is StoredMessage => {
  const { role, content } = (m ?? {}) as Partial<StoredMessage>
  return (
    (role === 'system' || role === 'user' || role === 'assistant') && typeof content === 'string'
  )
}

const same = (a: StoredMessage | undefined, b: StoredMessage | undefined): boolean =>
  a?.role === b?.role && a?.content === b?.content && a?.ts === b?.ts

// What one read of a session found: the messages as stored, and the turns the model is shown,
// each tied to the message it came from.
export interface ISessionSnapshot {
  messages: StoredMessage[]
  turns: IConversationTurn[]
  source: Map<IConversationTurn, StoredMessage>
}

// One queue per store and session, so that what this process does to a session happens in the
// order it was asked for - between runs and agents that share a store too.
const queues = new WeakMap<ContextStore, Map<string, Promise<unknown>>>()

const queued = <T>(store: ContextStore, sessionId: string, op: () => Promise<T>): Promise<T> => {
  let sessions = queues.get(store)
  if (!sessions) {
    sessions = new Map()
    queues.set(store, sessions)
  }
  const result = (sessions.get(sessionId) ?? Promise.resolve()).then(op)
  const tail: Promise<void> = result.then(
    () => settle(sessions, sessionId, tail),
    () => settle(sessions, sessionId, tail),
  )
  sessions.set(sessionId, tail)
  return result
}

const settle = (
  sessions: Map<string, Promise<unknown>>,
  sessionId: string,
  tail: Promise<unknown>,
): void => {
  if (sessions.get(sessionId) === tail) {
    sessions.delete(sessionId)
  }
}

/**
 * One run's (or one `compact` call's) way to one session. Every read and write is best-effort:
 * what fails is logged and the run goes on, as with the persistence hooks.
 */
export class SessionLog {
  readonly id: string
  readonly #store: ContextStore
  readonly #warn: (message: string) => void
  // The run may no longer write (its lease is lost).
  readonly #blocked: () => boolean
  #answered = false

  constructor(
    store: ContextStore,
    id: string,
    warn: (message: string) => void,
    blocked: () => boolean = () => false,
  ) {
    this.#store = store
    this.id = id
    this.#warn = warn
    this.#blocked = blocked
  }

  async #guarded<T>(label: string, fallback: T, op: () => Promise<T>): Promise<T> {
    try {
      return await queued(this.#store, this.id, op)
    } catch (err) {
      this.#warn(`[memory] ${label} failed: ${(err as Error)?.message ?? String(err)}`)
      return fallback
    }
  }

  async read(): Promise<ISessionSnapshot> {
    const messages = await this.#guarded('load', [] as StoredMessage[], async () => [
      ...(await this.#store.load(this.id)),
    ])
    const source = new Map<IConversationTurn, StoredMessage>()
    const turns: IConversationTurn[] = []
    for (const message of messages) {
      if (isStored(message)) {
        const turn = turnOfStored(message)
        source.set(turn, message)
        turns.push(turn)
      }
    }
    return { messages, turns, source }
  }

  async append(role: 'user' | 'assistant', content: string): Promise<void> {
    if (!content) {
      return
    }
    const message: StoredMessage = { role, content, ts: Date.now() }
    await this.#guarded('append', undefined, async () => {
      if (!this.#blocked()) {
        await this.#store.append(this.id, message)
      }
    })
  }

  // The run's one assistant turn: a second call adds nothing.
  async answer(content: string): Promise<void> {
    if (this.#answered) {
      return
    }
    this.#answered = true
    await this.append('assistant', content)
  }

  /**
   * Put a compacted form of `snapshot` in the session, keeping whatever was added since it was
   * read. False, and nothing written, when the session no longer begins with what was read
   * (someone else rewrote or cleared it).
   */
  async rewrite(snapshot: ISessionSnapshot, turns: IConversationTurn[]): Promise<boolean> {
    return this.#guarded('replace', false, async () => {
      const now = await this.#store.load(this.id)
      const read = snapshot.messages
      if (this.#blocked() || !read.every((message, i) => same(message, now[i]))) {
        return false
      }
      const kept = turns.map((turn) => {
        const source = snapshot.source.get(turn)
        if (source) {
          return source
        }
        // The one turn compaction makes: it stands for the oldest of what was read.
        return isSummaryTurn(turn)
          ? storedOfSummary(turn, read[0]?.ts)
          : { role: turn.role, content: turn.content }
      })
      await this.#store.replace(this.id, [...kept, ...now.slice(read.length)])
      return true
    })
  }
}
