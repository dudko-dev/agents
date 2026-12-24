// The records of the ports: a session's context, runs and their journal, the file catalogue,
// skills / lessons / memory facts, and settings.
import type { Args, OpGroup, ReadOp, StoreCore, Tx, WriteOp } from './core.ts'
import { text, type Row, type Value } from './driver.ts'
import {
  ErrorCode,
  INLINE_MAX_BYTES,
  StorageError,
  base64ToBytes,
  bytesToBase64,
  refId,
  type StorageNotice,
} from './ports.ts'
import { columns } from './tables.ts'

const enc = (v: unknown): string => JSON.stringify(v)
const dec = (v: Value | undefined): unknown => (typeof v === 'string' ? JSON.parse(v) : null)

// skills, lessons and memory facts are one shape in three tables: [group, table, notice kind].
const GROUPS: readonly (readonly [string, string, StorageNotice['kind']])[] = [
  ['skills', 'skills', 'skills'],
  ['lessons', 'lessons', 'lessons'],
  ['memory', 'memory_facts', 'memory'],
]

/**
 * The smallest string above every string that starts with `prefix` (by code point), or null when
 * there is none (the prefix is all U+10FFFF).
 */
export const prefixUpperBound = (prefix: string): string | null => {
  const points = [...prefix].map((c) => c.codePointAt(0)!)
  while (points.length > 0) {
    let next = points.pop()! + 1
    if (next >= 0xd800 && next <= 0xdfff) next = 0xe000 // a surrogate is not a character
    if (next <= 0x10ffff) return String.fromCodePoint(...points, next)
  }
  return null
}

// "Starts with `prefix`" as a range of the key, not a LIKE: `%`, `_` and `\` are ordinary
// characters in a path, and a range reads the index.
const prefixRange = (column: string, prefix: string): { sql: string; params: string[] } => {
  if (prefix === '') return { sql: '', params: [] }
  const upper = prefixUpperBound(prefix)
  return upper === null
    ? { sql: ` AND ${column} >= ?`, params: [prefix] }
    : { sql: ` AND ${column} >= ? AND ${column} < ?`, params: [prefix, upper] }
}

