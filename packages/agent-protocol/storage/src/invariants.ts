// What must hold of a store whatever was done to it: checked by the runner on a full dump at the
// end of every scenario. These are the rules of the model (spec/model.schema.json) that no single
// row can show - between rows, between tables, between owners.
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { isDeepStrictEqual } from 'node:util'
import { compareCodePoints, legacyId, refId } from './contract.ts'
import { MODEL_SCHEMA_PATH } from './paths.ts'

type Row = Record<string, unknown>
export type Tables = Record<string, Row[]>

const rows = (t: Tables, name: string): Row[] => t[name] ?? []
const str = (r: Row, k: string): string => String(r[k])

const SYNCED = [
  'chats',
  'messages',
  'runs',
  'files',
  'skills',
  'lessons',
  'memory_facts',
  'kv',
] as const

const sameOrder = (name: string, list: Row[], key: (r: Row) => (string | number)[]): string[] => {
  for (let i = 1; i < list.length; i += 1) {
    const a = key(list[i - 1]!)
    const b = key(list[i]!)
    let c = 0
    for (let j = 0; j < a.length && c === 0; j += 1) {
      const x = a[j]!
      const y = b[j]!
      c =
        typeof x === 'number' && typeof y === 'number'
          ? x - y
          : compareCodePoints(String(x), String(y))
    }
    if (c >= 0)
      return [`${name}: rows ${i - 1} and ${i} are not in primary-key order or repeat a key`]
  }
  return []
}

// What a tombstone holds, by table: the fields of spec/model.schema.json that name an
// `x-tombstone`, with that value.
export const tombstoneValues = (): Record<string, Row> => {
  const model = JSON.parse(readFileSync(MODEL_SCHEMA_PATH, 'utf8')) as {
    $defs: Record<
      string,
      {
        'x-table'?: string
        'x-tables'?: string[]
        'x-synced'?: boolean
        properties?: Record<string, { 'x-tombstone'?: unknown }>
      }
    >
  }
  const out: Record<string, Row> = {}
  for (const def of Object.values(model.$defs)) {
    if (def['x-synced'] !== true) continue
    const values = Object.fromEntries(
      Object.entries(def.properties ?? {})
        .filter(([, p]) => 'x-tombstone' in p)
        .map(([name, p]) => [name, p['x-tombstone']]),
    )
    for (const table of def['x-tables'] ?? [def['x-table']!]) out[table] = values
  }
  return out
}

// A tombstone holds nothing of what was there. Not part of `checkInvariants`: a store written
// before this rule has tombstones that do (the frozen fixture is one) until it is scrubbed. The
// runner holds the final dump of every scenario to it.
export const checkTombstones = (t: Tables): string[] => {
  const out: string[] = []
  for (const [table, values] of Object.entries(tombstoneValues())) {
    for (const r of rows(t, table)) {
      if (r.deletedAt === null) continue
      for (const [field, value] of Object.entries(values)) {
        if (!isDeepStrictEqual(r[field], value)) {
          out.push(
            `${table} ${JSON.stringify(r.id ?? r.msgId ?? r.runId ?? r.path ?? r.key)}: a tombstone still holds ${field}`,
          )
        }
      }
    }
  }
  return out
}

