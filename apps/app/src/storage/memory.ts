// The assistant's notes on the storage ports: what `FactsStore` (`memory/store.ts`) is over its own
// database, over `memory.*` of a backend. The checks, the caps and what a change answers are the
// old class's; only where the notes are read and written differs.
import { encodeStored, unplain } from '@dudko.dev/agent-store-indexeddb'
import type { Fact } from '../memory/facts.ts'
import { FactsStore, factsOf, type Plan } from '../memory/store.ts'
import { isFrozen } from '../state/other-tabs.ts'
import { HOST_NOTICES, tellStoreChange } from '../storage.ts'
import { keyOf, locked, readAllPages, turns, type PortBackend } from './ports.ts'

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

  private async stored(): Promise<Fact[]> {
    const rows = await readAllPages(this.backend, 'memory.list', {})
    return factsOf(rows.map((r) => unplain(r.json)))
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
   * One change at a time across the tabs (a Web Lock; without them, across this page): what is
   * stored is read, the change is checked against it and written.
   */
  protected override async change<T>(plan: Plan<T>): Promise<T> {
    if (isFrozen()) throw new Error('frozen')
    try {
      return await this.turn.write(() =>
        locked(`agent-store:${this.dbName ?? ''}:memory`, async () => {
          const stored = await this.stored()
          const { put = [], remove = [], result } = plan(stored)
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
          if (JSON.stringify(facts) !== JSON.stringify(this.list())) {
            this.publish(facts)
            const { namespace } = HOST_NOTICES.memory
            tellStoreChange(this.dbName, { kind: 'host', op: 'put', namespace })
          }
          return result
        }),
      )
    } catch (e) {
      // Part of a change of several notes may have been written.
      await this.reload()
      throw e
    }
  }
}