export const recordOps = (core: StoreCore): OpGroup => {
  // ---- a session's context

  const top = (table: string, column: string, owner: string, id: string, max: string): number => {
    const r = core.db.get(
      `SELECT MAX(${max}) AS top FROM ${table} WHERE owner_id = ? AND ${column} = ?`,
      owner,
      id,
    )!
    return Number(r.top ?? 0)
  }

  const sessionCount = (owner: string, id: string): number =>
    Number(
      core.db.get(
        'SELECT COUNT(*) AS n FROM session_messages WHERE owner_id = ? AND session_id = ?',
        owner,
        id,
      )!.n,
    )

  const dropSession = (tx: Tx, owner: string, id: string): number => {
    const n = sessionCount(owner, id)
    tx.tick(n)
    core.db.run('DELETE FROM session_messages WHERE owner_id = ? AND session_id = ?', owner, id)
    return n
  }

  const insertSession = (
    tx: Tx,
    owner: string,
    id: string,
    after: number,
    items: unknown[],
  ): number => {
    let seq = after
    for (const json of items) {
      seq += 1
      tx.tick()
      core.db.run(
        'INSERT INTO session_messages (owner_id, session_id, seq, json) VALUES (?, ?, ?, ?)',
        owner,
        id,
        seq,
        enc(json),
      )
    }
    return seq
  }

  const sessionAppend = (tx: Tx, a: Args, owner: string): unknown => {
    const id = a.sessionId as string
    const last = top('session_messages', 'session_id', owner, id, 'seq')
    const count = insertSession(tx, owner, id, last, a.items as unknown[])
    tx.notice({ kind: 'session', op: 'put', key: id })
    return { count }
  }

  const sessionRead = (a: Args, owner: string): unknown =>
    core.page('session.read', a, owner, {
      table: 'session_messages',
      types: 'n',
      keys: ['seq'],
      select:
        `SELECT seq, ${text('json')} FROM session_messages ` +
        'WHERE owner_id = ? AND session_id = ? AND seq >= ?',
      params: [owner, a.sessionId as string, (a.fromSeq ?? 1) as number],
      item: (r) => ({ seq: r.seq, json: dec(r.json) }),
      keyOf: (r) => [r.seq as number],
    })

  const sessionReplace = (tx: Tx, a: Args, owner: string): unknown => {
    const id = a.sessionId as string
    dropSession(tx, owner, id)
    const count = insertSession(tx, owner, id, 0, a.items as unknown[])
    tx.notice({ kind: 'session', op: 'put', key: id })
    return { count }
  }

  const sessionDelete = (tx: Tx, a: Args, owner: string): unknown => {
    const id = a.sessionId as string
    const deleted = dropSession(tx, owner, id)
    tx.notice({ kind: 'session', op: 'delete', key: id })
    return { deleted }
  }

  // ---- runs

  const runOut = (r: Row): Record<string, unknown> => ({
    runId: r.run_id,
    sessionId: r.session_id,
    status: r.status,
    resumable: r.resumable === 1,
    snapshot: dec(r.snapshot_json),
    legacyKey: r.legacy_key,
    changeSeq: r.change_seq,
    updatedAt: r.updated_at,
  })

  const runRow = (owner: string, runId: string): Row | undefined =>
    core.row('runs', 'owner_id = ? AND run_id = ?', owner, runId)

  const runSave = (tx: Tx, a: Args, owner: string): unknown => {
    const runId = a.runId as string
    const legacy = core.legacyOf(runRow(owner, runId)?.legacy_key, a, runId)
    const s = core.stamp(owner)
    tx.tick()
    core.db.run(
      'INSERT OR REPLACE INTO runs (owner_id, run_id, session_id, status, resumable, ' +
        'snapshot_json, legacy_key, change_seq, updated_at, deleted_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
      owner,
      runId,
      (a.sessionId ?? null) as string | null,
      a.status as string,
      a.resumable === true ? 1 : 0,
      enc(a.snapshot),
      legacy,
      s.seq,
      s.at,
    )
    tx.notice({ kind: 'runs', op: 'put', key: runId })
    return { changeSeq: s.seq, updatedAt: s.at }
  }

  const runGet = (a: Args, owner: string): unknown => {
    const r = runRow(owner, a.runId as string)
    return r !== undefined && r.deleted_at === null ? runOut(r) : null
  }

  const runsListInterrupted = (a: Args, owner: string): unknown => {
    const session = a.sessionId as string | undefined
    return core.page('runs.listInterrupted', a, owner, {
      table: 'runs',
      types: 'ns',
      keys: ['updated_at', 'run_id'],
      desc: [true, false],
      select:
        `SELECT ${text('run_id')}, ${text('session_id')}, ${text('status')}, updated_at, ` +
        'change_seq FROM runs WHERE owner_id = ? AND deleted_at IS NULL AND resumable = 1' +
        (session === undefined ? '' : ' AND session_id = ?'),
      params: [owner, ...(session === undefined ? [] : [session])],
      item: (r) => ({
        runId: r.run_id,
        sessionId: r.session_id,
        status: r.status,
        updatedAt: r.updated_at,
        changeSeq: r.change_seq,
      }),
      keyOf: (r) => [r.updated_at as number, r.run_id as string],
    })
  }

  const runDelete = (tx: Tx, a: Args, owner: string): unknown => {
    const runId = a.runId as string
    const prev = runRow(owner, runId)
    const journal = Number(
      core.db.get(
        'SELECT COUNT(*) AS n FROM run_journal WHERE owner_id = ? AND run_id = ?',
        owner,
        runId,
      )!.n,
    )
    tx.tick(journal)
    core.db.run('DELETE FROM run_journal WHERE owner_id = ? AND run_id = ?', owner, runId)
    if (prev === undefined || prev.deleted_at !== null) {
      if (journal > 0) tx.notice({ kind: 'runs', op: 'delete', key: runId })
      return { deleted: false }
    }
    core.tombstone(tx, 'runs', 'owner_id = ? AND run_id = ?', [owner, runId], owner)
    tx.notice({ kind: 'runs', op: 'delete', key: runId })
    return { deleted: true }
  }

  const journalAppend = (tx: Tx, a: Args, owner: string): unknown => {
    const runId = a.runId as string
    const entryId = a.entryId as string
    const same = core.db.get(
      'SELECT n FROM run_journal WHERE owner_id = ? AND run_id = ? AND entry_id = ?',
      owner,
      runId,
      entryId,
    )
    if (same !== undefined) return { n: same.n, added: false }
    const n = top('run_journal', 'run_id', owner, runId, 'n') + 1
    tx.tick()
    core.db.run(
      'INSERT INTO run_journal (owner_id, run_id, entry_id, n, json) VALUES (?, ?, ?, ?, ?)',
      owner,
      runId,
      entryId,
      n,
      enc(a.json),
    )
    return { n, added: true }
  }

  const journalRead = (a: Args, owner: string): unknown =>
    core.page('runs.journalRead', a, owner, {
      table: 'run_journal',
      types: 'n',
      keys: ['n'],
      select:
        `SELECT n, ${text('entry_id')}, ${text('json')} FROM run_journal ` +
        'WHERE owner_id = ? AND run_id = ? AND n >= ?',
      params: [owner, a.runId as string, (a.fromN ?? 1) as number],
      item: (r) => ({ n: r.n, entryId: r.entry_id, json: dec(r.json) }),
      keyOf: (r) => [r.n as number],
    })

  // ---- the file catalogue

  const fileHeader = (r: Row): Record<string, unknown> => ({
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

  const fileRow = (owner: string, ns: string, path: string): Row | undefined =>
    core.row('files', 'owner_id = ? AND ns = ? AND path = ?', owner, ns, path)

  const filePut = (tx: Tx, a: Args, owner: string): unknown => {
    const ns = a.ns as string
    const path = a.path as string
    const hasSha = a.sha256 !== undefined && a.sha256 !== null
    const hasInline = a.inline !== undefined && a.inline !== null
    if (hasSha === hasInline) {
      throw new StorageError(
        ErrorCode.invalidArgument,
        'exactly one of sha256 and inline is needed',
      )
    }
    let size: number
    let inline: Uint8Array | null = null
    if (hasInline) {
      inline = base64ToBytes(a.inline as string)
      if (inline === null) {
        throw new StorageError(ErrorCode.invalidArgument, 'inline is not base64')
      }
      if (inline.length > INLINE_MAX_BYTES) {
        throw new StorageError(
          ErrorCode.inlineTooLarge,
          `${inline.length} bytes inline, at most ${INLINE_MAX_BYTES}`,
        )
      }
      size = inline.length
    } else {
      const blob = core.db.get(
        'SELECT size FROM blobs WHERE owner_id = ? AND sha256 = ? AND complete = 1',
        owner,
        a.sha256 as string,
      )
      if (blob === undefined) {
        throw new StorageError(ErrorCode.blobMissing, `no complete blob ${String(a.sha256)}`)
      }
      size = Number(blob.size)
    }
    const legacy = core.legacyOf(fileRow(owner, ns, path)?.legacy_key, a, path)
    const s = core.stamp(owner)
    tx.tick()
    core.db.run(
      'INSERT OR REPLACE INTO files (owner_id, ns, path, size, mime, encoding, sha256, inline, ' +
        'legacy_key, change_seq, updated_at, deleted_at) ' +
        'VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)',
      owner,
      ns,
      path,
      size,
      (a.mime ?? null) as string | null,
      (a.encoding ?? 'utf8') as string,
      hasSha ? (a.sha256 as string) : null,
      inline,
      legacy,
      s.seq,
      s.at,
    )
    core.setRefs(tx, owner, 'file', refId(ns, path), hasSha ? [a.sha256 as string] : [])
    tx.notice({ kind: 'files', op: 'put', key: path, namespace: ns })
    return fileHeader(fileRow(owner, ns, path)!)
  }

  const fileGet = (a: Args, owner: string): unknown => {
    const r = fileRow(owner, a.ns as string, a.path as string)
    if (r === undefined || r.deleted_at !== null) return null
    return {
      ...fileHeader(r),
      inline: r.inline === null ? null : bytesToBase64(r.inline as Uint8Array),
    }
  }

  const fileList = (a: Args, owner: string): unknown => {
    const range = prefixRange('files.path', (a.prefix ?? '') as string)
    return core.page('files.list', a, owner, {
      table: 'files',
      types: 's',
      keys: ['path'],
      select:
        `SELECT ${columns('files')} FROM files WHERE owner_id = ? AND ns = ? ` +
        `AND deleted_at IS NULL${range.sql}`,
      params: [owner, a.ns as string, ...range.params],
      item: fileHeader,
      keyOf: (r) => [r.path as string],
    })
  }

  const fileDelete = (tx: Tx, a: Args, owner: string): unknown => {
    const ns = a.ns as string
    const path = a.path as string
    const prev = fileRow(owner, ns, path)
    if (prev === undefined || prev.deleted_at !== null) return { deleted: false }
    core.tombstone(tx, 'files', 'owner_id = ? AND ns = ? AND path = ?', [owner, ns, path], owner)
    core.dropRefs(tx, owner, 'file', refId(ns, path))
    tx.notice({ kind: 'files', op: 'delete', key: path, namespace: ns })
    return { deleted: true }
  }

  // ---- skills, lessons, memory facts

  const recordOut = (r: Row): Record<string, unknown> => ({
    id: r.id,
    json: dec(r.json),
    legacyKey: r.legacy_key,
    changeSeq: r.change_seq,
    updatedAt: r.updated_at,
  })

  const recordRow = (table: string, owner: string, id: string): Row | undefined =>
    core.row(table, 'owner_id = ? AND id = ?', owner, id)

  const recordReads: Record<string, ReadOp> = {}
  const recordWrites: Record<string, WriteOp> = {}
  for (const [group, table, kind] of GROUPS) {
    recordWrites[`${group}.put`] = (tx, a, owner) => {
      const id = a.id as string
      const legacy = core.legacyOf(recordRow(table, owner, id)?.legacy_key, a, id)
      const s = core.stamp(owner)
      tx.tick()
      core.db.run(
        `INSERT OR REPLACE INTO ${table} (owner_id, id, json, legacy_key, change_seq, ` +
          'updated_at, deleted_at) VALUES (?, ?, ?, ?, ?, ?, NULL)',
        owner,
        id,
        enc(a.json),
        legacy,
        s.seq,
        s.at,
      )
      tx.notice({ kind, op: 'put', key: id })
      return { changeSeq: s.seq, updatedAt: s.at }
    }
    recordReads[`${group}.get`] = (a, owner) => {
      const r = recordRow(table, owner, a.id as string)
      return r !== undefined && r.deleted_at === null ? recordOut(r) : null
    }
    recordReads[`${group}.list`] = (a, owner) =>
      core.page(`${group}.list`, a, owner, {
        table,
        types: 's',
        keys: ['id'],
        select: `SELECT ${columns(table)} FROM ${table} WHERE owner_id = ? AND deleted_at IS NULL`,
        params: [owner],
        item: recordOut,
        keyOf: (r) => [r.id as string],
      })
    recordWrites[`${group}.delete`] = (tx, a, owner) => {
      const id = a.id as string
      const prev = recordRow(table, owner, id)
      if (prev === undefined || prev.deleted_at !== null) return { deleted: false }
      core.tombstone(
        tx,
        table as 'skills' | 'lessons' | 'memory_facts',
        'owner_id = ? AND id = ?',
        [owner, id],
        owner,
      )
      tx.notice({ kind, op: 'delete', key: id })
      return { deleted: true }
    }
  }

  // ---- settings

  const kvOut = (r: Row): Record<string, unknown> => ({
    key: r.key,
    json: dec(r.json),
    legacyKey: r.legacy_key,
    changeSeq: r.change_seq,
    updatedAt: r.updated_at,
  })

  const kvRow = (owner: string, ns: string, key: string): Row | undefined =>
    core.row('kv', 'owner_id = ? AND ns = ? AND key = ?', owner, ns, key)

  const kvPut = (tx: Tx, a: Args, owner: string): unknown => {
    const ns = a.ns as string
    const key = a.key as string
    const legacy = core.legacyOf(kvRow(owner, ns, key)?.legacy_key, a, key)
    const s = core.stamp(owner)
    tx.tick()
    core.db.run(
      'INSERT OR REPLACE INTO kv (owner_id, ns, key, json, legacy_key, change_seq, updated_at, ' +
        'deleted_at) VALUES (?, ?, ?, ?, ?, ?, ?, NULL)',
      owner,
      ns,
      key,
      enc(a.json),
      legacy,
      s.seq,
      s.at,
    )
    tx.notice({ kind: 'kv', op: 'put', key, namespace: ns })
    return { changeSeq: s.seq, updatedAt: s.at }
  }

  const kvGet = (a: Args, owner: string): unknown => {
    const r = kvRow(owner, a.ns as string, a.key as string)
    return r !== undefined && r.deleted_at === null ? kvOut(r) : null
  }

  const kvList = (a: Args, owner: string): unknown => {
    const range = prefixRange('kv.key', (a.prefix ?? '') as string)
    return core.page('kv.list', a, owner, {
      table: 'kv',
      types: 's',
      keys: ['key'],
      select:
        `SELECT ${columns('kv')} FROM kv WHERE owner_id = ? AND ns = ? ` +
        `AND deleted_at IS NULL${range.sql}`,
      params: [owner, a.ns as string, ...range.params],
      item: kvOut,
      keyOf: (r) => [r.key as string],
    })
  }

  const kvDelete = (tx: Tx, a: Args, owner: string): unknown => {
    const ns = a.ns as string
    const key = a.key as string
    const prev = kvRow(owner, ns, key)
    if (prev === undefined || prev.deleted_at !== null) return { deleted: false }
    core.tombstone(tx, 'kv', 'owner_id = ? AND ns = ? AND key = ?', [owner, ns, key], owner)
    tx.notice({ kind: 'kv', op: 'delete', key, namespace: ns })
    return { deleted: true }
  }

  return {
    reads: {
      'session.read': sessionRead,
      'runs.get': runGet,
      'runs.listInterrupted': runsListInterrupted,
      'runs.journalRead': journalRead,
      'files.get': fileGet,
      'files.list': fileList,
      'kv.get': kvGet,
      'kv.list': kvList,
      ...recordReads,
    },
    writes: {
      'session.append': sessionAppend,
      'session.replace': sessionReplace,
      'session.delete': sessionDelete,
      'runs.save': runSave,
      'runs.delete': runDelete,
      'runs.journalAppend': journalAppend,
      'files.put': filePut,
      'files.delete': fileDelete,
      'kv.put': kvPut,
      'kv.delete': kvDelete,
      ...recordWrites,
    },
  }
}
