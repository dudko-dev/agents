// The records of the ports: a session's context, runs and their journal, the file catalogue,
// skills / lessons / memory facts, and settings.
import type { StoreCore, Tx } from './core.ts'
import { prefixUpperBound, top, type KeyPart } from './keys.ts'
import { asInt, dec, deleteOp, enc, readOp, writeOp, type Op } from './op.ts'
import {
  base64ToBytes,
  bytesToBase64,
  ErrorCode,
  INLINE_MAX_BYTES,
  refId,
  StorageError,
  type StorageNotice,
} from './ports.ts'
import { table, type Row } from './tables.ts'

const live = (r: Row | null): boolean => r !== null && r.deleted_at == null

// skills, lessons and memory facts are one shape in three tables: (group, table, notice kind).
const GROUPS: [string, string, StorageNotice['kind']][] = [
  ['skills', 'skills', 'skills'],
  ['lessons', 'lessons', 'lessons'],
  ['memory', 'memory_facts', 'memory'],
]

/**
 * "Starts with `prefix`" as a range of the key that follows `base` (`>= prefix` and `< next`):
 * literal text, not a pattern (`%`, `_` and `\` are ordinary characters in a path), in code-point
 * order.
 */
const prefixRange = (base: KeyPart[], prefix: string): { lower: KeyPart[]; upper: KeyPart[] } => {
  if (prefix === '') return { lower: base, upper: [...base, top] }
  const upper = prefixUpperBound(prefix)
  return { lower: [...base, prefix], upper: [...base, upper ?? top] }
}

