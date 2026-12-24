// The agent's session memory (`config.memory`) on the storage contract's `session.*` operations:
// the same items under the same ids as the Flutter package's `PortContextStore`, so one file
// serves both.
import type { ContextStore, StoredMessage } from '../context-store.ts'
import { legacyId, type StorageBackend } from './ports.ts'

// The contract's largest page.
const PAGE = 500

interface ISessionPage {
  items: { json: unknown }[]
  next?: string
}

const messageOf = (json: unknown): StoredMessage | undefined => {
  const { role, content, ts } = (json ?? {}) as Partial<StoredMessage>
  if (
    (role !== 'system' && role !== 'user' && role !== 'assistant') ||
    typeof content !== 'string'
  ) {
    return undefined
  }
  return { role, content, ...(typeof ts === 'number' ? { ts } : {}) }
}

/** A `ContextStore` on any backend of the storage contract, `openSqliteStore`'s among them. */
export class PortContextStore implements ContextStore {
  readonly #storage: StorageBackend

  constructor(storage: StorageBackend) {
    this.#storage = storage
  }

  async load(sessionId: string): Promise<StoredMessage[]> {
    const messages: StoredMessage[] = []
    let cursor: string | undefined
    do {
      const page = (await this.#storage.call('session.read', {
        sessionId: legacyId(sessionId),
        limit: PAGE,
        ...(cursor ? { cursor } : {}),
      })) as ISessionPage
      for (const item of page.items) {
        const message = messageOf(item.json)
        if (message) {
          messages.push(message)
        }
      }
      cursor = page.next
    } while (cursor)
    return messages
  }

  async append(sessionId: string, message: StoredMessage): Promise<void> {
    await this.#storage.call('session.append', {
      sessionId: legacyId(sessionId),
      items: [{ ...message }],
    })
  }

  async replace(sessionId: string, messages: StoredMessage[]): Promise<void> {
    await this.#storage.call('session.replace', {
      sessionId: legacyId(sessionId),
      items: messages.map((m) => ({ ...m })),
    })
  }

  async clear(sessionId: string): Promise<void> {
    await this.#storage.call('session.delete', { sessionId: legacyId(sessionId) })
  }
}
