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
// of sessions, and nothing calls it); a transcript longer than a page is read twice.
import { encodeStored, unplain } from '@dudko.dev/agent-store-indexeddb'
import type { ContextStore, StoredMessage } from '@dudko.dev/agent-web'
import { PAGE, announce, asObject, inOrder, keyOf, type PortBackend } from './ports.ts'

export interface PortSessionStoreOptions {
  /**
   * The name the tabs share the store under (the core's change channel, `sessionLock`,
   * `watchSession`): `ContextStore.dbName`. Absent: nothing is announced and nothing is locked or
   * relayed across tabs - the store of one tab (or one that is told about changes another way).
   */
  dbName?: string
}

/** How many times a long transcript that kept changing is read again before the read fails. */
const TRIES = 3

/** Whether `rows` begins with every one of `head`: nothing of what was read has changed. */
const startsWith = (rows: unknown[], head: unknown[]): boolean =>
  head.length <= rows.length && head.every((x, i) => JSON.stringify(rows[i]) === JSON.stringify(x))

export class PortSessionStore implements ContextStore {
  readonly dbName?: string
  private readonly backend: PortBackend
  private readonly turn = inOrder()

  constructor(backend: PortBackend, options: PortSessionStoreOptions = {}) {
    this.backend = backend
    if (options.dbName !== undefined) this.dbName = options.dbName
  }

  /**
   * The whole transcript. A session of up to a page is one read of the backend (one
   * transaction); a longer one is read a page at a time, and the pages can be from different
   * moments: another tab's `replace` (a compaction) between two of them would give a mix of the old
   * transcript and the new, and it can change any of the pages. So a long one is read again, whole,
   * until what was read is still the beginning of what is there (an append does not matter - it
   * only adds to the end); after a few tries the read fails ("kept changing while it was read")
   * rather than hand out a transcript that never was.
   */
  load(sessionId: string): Promise<StoredMessage[]> {
    return this.turn(async () => {
      const id = keyOf(sessionId).id
      let seen = await this.readAll(id)
      for (let attempt = 0; seen.pages > 1; attempt += 1) {
        if (attempt === TRIES) {
          throw new Error(`the session "${sessionId}" kept changing while it was read`)
        }
        const again = await this.readAll(id)
        if (startsWith(again.items, seen.items)) break
        seen = again
      }
      return seen.items.map((json) => unplain(json) as StoredMessage)
    })
  }

  private async readAll(sessionId: string): Promise<{ items: unknown[]; pages: number }> {
    const items: unknown[] = []
    let pages = 0
    let cursor: string | undefined
    do {
      const answer = asObject(
        await this.backend.call('session.read', {
          sessionId,
          limit: PAGE,
          ...(cursor === undefined ? {} : { cursor }),
        }),
      )
      const rows = Array.isArray(answer?.items) ? (answer.items as unknown[]) : []
      for (const row of rows) items.push(asObject(row)?.json)
      cursor = typeof answer?.next === 'string' ? answer.next : undefined
      pages += 1
    } while (cursor !== undefined)
    return { items, pages }
  }

  append(sessionId: string, message: StoredMessage): Promise<void> {
    // Taken now, as a put takes it; a message a put would refuse fails the call.
    const item = encodeStored(message)
    item.catch(() => undefined)
    return this.turn(async () => {
      await this.backend.call('session.append', {
        sessionId: keyOf(sessionId).id,
        items: [await item],
      })
      announce(this.dbName, 'session', 'put', sessionId)
    })
  }

  replace(sessionId: string, messages: StoredMessage[]): Promise<void> {
    const items = encodeStored(messages)
    items.catch(() => undefined)
    return this.turn(async () => {
      await this.backend.call('session.replace', {
        sessionId: keyOf(sessionId).id,
        items: await items,
      })
      announce(this.dbName, 'session', 'put', sessionId)
    })
  }

  clear(sessionId: string): Promise<void> {
    return this.turn(async () => {
      await this.backend.call('session.delete', { sessionId: keyOf(sessionId).id })
      announce(this.dbName, 'session', 'delete', sessionId)
    })
  }
}