export const opsOfRecords = (c: StoreCore): Record<string, Op> => {
  const session = table('session_messages')
  const runs = table('runs')
  const journal = table('run_journal')
  const files = table('files')
  const blobs = table('blobs')
  const kv = table('kv')

  // ---- a session's context

  const sessionTop = async (tx: Tx, owner: string, sessionId: string): Promise<number> => {
    const last = await tx.first(session, {
      lower: [owner, sessionId],
      upper: [owner, sessionId, top],
      desc: true,
    })
    return (last?.seq as number | undefined) ?? 0
  }

  const sessionInsert = async (
    tx: Tx,
    owner: string,
    sessionId: string,
    seq: number,
    json: unknown,
  ) => {
    tx.tick()
    await tx.put(session, { owner_id: owner, session_id: sessionId, seq, json: enc(json) })
  }

  const sessionAppend: Op['run'] = async (tx, a, owner) => {
    const id: string = a.sessionId
    let seq = await sessionTop(tx, owner, id)
    for (const json of a.items as unknown[]) {
      seq += 1
      await sessionInsert(tx, owner, id, seq, json)
    }
    tx.notice({ kind: 'session', op: 'put', key: id })
    return { count: seq }
  }

  const sessionRead: Op['run'] = (tx, a, owner) => {
    const id: string = a.sessionId
    return c.page(tx, 'session.read', a, owner, {
      types: 'n',
      t: session,
      lower: [owner, id, asInt(a.fromSeq ?? 1)],
      upper: [owner, id, top],
      seek: (after) => [owner, id, after[0]!],
      item: (r) => ({ seq: r.seq, json: dec(r.json) }),
      keyOf: (r) => [r.seq],
    })
  }

  const sessionReplace: Op['run'] = async (tx, a, owner) => {
    const id: string = a.sessionId
    const have = await tx.count(session, { lower: [owner, id], upper: [owner, id, top] })
    tx.tick(have)
    await tx.delPrefix(session, [owner, id])
    let seq = 0
    for (const json of a.items as unknown[]) {
      seq += 1
      await sessionInsert(tx, owner, id, seq, json)
    }
    tx.notice({ kind: 'session', op: 'put', key: id })
    return { count: seq }
  }

  const sessionDelete: Op['run'] = async (tx, a, owner) => {
    const id: string = a.sessionId
    const n = await tx.count(session, { lower: [owner, id], upper: [owner, id, top] })
    tx.tick(n)
    await tx.delPrefix(session, [owner, id])
    tx.notice({ kind: 'session', op: 'delete', key: id })
    return { deleted: n }
  }

  // ---- runs

  const runOut = (r: Row) => ({
    runId: r.run_id,
    sessionId: r.session_id,
    status: r.status,
    resumable: r.resumable === 1,
    snapshot: dec(r.snapshot_json),
    legacyKey: r.legacy_key,
    changeSeq: r.change_seq,
    updatedAt: r.updated_at,
  })

  const runRow = (tx: Tx, owner: string, runId: string) => tx.get(runs, [owner, runId])

  const runSave: Op['run'] = async (tx, a, owner) => {
    const runId: string = a.runId
    const legacy = c.legacyOf((await runRow(tx, owner, runId))?.legacy_key, a, runId)
    const s = await c.stamp(tx, owner)
    tx.tick()
    await tx.put(runs, {
      owner_id: owner,
      run_id: runId,
      session_id: a.sessionId ?? null,
      status: a.status,
      resumable: a.resumable === true ? 1 : 0,
      snapshot_json: enc(a.snapshot),
      legacy_key: legacy,
      change_seq: s.seq,
      updated_at: s.at,
      deleted_at: null,
    })
    tx.notice({ kind: 'runs', op: 'put', key: runId })
    return { changeSeq: s.seq, updatedAt: s.at }
  }

  const runGet: Op['run'] = async (tx, a, owner) => {
    const r = await runRow(tx, owner, a.runId)
    return live(r) ? runOut(r!) : null
  }

  const runsListInterrupted: Op['run'] = (tx, a, owner) => {
    const sessionId = (a.sessionId ?? null) as string | null
    const base: KeyPart[] = sessionId === null ? [owner] : [owner, sessionId]
    return c.page(tx, 'runs.listInterrupted', a, owner, {
      types: 'ns',
      t: runs,
      // Newest first (the index keeps the time negated), live and resumable runs only.
      index: sessionId === null ? 'resumable' : 'bysession',
      lower: base,
      upper: [...base, top],
      seek: (after) => [...base, 0 - (after[0] as number), after[1]!],
      item: (r) => ({
        runId: r.run_id,
        sessionId: r.session_id,
        status: r.status,
        updatedAt: r.updated_at,
        changeSeq: r.change_seq,
      }),
      keyOf: (r) => [r.updated_at, r.run_id],
    })
  }

  const runDelete: Op['run'] = async (tx, a, owner) => {
    const runId: string = a.runId
    const prev = await runRow(tx, owner, runId)
    const entries = await tx.count(journal, { lower: [owner, runId], upper: [owner, runId, top] })
    tx.tick(entries)
    await tx.delPrefix(journal, [owner, runId])
    if (prev === null || prev.deleted_at != null) {
      if (entries > 0) tx.notice({ kind: 'runs', op: 'delete', key: runId })
      return { deleted: false }
    }
    await c.tombstone(tx, 'runs', [owner, runId], owner)
    tx.notice({ kind: 'runs', op: 'delete', key: runId })
    return { deleted: true }
  }

  const journalAppend: Op['run'] = async (tx, a, owner) => {
    const runId: string = a.runId
    const entryId: string = a.entryId
    const same = await tx.get(journal, [owner, runId, entryId])
    if (same !== null) return { n: same.n, added: false }
    const last = await tx.first(journal, {
      index: 'n',
      lower: [owner, runId],
      upper: [owner, runId, top],
      desc: true,
    })
    const n = ((last?.n as number | undefined) ?? 0) + 1
    tx.tick()
    await tx.put(journal, {
      owner_id: owner,
      run_id: runId,
      entry_id: entryId,
      n,
      json: enc(a.json),
    })
    return { n, added: true }
  }

  const journalRead: Op['run'] = (tx, a, owner) => {
    const runId: string = a.runId
    return c.page(tx, 'runs.journalRead', a, owner, {
      types: 'n',
      t: journal,
      index: 'n',
      lower: [owner, runId, asInt(a.fromN ?? 1)],
      upper: [owner, runId, top],
      seek: (after) => [owner, runId, after[0]!],
      item: (r) => ({ n: r.n, entryId: r.entry_id, json: dec(r.json) }),
      keyOf: (r) => [r.n],
    })
  }

  // ---- the file catalogue

  const fileHeader = (r: Row) => ({
    ns: r.ns,
    path: r.path,
    size: r.size,
    mime: r.mime,
    encoding: r.encoding,
    sha256: r.sha256,
    legacyKey: r.legacy_key,
    changeSeq: r.change_seq,
    updatedAt: r.updated_at,
  })

  const fileRow = (tx: Tx, owner: string, ns: string, path: string) =>
    tx.get(files, [owner, ns, path])

  const filePut: Op['run'] = async (tx, a, owner) => {
    const ns: string = a.ns
    const path: string = a.path
    const hasSha = a.sha256 != null
    const hasInline = a.inline != null
    if (hasSha === hasInline) {
      throw new StorageError(
        ErrorCode.invalidArgument,
        'exactly one of sha256 and inline is needed',
      )
    }
    let size: number
    let inline: Uint8Array | null = null
    if (hasInline) {
      inline = base64ToBytes(a.inline)
      if (inline === null) throw new StorageError(ErrorCode.invalidArgument, 'inline is not base64')
      if (inline.length > INLINE_MAX_BYTES) {
        throw new StorageError(
          ErrorCode.inlineTooLarge,
          `${inline.length} bytes inline, at most ${INLINE_MAX_BYTES}`,
        )
      }
      size = inline.length
    } else {
      const blob = await tx.get(blobs, [owner, a.sha256])
      if (blob === null || blob.complete !== 1) {
        throw new StorageError(ErrorCode.blobMissing, `no complete blob ${a.sha256}`)
      }
      size = blob.size
    }
    const legacy = c.legacyOf((await fileRow(tx, owner, ns, path))?.legacy_key, a, path)
    const s = await c.stamp(tx, owner)
    tx.tick()
    const row: Row = {
      owner_id: owner,
      ns,
      path,
      size,
      mime: a.mime ?? null,
      encoding: a.encoding ?? 'utf8',
      sha256: hasSha ? a.sha256 : null,
      inline,
      legacy_key: legacy,
      change_seq: s.seq,
      updated_at: s.at,
      deleted_at: null,
    }
    await tx.put(files, row)
    await c.setRefs(tx, owner, 'file', refId(ns, path), hasSha ? [a.sha256] : [])
    tx.notice({ kind: 'files', op: 'put', key: path, namespace: ns })
    return fileHeader(row)
  }

  const fileGet: Op['run'] = async (tx, a, owner) => {
    const r = await fileRow(tx, owner, a.ns, a.path)
    if (r === null || r.deleted_at != null) return null
    const inline = r.inline as Uint8Array | null
    return { ...fileHeader(r), inline: inline === null ? null : bytesToBase64(inline) }
  }

  const fileList: Op['run'] = (tx, a, owner) => {
    const ns: string = a.ns
    const range = prefixRange([owner, ns], a.prefix ?? '')
    return c.page(tx, 'files.list', a, owner, {
      types: 's',
      t: files,
      lower: range.lower,
      upper: range.upper,
      seek: (after) => [owner, ns, after[0]!],
      where: live,
      item: fileHeader,
      keyOf: (r) => [r.path],
    })
  }

  const fileDelete: Op['run'] = async (tx, a, owner) => {
    const ns: string = a.ns
    const path: string = a.path
    const prev = await fileRow(tx, owner, ns, path)
    if (prev === null || prev.deleted_at != null) return { deleted: false }
    await c.tombstone(tx, 'files', [owner, ns, path], owner)
    await c.dropRefs(tx, owner, 'file', refId(ns, path), prev.updated_at as number)
    tx.notice({ kind: 'files', op: 'delete', key: path, namespace: ns })
    return { deleted: true }
  }

  // ---- skills, lessons, memory facts

  const recordOut = (r: Row) => ({
    id: r.id,
    json: dec(r.json),
    legacyKey: r.legacy_key,
    changeSeq: r.change_seq,
    updatedAt: r.updated_at,
  })

  const group = ([name, tableName, kind]: (typeof GROUPS)[number]): Record<string, Op> => {
    const t = table(tableName)
    const rowOf = (tx: Tx, owner: string, id: string) => tx.get(t, [owner, id])
    return {
      [`${name}.get`]: readOp([tableName], async (tx, a, owner) => {
        const r = await rowOf(tx, owner, a.id)
        return live(r) ? recordOut(r!) : null
      }),
      [`${name}.list`]: readOp([tableName], (tx, a, owner) =>
        c.page(tx, `${name}.list`, a, owner, {
          types: 's',
          t,
          lower: [owner],
          upper: [owner, top],
          seek: (after) => [owner, after[0]!],
          where: live,
          item: recordOut,
          keyOf: (r) => [r.id],
        }),
      ),
      [`${name}.put`]: writeOp([tableName], async (tx, a, owner) => {
        const id: string = a.id
        const legacy = c.legacyOf((await rowOf(tx, owner, id))?.legacy_key, a, id)
        const s = await c.stamp(tx, owner)
        tx.tick()
        await tx.put(t, {
          owner_id: owner,
          id,
          json: enc(a.json),
          legacy_key: legacy,
          change_seq: s.seq,
          updated_at: s.at,
          deleted_at: null,
        })
        tx.notice({ kind, op: 'put', key: id })
        return { changeSeq: s.seq, updatedAt: s.at }
      }),
      [`${name}.delete`]: deleteOp([tableName], async (tx, a, owner) => {
        const id: string = a.id
        const prev = await rowOf(tx, owner, id)
        if (prev === null || prev.deleted_at != null) return { deleted: false }
        await c.tombstone(tx, tableName, [owner, id], owner)
        tx.notice({ kind, op: 'delete', key: id })
        return { deleted: true }
      }),
    }
  }

  // ---- settings

  const kvOut = (r: Row) => ({
    key: r.key,
    json: dec(r.json),
    legacyKey: r.legacy_key,
    changeSeq: r.change_seq,
    updatedAt: r.updated_at,
  })

  const kvRow = (tx: Tx, owner: string, ns: string, key: string) => tx.get(kv, [owner, ns, key])

  const kvPut: Op['run'] = async (tx, a, owner) => {
    const ns: string = a.ns
    const key: string = a.key
    const legacy = c.legacyOf((await kvRow(tx, owner, ns, key))?.legacy_key, a, key)
    const s = await c.stamp(tx, owner)
    tx.tick()
    await tx.put(kv, {
      owner_id: owner,
      ns,
      key,
      json: enc(a.json),
      legacy_key: legacy,
      change_seq: s.seq,
      updated_at: s.at,
      deleted_at: null,
    })
    tx.notice({ kind: 'kv', op: 'put', key, namespace: ns })
    return { changeSeq: s.seq, updatedAt: s.at }
  }

  const kvGet: Op['run'] = async (tx, a, owner) => {
    const r = await kvRow(tx, owner, a.ns, a.key)
    return live(r) ? kvOut(r!) : null
  }

  const kvList: Op['run'] = (tx, a, owner) => {
    const ns: string = a.ns
    const range = prefixRange([owner, ns], a.prefix ?? '')
    return c.page(tx, 'kv.list', a, owner, {
      types: 's',
      t: kv,
      lower: range.lower,
      upper: range.upper,
      seek: (after) => [owner, ns, after[0]!],
      where: live,
      item: kvOut,
      keyOf: (r) => [r.key],
    })
  }

  const kvDelete: Op['run'] = async (tx, a, owner) => {
    const ns: string = a.ns
    const key: string = a.key
    const prev = await kvRow(tx, owner, ns, key)
    if (prev === null || prev.deleted_at != null) return { deleted: false }
    await c.tombstone(tx, 'kv', [owner, ns, key], owner)
    tx.notice({ kind: 'kv', op: 'delete', key, namespace: ns })
    return { deleted: true }
  }

  const ops: Record<string, Op> = {
    'session.read': readOp(['session_messages'], sessionRead),
    'session.append': writeOp(['session_messages'], sessionAppend),
    'session.replace': writeOp(['session_messages'], sessionReplace),
    'session.delete': writeOp(['session_messages'], sessionDelete),
    'runs.get': readOp(['runs'], runGet),
    'runs.listInterrupted': readOp(['runs'], runsListInterrupted),
    'runs.journalRead': readOp(['run_journal'], journalRead),
    'runs.save': writeOp(['runs'], runSave),
    'runs.delete': deleteOp(['runs', 'run_journal'], runDelete),
    'runs.journalAppend': writeOp(['run_journal'], journalAppend),
    'files.get': readOp(['files'], fileGet),
    'files.list': readOp(['files'], fileList),
    'files.put': writeOp(['files', 'blobs', 'blob_parts', 'blob_refs'], filePut),
    'files.delete': deleteOp(['files', 'blobs', 'blob_parts', 'blob_refs'], fileDelete),
    'kv.get': readOp(['kv'], kvGet),
    'kv.list': readOp(['kv'], kvList),
    'kv.put': writeOp(['kv'], kvPut),
    'kv.delete': deleteOp(['kv'], kvDelete),
  }
  for (const g of GROUPS) Object.assign(ops, group(g))
  return ops
}