export const checkInvariants = (t: Tables): string[] => {
  const out: string[] = []

  // Primary-key order.
  out.push(...sameOrder('chats', rows(t, 'chats'), (r) => [str(r, 'ownerId'), str(r, 'id')]))
  out.push(
    ...sameOrder('messages', rows(t, 'messages'), (r) => [
      str(r, 'ownerId'),
      str(r, 'chatId'),
      str(r, 'msgId'),
    ]),
  )
  out.push(
    ...sameOrder('session_messages', rows(t, 'session_messages'), (r) => [
      str(r, 'ownerId'),
      str(r, 'sessionId'),
      Number(r.seq),
    ]),
  )
  out.push(
    ...sameOrder('files', rows(t, 'files'), (r) => [
      str(r, 'ownerId'),
      str(r, 'ns'),
      str(r, 'path'),
    ]),
  )

  // The counter: every synced row has its own change_seq, none above the owner's counter.
  const counters = new Map<string, number>()
  for (const r of rows(t, 'owner_state')) counters.set(str(r, 'ownerId'), Number(r.changeSeq))
  const seen = new Map<string, string>()
  for (const table of SYNCED) {
    for (const r of rows(t, table)) {
      const owner = str(r, 'ownerId')
      const seq = Number(r.changeSeq)
      const at = `${table} ${JSON.stringify(Object.fromEntries(Object.entries(r).filter(([k]) => /^(id|chatId|msgId|runId|ns|path|key)$/.test(k))))}`
      const counter = counters.get(owner)
      if (counter === undefined) out.push(`${at}: owner ${owner} has no owner_state row`)
      else if (seq > counter)
        out.push(`${at}: change_seq ${seq} is above the owner's counter ${counter}`)
      const id = `${owner}#${seq}`
      const other = seen.get(id)
      if (other) out.push(`${at}: change_seq ${seq} of ${owner} is also on ${other}`)
      else seen.set(id, at)
      if (r.deletedAt !== null && Number(r.deletedAt) < 0) out.push(`${at}: deletedAt below 0`)
    }
  }

  // A session's context is 1..n.
  const bySession = new Map<string, number[]>()
  for (const r of rows(t, 'session_messages')) {
    const k = `${str(r, 'ownerId')}\u0000${str(r, 'sessionId')}`
    bySession.set(k, [...(bySession.get(k) ?? []), Number(r.seq)])
  }
  for (const [k, seqs] of bySession) {
    if (seqs.some((s, i) => s !== i + 1))
      out.push(`session_messages ${k.split('\u0000')[1]}: seq is not 1..n`)
  }

  // A run's journal is 1..n in arrival order, with one row per entry.
  const byRun = new Map<string, number[]>()
  for (const r of rows(t, 'run_journal')) {
    const k = `${str(r, 'ownerId')}\u0000${str(r, 'runId')}`
    byRun.set(k, [...(byRun.get(k) ?? []), Number(r.n)])
  }
  for (const [k, ns] of byRun) {
    const sorted = [...ns].sort((a, b) => a - b)
    if (new Set(ns).size !== ns.length || sorted.some((n, i) => n !== i + 1)) {
      out.push(`run_journal ${k.split('\u0000')[1]}: n is not 1..n without repeats`)
    }
  }

  // A file holds exactly one of inline / sha256, and says its size.
  for (const r of rows(t, 'files')) {
    const at = `files ${str(r, 'ns')}/${str(r, 'path')}`
    const inline = r.inline as string | null
    const sha = r.sha256 as string | null
    if ((inline === null) === (sha === null))
      out.push(`${at}: needs exactly one of inline and sha256`)
    if (inline !== null && Buffer.from(inline, 'base64').length !== Number(r.size)) {
      out.push(`${at}: size is not the inline bytes' length`)
    }
  }

  // A key an older store had is kept beside the encoding the row is keyed by.
  const keyOf: Record<string, string> = {
    chats: 'id',
    messages: 'msgId',
    runs: 'runId',
    files: 'path',
    skills: 'id',
    lessons: 'id',
    memory_facts: 'id',
    kv: 'key',
  }
  for (const [table, column] of Object.entries(keyOf)) {
    for (const r of rows(t, table)) {
      if (typeof r.legacyKey === 'string' && legacyId(r.legacyKey) !== r[column]) {
        out.push(`${table} ${JSON.stringify(r[column])}: legacyKey is not what this key encodes`)
      }
    }
  }

  // Bytes: a blob is its parts. A complete one has parts 0..k-1, as long as it says, that hash to
  // its name; a part belongs to a blob; the grace never starts before the blob did.
  const blobKeys = new Set(
    rows(t, 'blobs').map((r) => `${str(r, 'ownerId')}\u0000${str(r, 'sha256')}`),
  )
  const parts = new Map<string, Row[]>()
  for (const r of rows(t, 'blob_parts')) {
    const key = `${str(r, 'ownerId')}\u0000${str(r, 'sha256')}`
    if (!blobKeys.has(key))
      out.push(`blob_parts ${str(r, 'sha256')}: a part of a blob that is not there`)
    parts.set(key, [...(parts.get(key) ?? []), r])
  }
  for (const b of rows(t, 'blobs')) {
    const at = `blobs ${str(b, 'sha256')}`
    if (Number(b.lastTouched) < Number(b.createdAt))
      out.push(`${at}: lastTouched is before createdAt`)
    if (b.complete !== true) continue
    const list = [...(parts.get(`${str(b, 'ownerId')}\u0000${str(b, 'sha256')}`) ?? [])].sort(
      (x, y) => Number(x.idx) - Number(y.idx),
    )
    if (list.some((r, i) => Number(r.idx) !== i)) {
      out.push(`${at}: complete, but its parts are not 0..k-1`)
      continue
    }
    const bytes = Buffer.concat(list.map((r) => Buffer.from(str(r, 'data'), 'base64')))
    if (bytes.length !== Number(b.size))
      out.push(`${at}: complete, but its parts are ${bytes.length} bytes, not ${b.size}`)
    else if (createHash('sha256').update(bytes).digest('hex') !== b.sha256) {
      out.push(`${at}: complete, but its parts do not hash to its name`)
    }
  }

  // References: every one points at a complete blob and is held by a LIVE record; every live
  // holder of bytes has its reference.
  const blobs = new Map<string, Row>()
  for (const r of rows(t, 'blobs')) blobs.set(`${str(r, 'ownerId')}\u0000${str(r, 'sha256')}`, r)
  const live = {
    file: new Set<string>(),
    message: new Set<string>(),
  }
  const want = new Set<string>()
  for (const r of rows(t, 'files')) {
    if (r.deletedAt !== null) continue
    const id = `${str(r, 'ownerId')}\u0000${refId(str(r, 'ns'), str(r, 'path'))}`
    live.file.add(id)
    if (r.sha256 !== null)
      want.add(
        `${str(r, 'ownerId')}\u0000${str(r, 'sha256')}\u0000file\u0000${refId(str(r, 'ns'), str(r, 'path'))}`,
      )
  }
  const chatLive = new Set(
    rows(t, 'chats')
      .filter((r) => r.deletedAt === null)
      .map((r) => `${str(r, 'ownerId')}\u0000${str(r, 'id')}`),
  )
  for (const r of rows(t, 'messages')) {
    if (r.deletedAt !== null) continue
    if (!chatLive.has(`${str(r, 'ownerId')}\u0000${str(r, 'chatId')}`)) {
      out.push(`messages ${str(r, 'chatId')}/${str(r, 'msgId')}: live in a chat that is not`)
    }
    live.message.add(`${str(r, 'ownerId')}\u0000${refId(str(r, 'chatId'), str(r, 'msgId'))}`)
  }
  const have = new Set<string>()
  for (const r of rows(t, 'blob_refs')) {
    const owner = str(r, 'ownerId')
    const key = `${owner}\u0000${str(r, 'sha256')}\u0000${str(r, 'refKind')}\u0000${str(r, 'refId')}`
    have.add(key)
    const blob = blobs.get(`${owner}\u0000${str(r, 'sha256')}`)
    const at = `blob_refs ${str(r, 'refKind')} ${str(r, 'refId')}`
    if (!blob) out.push(`${at}: points at a blob that is not there`)
    else if (blob.complete !== true) out.push(`${at}: points at an incomplete blob`)
    const holders = r.refKind === 'file' ? live.file : live.message
    if (!holders.has(`${owner}\u0000${str(r, 'refId')}`)) out.push(`${at}: held by no live record`)
  }
  for (const k of want) {
    if (!have.has(k))
      out.push(`a live file has no reference: ${k.split('\u0000').slice(1).join(' ')}`)
  }

  return out
}
