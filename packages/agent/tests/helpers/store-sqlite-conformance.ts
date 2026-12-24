// The test hooks of the storage contract (`clock.*`, `conformance.*`) over the SQLite store: what
// the shared scenarios drive. Every other operation goes through the public store, so its queue,
// its copy of the arguments and its notices are what the scenarios exercise. Test code only.
import { StoreCore } from '../../src/store-sqlite/core.ts'
import { base64ToBytes, bytesToBase64, type StorageNotice } from '../../src/store-sqlite/ports.ts'
import { coreOptions, Store } from '../../src/store-sqlite/store.ts'
import { columns, TABLE_DEFS, type Col, type TableDef } from '../../src/store-sqlite/tables.ts'
import type { Value } from '../../src/store-sqlite/driver.ts'
import { requireArgs } from '../../src/store-sqlite/validate.ts'

type Json = Record<string, unknown>

export class ConformanceStore {
  readonly core: StoreCore
  readonly store: Store
  now = 0
  #notices: StorageNotice[] = []

  private constructor(core: StoreCore, store: Store) {
    this.core = core
    this.store = store
    store.onNotice((n) => this.#notices.push(n))
  }

  /**
   * A store at `path` whose clock starts at 0 and moves only by `clock.set` / `clock.advance`, as
   * the scenarios expect. A file of a newer release is kept in the refused state, so that
   * `conformance.load` can replace it.
   */
  static async open(path: string, busyTimeoutMs: number = 15_000): Promise<ConformanceStore> {
    const clock = { now: (): number => 0 }
    const { options } = coreOptions({ path, busyTimeoutMs, clock: () => clock.now() })
    const core = await StoreCore.open(path, options, true)
    const made = new ConformanceStore(
      core,
      new Store(core, { walTruncateMs: false, scrubAfterMs: false }),
    )
    clock.now = () => made.now
    return made
  }

  async call(op: string, args: Json = {}): Promise<unknown> {
    if (!op.startsWith('clock.') && !op.startsWith('conformance.')) {
      return this.store.call(op, args)
    }
    requireArgs(op, args)
    switch (op) {
      case 'clock.set':
        this.now = args.now as number
        return { now: this.now }
      case 'clock.advance':
        this.now += args.ms as number
        return { now: this.now }
      case 'conformance.crashAfter':
        this.core.crashAt = args.rows as number
        return {}
      case 'conformance.drainNotices': {
        const notices = this.#notices
        this.#notices = []
        return { notices }
      }
      case 'conformance.dump':
        return this.#dump(args.tables as string[] | undefined, args.owners as string[] | undefined)
      case 'conformance.load':
        this.#load(args.tables as Record<string, Json[] | undefined>)
        return {}
      default:
        throw new Error(`no such test hook: ${op}`)
    }
  }

  close(): Promise<void> {
    return this.store.close()
  }

  // A dump reads one snapshot: the rows and the files of the bytes agree.
  #dump(tables: string[] | undefined, owners: string[] | undefined): unknown {
    const { db } = this.core
    const out: Record<string, Json[]> = {}
    db.exec('BEGIN')
    try {
      for (const t of TABLE_DEFS) {
        if (tables !== undefined && !tables.includes(t.name)) continue
        out[t.name] = t.physical ? this.#rows(t, owners) : this.#parts(owners)
      }
    } finally {
      db.exec('COMMIT')
    }
    return { tables: out }
  }

  #rows(t: TableDef, owners: string[] | undefined): Json[] {
    const filtered = owners !== undefined && t.byOwner
    const where = filtered ? ` WHERE owner_id IN (${owners.map(() => '?').join(', ')})` : ''
    const order = t.order.map((c) => `${t.name}.${c}`).join(', ')
    const rows = this.core.db.all(
      `SELECT ${columns(t.name)} FROM ${t.name}${where} ORDER BY ${order}`,
      ...(filtered ? owners : []),
    )
    const read = (c: Col, v: Value): unknown => {
      if (v === null) return null
      if (c.type === 'json') return JSON.parse(v as string)
      if (c.type === 'boolean') return v === 1
      if (c.type === 'base64') return bytesToBase64(v as Uint8Array)
      return v
    }
    return rows.map((r) => Object.fromEntries(t.cols.map((c) => [c.key, read(c, r[c.sql]!)])))
  }

  #parts(owners: string[] | undefined): Json[] {
    const where =
      owners === undefined ? '' : ` WHERE owner_id IN (${owners.map(() => '?').join(', ')})`
    const blobs = this.core.db.all(
      'SELECT CAST(owner_id AS BLOB) AS owner_id, CAST(sha256 AS BLOB) AS sha256 FROM blobs' +
        `${where} ORDER BY blobs.owner_id, blobs.sha256`,
      ...(owners ?? []),
    )
    const out: Json[] = []
    for (const b of blobs) {
      const owner = b.owner_id as string
      const sha = b.sha256 as string
      for (const idx of this.core.blobs.partIndexes(owner, sha)) {
        const data = bytesToBase64(this.core.blobs.readPart(owner, sha, idx))
        out.push({ ownerId: owner, sha256: sha, idx, data })
      }
    }
    return out
  }

  // Loading is not opening: it writes whatever version the test loads, newer ones included.
  #load(tables: Record<string, Json[] | undefined>): void {
    const { core } = this
    const write = (c: Col, v: unknown): Value => {
      if ((v === null || v === undefined) && c.nullable) return null
      if (c.type === 'json') return JSON.stringify(v)
      if (c.type === 'boolean') return v === true ? 1 : 0
      if (c.type === 'base64') return base64ToBytes(v as string)
      return (v ?? null) as Value
    }
    core.inWriteTx((tx) => {
      for (const t of TABLE_DEFS) if (t.physical) core.db.run(`DELETE FROM ${t.name}`)
      core.blobs.deleteAll()
      for (const t of TABLE_DEFS) {
        for (const row of tables[t.name] ?? []) {
          if (!t.physical) {
            const bytes = base64ToBytes(row.data as string)!
            tx.afterRows.push(() =>
              core.blobs.writePart(
                row.ownerId as string,
                row.sha256 as string,
                row.idx as number,
                bytes,
              ),
            )
            continue
          }
          core.db.run(
            `INSERT OR REPLACE INTO ${t.name} (${t.cols.map((c) => c.sql).join(', ')}) ` +
              `VALUES (${t.cols.map(() => '?').join(', ')})`,
            ...t.cols.map((c) => write(c, row[c.key])),
          )
        }
      }
      // The version in the file header follows the one in `meta` (none loaded: none stamped), as
      // the migrator keeps the two.
      const v = core.db.get(
        "SELECT CAST(value AS BLOB) AS value FROM meta WHERE key = 'schema_version'",
      )
      const stamped = v === undefined ? 0 : Number.parseInt(String(v.value), 10) || 0
      core.db.exec(`PRAGMA user_version = ${stamped}`)
    }, false)
  }
}
