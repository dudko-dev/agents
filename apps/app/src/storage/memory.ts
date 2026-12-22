// The assistant's notes on the storage ports: what `FactsStore` (`memory/store.ts`) is over its own
// database, over `memory.*` of a backend. The checks, the caps and what a change answers are the
// old class's; only where the notes are read and written differs.
import { encodeStored, unplain } from '@dudko.dev/agent-store-indexeddb'
import type { Fact } from '../memory/facts.ts'
import { FactsStore, factsOf, type Plan } from '../memory/store.ts'
import { isFrozen } from '../state/other-tabs.ts'
import { HOST_NOTICES, tellStoreChange } from '../storage.ts'
import { keyOf, locked, readAllPages, turns, type PlainObject, type PortBackend } from './ports.ts'

/** A row's value - undefined where it cannot be decoded: no note, and no reason to lose the rest. */
const valueOf = (row: PlainObject): unknown => {
  try {
    return unplain(row.json)
  } catch {
    return undefined
  }
}

export interface PortFactsOptions {
  now?: () => number
  /**
   * The name the tabs share the store under: of the `memory` notices and of the lock a change is
   * made under. Without one no notice is sent.
   */
  dbName?: string
}

export class PortFactsStore extends FactsStore {
  private readonly backend: PortBackend
  private readonly dbName?: string
  private readonly turn = turns()

  constructor(backend: PortBackend, options: PortFactsOptions = {}) {
    super(options)
    this.backend = backend
    this.dbName = options.dbName
  }

  private rows(): Promise<PlainObject[]> {
    return readAllPages(this.backend, 'memory.list', {})
  }

  private async stored(): Promise<Fact[]> {
    return factsOf((await this.rows()).map(valueOf))
  }

  /** A read that fails leaves what is held, and the next `load` asks again. */
  override async reload(): Promise<void> {
    try {
      this.publish(await this.turn.read(() => this.stored()))
    } catch {
      this.loading = undefined
    }
  }

  /**
   * One change at a time across the tabs (a Web Lock; without them, across this page). `job`
   * answers the notes as they are now, and whether it wrote; it calls `writing` before it does.
   */
  private async alone<T>(
    job: (writing: () => void) => Promise<{ facts: Fact[]; wrote: boolean; result: T }>,
  ): Promise<T> {
    if (isFrozen()) throw new Error('frozen')
    let writing = false
    const tell = () => {
      const { namespace } = HOST_NOTICES.memory
      tellStoreChange(this.dbName, { kind: 'host', op: 'put', namespace })
    }
    try {
      return await this.turn.write(() =>
        locked(`agent-store:${this.dbName ?? ''}:memory`, async () => {
          const { facts, wrote, result } = await job(() => (writing = true))
          if (!this.getSnapshot().loaded || JSON.stringify(facts) !== JSON.stringify(this.list()))
            this.publish(facts)
          if (wrote) tell()
          return result
        }),
      )
    } catch (e) {
      // Part of a change of several notes may have been written: read again here and elsewhere.
      if (writing) tell()
      await this.reload()
      throw e
    }
  }

  /** What is stored is read, the change is checked against it and written. */
  protected override change<T>(plan: Plan<T>): Promise<T> {
    return this.alone(async (writing) => {
      const stored = await this.stored()
      const { put = [], remove = [], result } = plan(stored)
      if (put.length + remove.length > 0) writing()
      for (const id of remove) await this.backend.call('memory.delete', { id: keyOf(id).id })
      for (const fact of put) {
        await this.backend.call('memory.put', {
          ...keyOf(fact.id),
          json: await encodeStored(fact),
        })
      }
      const facts = [
        ...stored.filter((f) => !remove.includes(f.id) && !put.some((p) => p.id === f.id)),
        ...put,
      ].sort((a, b) => a.at - b.at)
      return { facts, wrote: put.length + remove.length > 0, result }
    })
  }

  /**
   * "Forget everything": every row, whether or not it reads as a note (one this version cannot
   * read, or one past the cap, would otherwise stay - and the latter come back). Answers how many
   * notes there were, as the old class does.
   */
  override clear(): Promise<number> {
    return this.alone(async (writing) => {
      const rows = await this.rows()
      if (rows.length > 0) writing()
      for (const row of rows) await this.backend.call('memory.delete', { id: row.id })
      return { facts: [], wrote: rows.length > 0, result: factsOf(rows.map(valueOf)).length }
    })
  }
}
