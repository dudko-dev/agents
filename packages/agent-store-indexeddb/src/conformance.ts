// The store under the contract's shared scenarios: the engine with a clock the test moves, and the
// test hooks of `spec/ports.json` (`clock.*`, `conformance.*`). Not for an app: a production store
// has no such operations.
import { StoreCore, type Tx } from './core.ts'
import { deleteDatabase } from './idb.ts'
import { top } from './keys.ts'
import type { Args } from './op.ts'
import { bytesToBase64, type StorageNotice } from './ports.ts'
import { rowFromModel, rowToModel, table, tableDefs, type Row } from './tables.ts'
import { requireArgs } from './validate.ts'

export { PACKAGE_VERSION } from './version.ts'

const ALL = tableDefs.map((t) => t.name)

const noticeJson = (n: StorageNotice): StorageNotice => {
  const o: StorageNotice = { kind: n.kind, op: n.op }
  if (n.key !== undefined) o.key = n.key
  if (n.namespace !== undefined) o.namespace = n.namespace
  return o
}

export class ConformanceStore {
  readonly #core: StoreCore
  readonly #time: { now: number }

  private constructor(core: StoreCore, time: { now: number }) {
    this.#core = core
    this.#time = time
  }

  /**
   * Opens a store in the database `name` whose clock starts at 0 and moves only by `clock.set` and
   * `clock.advance`, as the scenarios expect. `fresh` deletes the database first.
   */
  static async open(name: string, fresh = true): Promise<ConformanceStore> {
    if (fresh) await deleteDatabase(name)
    const time = { now: 0 }
    const core = await StoreCore.openForConformance(name, {
      clock: () => time.now,
      recordNotices: true,
    })
    return new ConformanceStore(core, time)
  }

  /** The engine, for tests that look inside. */
  get core(): StoreCore {
    return this.#core
  }

  async call(op: string, args: Args): Promise<unknown> {
    requireArgs(StoreCore.validator, op, args)
    switch (op) {
      case 'clock.set':
        this.#time.now = args.now
        return { now: this.#time.now }
      case 'clock.advance':
        this.#time.now += args.ms
        return { now: this.#time.now }
      case 'conformance.crashAfter':
        this.#core.crashAt = args.rows
        return {}
      case 'conformance.drainNotices': {
        const out = this.#core.notices.map(noticeJson)
        this.#core.notices.length = 0
        return { notices: out }
      }
      case 'conformance.dump':
        return this.#dump(args)
      case 'conformance.load':
        await this.#load(args.tables)
        return {}
    }
    return this.#core.call(op, args)
  }

  close(): Promise<void> {
    return this.#core.close()
  }

  // ---- dump

  #dump(a: Args): Promise<unknown> {
    const wanted = a.tables == null ? null : new Set<string>(a.tables)
    const owners = a.owners == null ? null : new Set<string>(a.owners)
    // A dump reads one snapshot: every table in one transaction.
    return this.#core.inTx(ALL, async (tx) => {
      const out: Record<string, unknown[]> = {}
      for (const t of tableDefs) {
        if (wanted !== null && !wanted.has(t.name)) continue
        const rows = await tx.scan(t, { lower: [], upper: [top] })
        out[t.name] = rows
          .filter((r) => owners === null || !t.byOwner || owners.has(r.owner_id))
          .map((r) => rowToModel(t, r))
      }
      return { tables: out }
    })
  }

  // ---- load

  #load(tables: Record<string, unknown[] | undefined>): Promise<void> {
    // Loading is not opening: it writes whatever version the test loads, newer ones included.
    return this.#core.inTx(
      ALL,
      async (tx: Tx) => {
        // What is loaded may carry any counters.
        tx.committed.push(() => this.#core.counts.clear())
        for (const t of tableDefs) await tx.clear(t)
        // The lengths of the parts of each blob, from the parts loaded: the manifest of a complete
        // blob (only a set 0..n-1 with no gap has one).
        const partLens = new Map<string, Map<number, number>>()
        const blobKey = (r: Row): string => JSON.stringify([r.owner_id, r.sha256])
        for (const t of tableDefs) {
          const rows = tables[t.name]
          if (!rows) continue
          for (const raw of rows) {
            const row = rowFromModel(t, raw as Record<string, unknown>)
            if (t.name === 'blob_parts') {
              const key = blobKey(row)
              if (!partLens.has(key)) partLens.set(key, new Map())
              partLens.get(key)!.set(row.idx, (row.data as Uint8Array).length)
            }
            await tx.put(t, row)
          }
        }
        const blobs = table('blobs')
        for (const raw of tables.blobs ?? []) {
          const row = rowFromModel(blobs, raw as Record<string, unknown>)
          if (row.complete !== 1) continue
          const lens = manifest(partLens.get(blobKey(row)) ?? new Map())
          if (lens === null) continue
          row._lens = JSON.stringify(lens)
          await tx.put(blobs, row)
        }
      },
      { write: true, checkSchema: false },
    )
  }
}

const manifest = (lens: Map<number, number>): number[] | null => {
  const out: number[] = []
  for (let i = 0; i < lens.size; i += 1) {
    const n = lens.get(i)
    if (n === undefined) return null
    out.push(n)
  }
  return out
}

// A base64 helper the harness page uses to describe bytes; re-exported so a test needs no second
// import path.
export { bytesToBase64 }
