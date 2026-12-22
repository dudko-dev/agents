// The agent's transcript per session on the storage ports (`session.*`): the counterpart of the
// core's `IndexedDBStore` (`agent-web/src/memory/sessions.ts`), which keeps one record per session
// in a database of its own.
//
// What is the same: `load` answers the messages in the order they were stored; `append` adds one
// to the end in one transaction of the backend, so two appends made without waiting for each other
// land in the order they were made and none drops the other; `replace` is one transaction (the
// session is never seen half replaced); `clear` removes the session. Each tells the other tabs
// which session changed once the write COMMITTED (`dbName`, as the old store did).
//
// What is different is listed in the pull request: no `listSessions` (the ports have no listing
// of sessions, and nothing calls it); the messages are JSON.
import type { ContextStore, StoredMessage } from '@dudko.dev/agent-web'
import { PAGE, announce, asObject, jsonSafe, keyOf, type PortBackend } from './ports.ts'

export interface PortSessionStoreOptions {
  /**
   * The name the tabs share the store under (the core's change channel, `sessionLock`,
   * `watchSession`): `ContextStore.dbName`. Absent: nothing is announced and nothing is locked or
   * relayed across tabs - the store of one tab (or one that is told about changes another way).
   */
  dbName?: string
}

/** How many times a read of a session that kept being replaced is started over. */
const TRIES = 3

export class PortSessionStore implements ContextStore {
  readonly dbName?: string
  private readonly backend: PortBackend

  constructor(backend: PortBackend, options: PortSessionStoreOptions = {}) {
    this.backend = backend
    if (options.dbName !== undefined) this.dbName = options.dbName
  }

  /**
   * The whole transcript. A session of up to a page is one read of the backend (one
   * transaction); a longer one is read a page at a time, and the pages can be from different
   * moments: another tab's `replace` (a compaction) between two of them would give the first
   * half of the old transcript and the second half of the new. So after the last page the first one
   * is read again, and a first page that is not what it was means the session was replaced
   * meanwhile: the read starts over (an append does not matter - it only adds to the end).
   */
  async load(sessionId: string): Promise<StoredMessage[]> {
    const id = keyOf(sessionId).id
    for (let attempt = 0; attempt < TRIES; attempt += 1) {
      const first = await this.page(id, undefined)
      const items = [...first.items]
      let next = first.next
      while (next !== undefined) {
        const page = await this.page(id, next)
        items.push(...page.items)
        next = page.next
      }
      if (first.next === undefined) return items
      const again = await this.page(id, undefined)
      if (JSON.stringify(again.items) === JSON.stringify(first.items)) return items
    }
    throw new Error(`the session "${sessionId}" kept changing while it was read`)
  }

  private async page(
    sessionId: string,
    cursor: string | undefined,
  ): Promise<{ items: StoredMessage[]; next: string | undefined }> {
    const answer = asObject(
      await this.backend.call('session.read', {
        sessionId,
        limit: PAGE,
        ...(cursor === undefined ? {} : { cursor }),
      }),
    )
    const rows = Array.isArray(answer?.items) ? (answer.items as unknown[]) : []
    return {
      items: rows.map((row) => asObject(row)?.json as StoredMessage),
      next: typeof answer?.next === 'string' ? answer.next : undefined,
    }
  }

  async append(sessionId: string, message: StoredMessage): Promise<void> {
    await this.backend.call('session.append', {
      sessionId: keyOf(sessionId).id,
      items: [jsonSafe(message)],
    })
    announce(this.dbName, 'session', 'put', sessionId)
  }

  async replace(sessionId: string, messages: StoredMessage[]): Promise<void> {
    await this.backend.call('session.replace', {
      sessionId: keyOf(sessionId).id,
      items: messages.map((m) => jsonSafe(m)),
    })
    announce(this.dbName, 'session', 'put', sessionId)
  }

  async clear(sessionId: string): Promise<void> {
    await this.backend.call('session.delete', { sessionId: keyOf(sessionId).id })
    announce(this.dbName, 'session', 'delete', sessionId)
  }
}
