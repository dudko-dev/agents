// The app's stores on the ports (`apps/app/src/storage`) beside the core's own stores they stand
// for, in one page, for the differential tests (`e2e/adapters-*.spec.ts`): the same calls go to the
// old class and to the port-backed one, and what each answers - values, errors, the order, the
// change notices other tabs hear - is compared.
//
// Test-only: bundled by `scripts/build-pages.mjs` to `build/adapters.js` (`globalThis.__ad`), never
// shipped, not type-checked by the package's `tsc` (it compiles other packages' sources, which have
// their own settings).
import { ChatHistoryStore, chatTitle } from '../../../agent-web-ui/src/chat-history.ts'
import { IndexedDBRunStore } from '../../../agent-web/src/memory/runs.ts'
import { IndexedDBStore } from '../../../agent-web/src/memory/sessions.ts'
import { parseSkillMarkdown } from '../../../agent-web/src/skills.ts'
import { onStorageChange } from '../../../agent-web/src/sync/notices.ts'
import { VirtualFileSystem } from '../../../agent-web/src/files/vfs.ts'
import { VfsSkillStore } from '../../../agent-web/src/learning.ts'
import { IndexedDbStorage } from '../../src/index.ts'
import { ConformanceStore } from '../../src/conformance.ts'
import { moveFromIdb } from '../../src/move/index.ts'
import { PortChatHistory } from '../../../../apps/app/src/storage/chats.ts'
import { Workspace } from '../../../../apps/app/src/files/workspace.ts'
import { LessonsStore } from '../../../../apps/app/src/memory/lesson-store.ts'
import { SkillsStore } from '../../../../apps/app/src/skills/store.ts'
import * as oldClips from '../../../../apps/app/src/voice-clone/clips.ts'
import { PortVfsStore } from '../../../../apps/app/src/storage/files.ts'
import { PortLessonFiles, PortSkillFiles } from '../../../../apps/app/src/storage/notebook.ts'
import { portClips } from '../../../../apps/app/src/storage/voices.ts'
import { PortRunStore } from '../../../../apps/app/src/storage/runs.ts'
import { PortSessionStore } from '../../../../apps/app/src/storage/sessions.ts'
import { IdbKnowledgeStore } from '../../../../apps/app/src/knowledge/db.ts'
import { dropKnowledgeVectors } from '../../../../apps/app/src/knowledge/drop.ts'
import { KnowledgeEngine } from '../../../../apps/app/src/knowledge/engine.ts'
import { PortKnowledgeStore, forgetVectors } from '../../../../apps/app/src/storage/vectors.ts'
import { FactsStore } from '../../../../apps/app/src/memory/store.ts'
import { MEMORY_LIMITS } from '../../../../apps/app/src/memory/facts.ts'
import * as oldModels from '../../../../apps/app/src/state/models-db.ts'
import * as oldSettings from '../../../../apps/app/src/state/settings.ts'
import { PortFactsStore } from '../../../../apps/app/src/storage/memory.ts'
import { portModels } from '../../../../apps/app/src/storage/models.ts'
import { PortSettings } from '../../../../apps/app/src/storage/settings.ts'

export {
  ChatHistoryStore,
  IndexedDBRunStore,
  IndexedDBStore,
  IndexedDbStorage,
  PortChatHistory,
  PortRunStore,
  PortSessionStore,
}
export { moveFromIdb, parseSkillMarkdown }
export { LessonsStore, PortVfsStore, PortLessonFiles, PortSkillFiles, SkillsStore, VfsSkillStore }
export { VirtualFileSystem, Workspace, oldClips, portClips }
export { IdbKnowledgeStore, KnowledgeEngine, PortKnowledgeStore }
/** The store with its whole contents readable (`conformance.dump`). */
export { ConformanceStore }
export { dropKnowledgeVectors, forgetVectors }
export {
  FactsStore,
  MEMORY_LIMITS,
  PortFactsStore,
  PortSettings,
  oldModels,
  oldSettings,
  portModels,
}

/** What a call answered, or the name of what it threw: both sides' answers are compared as data. */
export const outcome = async (f: () => unknown): Promise<unknown> => {
  try {
    const value = await f()
    // JSON: what survives it is what both stores are held to (a clone keeps an `undefined` field).
    return { ok: value === undefined ? null : JSON.parse(JSON.stringify(value)) }
  } catch (e) {
    const code = (e as { code?: unknown }).code
    return { error: typeof code === 'string' ? code : ((e as Error)?.name ?? 'Error') }
  }
}

/**
 * A backend behind a real `MessagePort`, as a host that keeps its store in a worker has it: the
 * arguments are cloned there and the answer is cloned back.
 */
export const behindPort = (backend: {
  call(op: string, args: Record<string, unknown>): Promise<unknown>
}) => {
  const { port1, port2 } = new MessageChannel()
  port2.onmessage = async ({ data }) => {
    try {
      port2.postMessage({ n: data.n, ok: await backend.call(data.op, data.args) })
    } catch (e) {
      const { code, message } = e as { code?: string; message?: string }
      port2.postMessage({ n: data.n, error: { code, message } })
    }
  }
  const waiting = new Map<number, [(v: unknown) => void, (e: unknown) => void]>()
  port1.onmessage = ({ data }) => {
    const [resolve, reject] = waiting.get(data.n)!
    waiting.delete(data.n)
    if (data.error) reject(Object.assign(new Error(data.error.message), { code: data.error.code }))
    else resolve(data.ok)
  }
  let n = 0
  return {
    call: (op: string, args: Record<string, unknown>): Promise<unknown> =>
      new Promise((resolve, reject) => {
        waiting.set((n += 1), [resolve, reject])
        port1.postMessage({ n, op, args })
      }),
  }
}

/** The names of the two databases a pair of stores lives in. */
export const names = (n: string) => ({ old: `old-${n}`, port: `port-${n}`, store: `store-${n}` })

/**
 * A pair of transcript stores: the core's `IndexedDBStore` in a database of its own, and the one on
 * the ports over a store of its own. Both announce under their own name (`dbName`), so a second tab
 * hears each separately.
 */
export const sessionPair = async (n: string) => {
  const db = names(n)
  const backend = await IndexedDbStorage.open(db.store, { broadcast: false })
  return {
    old: new IndexedDBStore({ dbName: db.old }),
    port: new PortSessionStore(backend, { dbName: db.port }),
    backend,
    db,
  }
}

export const runPair = async (n: string, options: { keepCompleted?: boolean } = {}) => {
  const db = names(n)
  const backend = await IndexedDbStorage.open(db.store, { broadcast: false })
  return {
    old: new IndexedDBRunStore({ dbName: db.old, ...options }),
    port: new PortRunStore(backend, { dbName: db.port, ...options }),
    backend,
    db,
  }
}

type Notice = { kind: string; op: string; key?: string; namespace?: string }

/** Collect what the other tabs announce under `dbName` into `globalThis.__heard[dbName]`. */
export const hear = (dbName: string): void => {
  const heard = ((globalThis as any).__heard ??= {} as Record<string, Notice[]>)
  heard[dbName] = []
  onStorageChange(dbName, (change) => heard[dbName].push(change))
}

export const heardOf = (dbName: string): Notice[] => (globalThis as any).__heard?.[dbName] ?? []

export type Sessions = {
  load(id: string): Promise<unknown>
  append(id: string, m: unknown): Promise<void>
  replace(id: string, ms: unknown[]): Promise<void>
  clear(id: string): Promise<void>
}

/** A message of a transcript. */
export const message = (n: number, role = 'user') => ({ role, content: `message ${n}`, ts: n })

/**
 * The same calls, one after the other, on a store: what each answered, as data. Every id is taken
 * through the whole life of a session - empty, written, appended to, replaced, emptied, cleared,
 * written again.
 */
export const sessionScript = async (store: Sessions, ids: string[]): Promise<unknown[]> => {
  const out: unknown[] = []
  const step = async (label: string, f: () => unknown) => out.push([label, await outcome(f)])
  for (const id of ids) {
    const at = (s: string) => `${s} ${JSON.stringify(id).slice(0, 24)}`
    await step(at('load of a session never written'), () => store.load(id))
    await step(at('clear of a session never written'), () => store.clear(id))
    for (const n of [1, 2, 3]) await step(at(`append ${n}`), () => store.append(id, message(n)))
    await step(at('load'), () => store.load(id))
    await step(at('replace by one'), () => store.replace(id, [message(9, 'assistant')]))
    await step(at('load after replace'), () => store.load(id))
    await step(at('append after replace'), () => store.append(id, message(10)))
    await step(at('load'), () => store.load(id))
    await step(at('replace by none'), () => store.replace(id, []))
    await step(at('load after replace by none'), () => store.load(id))
    await step(at('append'), () => store.append(id, message(11, 'system')))
    await step(at('clear'), () => store.clear(id))
    await step(at('load after clear'), () => store.load(id))
    await step(at('clear again'), () => store.clear(id))
    await step(at('append after clear'), () => store.append(id, message(12)))
    await step(at('load'), () => store.load(id))
  }
  return out
}

export type Runs = {
  onRunStart(s: any): unknown
  onStepComplete(s: any): unknown
  onRunResume(s: any): unknown
  onRunComplete(s: any): unknown
  loadRun(id: string): unknown
  resumable(sessionId?: string): unknown
  latestResumable(sessionId?: string): unknown
  delete(id: string): unknown
}

const STEP = { id: 's1', title: 'a step' }

/** A run a resume can continue, unless `over` says otherwise. */
export const snapshot = (runId: string, over: Record<string, unknown> = {}) => ({
  runId,
  startedAt: 1000,
  status: 'executing',
  goal: 'a goal',
  sessionId: 'chat-1',
  plan: { steps: [STEP] },
  remaining: [STEP],
  trace: [],
  done: [],
  findings: [],
  usage: { inputTokens: 0, outputTokens: 0, totalTokens: 0 },
  iterations: 0,
  revisions: 0,
  toolCalls: 0,
  applied: 0,
  skills: [],
  discovered: [],
  attachments: 0,
  ...over,
})

/**
 * The same calls on a run store: every hook of the runner, a resume, a failed and a stopped run, a
 * completed one, a listing of all and of one session, in the newest-first order, a delete. Only
 * runs the core would resume (`canResume`) are listed on the old side too: where the two rules differ
 * is its own test.
 */
export const runScript = async (store: Runs): Promise<unknown[]> => {
  const out: unknown[] = []
  const step = async (label: string, f: () => unknown) => out.push([label, await outcome(f)])
  await step('load of a run never written', () => store.loadRun('none'))
  await step('resumable of nothing', () => store.resumable())
  await step('latest of nothing', () => store.latestResumable())
  await step('delete of a run never written', () => store.delete('none'))
  await step('start r1', () => store.onRunStart(snapshot('r1', { startedAt: 3000 })))
  await step('start r2', () =>
    store.onRunStart(snapshot('r2', { startedAt: 2000, sessionId: 'chat-2' })),
  )
  await step('start r3 (same time as r2)', () =>
    store.onRunStart(snapshot('r3', { startedAt: 2000, sessionId: 'chat-1' })),
  )
  await step('start r0 (same time as r2, id before)', () =>
    store.onRunStart(snapshot('r0', { startedAt: 2000, sessionId: 'chat-3' })),
  )
  await step('load r1', () => store.loadRun('r1'))
  await step('step of r1', () =>
    store.onStepComplete(snapshot('r1', { startedAt: 3000, iterations: 1 })),
  )
  await step('load r1 after a step', () => store.loadRun('r1'))
  await step('resumable', () => store.resumable())
  await step('resumable of chat-1', () => store.resumable('chat-1'))
  await step('resumable of chat-2', () => store.resumable('chat-2'))
  await step('resumable of nobody', () => store.resumable('nobody'))
  await step('latest', () => store.latestResumable())
  await step('latest of chat-2', () => store.latestResumable('chat-2'))
  await step('latest of nobody', () => store.latestResumable('nobody'))
  await step('resume of r2', () =>
    store.onRunResume(snapshot('r2', { startedAt: 2000, sessionId: 'chat-2', attempt: 2 })),
  )
  await step('load r2 after a resume', () => store.loadRun('r2'))
  await step('r3 fails', () =>
    store.onRunComplete(snapshot('r3', { startedAt: 2000, status: 'failed', error: 'boom' })),
  )
  await step('r0 is stopped', () =>
    store.onRunComplete(
      snapshot('r0', { startedAt: 2000, sessionId: 'chat-3', status: 'cancelled' }),
    ),
  )
  await step('resumable after a failure and a stop', () => store.resumable())
  await step('r1 completes', () =>
    store.onRunComplete(
      snapshot('r1', { startedAt: 3000, status: 'complete', remaining: [], text: 'done' }),
    ),
  )
  await step('load r1 after it completed', () => store.loadRun('r1'))
  await step('resumable after a completion', () => store.resumable())
  await step('delete r2', () => store.delete('r2'))
  await step('load r2 after a delete', () => store.loadRun('r2'))
  await step('resumable after a delete', () => store.resumable())
  await step('delete r2 again', () => store.delete('r2'))
  await step('start r2 again', () => store.onRunStart(snapshot('r2', { startedAt: 10 })))
  await step('resumable', () => store.resumable())
  return out
}

// ---- Values JSON has no word for

/**
 * `v` as data that keeps what `toEqual` over JSON would lose: every value's kind, the order of the
 * keys, a cycle, the bytes of binary data, what a Blob and a File hold.
 */
export const describeValue = async (v: unknown, path: object[] = []): Promise<unknown> => {
  if (typeof v === 'number') {
    if (Object.is(v, -0)) return ['number', '-0']
    return Number.isFinite(v) ? v : ['number', String(v)]
  }
  if (typeof v === 'bigint') return ['bigint', String(v)]
  if (v === undefined) return ['undefined']
  if (typeof v !== 'object' || v === null) return v
  const at = path.lastIndexOf(v)
  if (at >= 0) return ['cycle', path.length - at]
  const kind = Object.prototype.toString.call(v).slice(8, -1)
  if (v instanceof Date) return ['Date', String(v.getTime())]
  if (v instanceof RegExp) return ['RegExp', v.source, v.flags]
  if (v instanceof ArrayBuffer) return [kind, [...new Uint8Array(v)]]
  if (ArrayBuffer.isView(v)) {
    return [kind, [...new Uint8Array(v.buffer, v.byteOffset, v.byteLength)]]
  }
  if (v instanceof Blob) {
    const bytes = [...new Uint8Array(await v.arrayBuffer())]
    return v instanceof File
      ? ['File', v.name, v.type, v.lastModified, bytes]
      : ['Blob', v.type, bytes]
  }
  path.push(v)
  try {
    const out: unknown[] = []
    if (Array.isArray(v)) {
      for (const x of v) out.push(await describeValue(x, path))
      return ['list', ...out]
    }
    if (v instanceof Map) {
      for (const [k, x] of v) {
        out.push([await describeValue(k, path), await describeValue(x, path)])
      }
      return ['Map', ...out]
    }
    if (v instanceof Set) {
      for (const x of v) out.push(await describeValue(x, path))
      return ['Set', ...out]
    }
    if (v instanceof Error) {
      return [
        'Error',
        Object.getPrototypeOf(v).constructor.name,
        v.name,
        v.message,
        v.stack ?? null,
        v.cause === undefined ? null : await describeValue(v.cause, path),
      ]
    }
    for (const [k, x] of Object.entries(v)) out.push([k, await describeValue(x, path)])
    return [kind, ...out]
  } finally {
    path.pop()
  }
}

/**
 * A transcript with a value of every kind a structured clone holds and JSON does not, and objects
 * of a person's own that look like the encoding's tags.
 */
export const exoticMessages = (): Record<string, unknown>[] => {
  const cyclic: Record<string, unknown> = { role: 'tool', content: 'round' }
  cyclic.self = cyclic
  cyclic.in = [{ back: cyclic }]
  // Stacks of their own: the two sides make the values at different places of a test.
  const cause = new RangeError('why')
  cause.stack = 'RangeError: why, there'
  const broke = new TypeError('broke', { cause })
  broke.stack = 'TypeError: broke, here'
  return [
    {
      role: 'user',
      content: [
        { type: 'image', image: new Uint8Array([137, 80, 78, 71]), mediaType: 'image/png' },
        { type: 'file', data: new Uint8Array([1, 2, 3]).buffer, mediaType: 'a/b' },
        { type: 'file', data: new Blob(['blob bytes'], { type: 'text/plain' }) },
        { type: 'file', data: new File(['file bytes'], 'n.txt', { type: 't/x', lastModified: 7 }) },
      ],
      at: new Date(1_700_000_000_000),
      never: new Date(Number.NaN),
    },
    {
      role: 'assistant',
      content: [
        {
          type: 'tool-call',
          input: {
            '@Date': 'not a date',
            '@bytes': 'AQID',
            '@kind': 'Uint8Array',
            '@@at': 1,
            '@': 2,
            nested: [{ '@Date': '2026-01-01T00:00:00.000Z' }, { '@cycle': 1 }, { '@Blob': 'AQID' }],
            proto: JSON.parse('{"__proto__": {"a": 1}}'),
          },
        },
      ],
      numbers: [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, 2 ** 60],
      big: 10n ** 20n,
    },
    {
      role: 'tool',
      content: [],
      map: new Map<unknown, unknown>([
        [1, { at: new Date(0) }],
        [{ k: 'v' }, new Set([new Uint16Array([1, 65535])])],
      ]),
      re: /a+b/giu,
      error: broke,
      floats: new Float32Array([1.5, Number.NaN]),
      view: new DataView(new Uint8Array([9, 8]).buffer),
      part: new Uint8Array([0, 1, 2, 3, 4]).subarray(1, 4),
    },
    cyclic,
  ]
}

/**
 * Messages of a chat carrying those values: a chat message's `content` is text, so each of
 * `exoticMessages` goes into a field of its own.
 */
export const exoticChat = () =>
  exoticMessages().map((value, i) => ({
    id: `e${i}`,
    role: i % 2 === 0 ? 'user' : 'assistant',
    content: `exotic ${i}`,
    pending: false,
    startedAt: i,
    steps: [value],
  }))

/**
 * A pair of chat stores: the UI's `ChatHistoryStore` in a database of its own, and the one on the
 * ports over a store of its own. Both announce under their own name (`dbName`).
 */
export const chatPair = async (n: string) => {
  const db = names(n)
  const backend = await IndexedDbStorage.open(db.store, { broadcast: false })
  return {
    old: new ChatHistoryStore({ dbName: db.old }),
    port: new PortChatHistory(backend, { dbName: db.port }),
    backend,
    db,
  }
}

type Said = { id: string; role: string; content: string; [field: string]: unknown }

/** A message of a chat's transcript. */
export const said = (n: number, at = 100 + n, over: Record<string, unknown> = {}): Said => ({
  id: `msg-${n}`,
  role: n % 2 === 0 ? 'user' : 'assistant',
  content: `message ${n}`,
  pending: false,
  startedAt: at,
  ...over,
})

/**
 * One window on one chat, saving as `useChatHistory` does: what it read or wrote is its base (the
 * very objects, and the mark the store handed out with them), and a merged answer becomes what it
 * shows. `marks: false`: a host that keeps no mark.
 */
export const chatWindow = (store: any, id: string, options: { marks?: boolean } = {}) => {
  let messages: Said[] = []
  let base: { known: Set<Said>; updatedAt: number; mark?: string } | undefined
  let createdAt: number | undefined
  const marked = (mark: string | undefined) => (options.marks === false ? {} : { mark })
  return {
    get messages() {
      return messages
    },
    async read() {
      const record = await store.get(id)
      if (record) {
        messages = record.messages
        createdAt = record.createdAt
        base = {
          known: new Set(record.messages),
          updatedAt: record.updatedAt,
          ...marked(record.mark),
        }
      }
      return record
    },
    /** Show `next` and save it, at the time `at` of this window's clock. */
    async save(next: Said[], at: number, totalUsage?: Record<string, number>) {
      messages = next
      createdAt ??= at
      const title = chatTitle(next as never)
      const view = { id, title, createdAt, updatedAt: at, messages, totalUsage }
      const { record, merged, mark } = await store.save(view, base)
      base = {
        known: new Set(merged ? record.messages : messages),
        updatedAt: record.updatedAt,
        ...marked(mark),
      }
      if (merged) messages = record.messages
      return { merged, record }
    },
  }
}

/**
 * The same calls on a chat store, as a person's day with it: chats begun, continued, edited,
 * trimmed, listed, deleted, written back, under odd ids.
 */
export const chatScript = async (store: any): Promise<unknown[]> => {
  const out: unknown[] = []
  const step = async (label: string, f: () => unknown) => out.push([label, await outcome(f)])
  await step('list of nothing', () => store.list())
  await step('get of nothing', () => store.get('none'))
  await step('delete of nothing', () => store.delete('none'))
  const ids = ['chat-b', 'chat-a', '', 'x:y', 'p%q', 'ünï\u{1f600}', 'x'.repeat(1500)]
  for (const id of ids) {
    const at = (s: string) => `${s} ${JSON.stringify(id).slice(0, 24)}`
    const w = chatWindow(store, id)
    await step(at('first turn'), () => w.save([said(0), said(1)], 1000))
    await step(at('get'), () => store.get(id))
    await step(at('second turn'), () => w.save([...w.messages, said(2), said(3)], 1001))
    await step(at('an edit'), () =>
      w.save([...w.messages.slice(0, 3), { ...w.messages[3]!, content: 'edited' }], 1002),
    )
    await step(at('a trim'), () => w.save(w.messages.slice(0, 2), 1003))
    await step(at('read again'), () => w.read())
    await step(at('a turn after the read'), () => w.save([...w.messages, said(2)], 1004))
    await step(at('nothing new'), () => w.save([...w.messages], 1005))
    await step(at('get'), () => store.get(id))
  }
  await step('list: newest first, ties by id', () => store.list())
  await step('delete', () => store.delete('chat-a'))
  await step('get after a delete', () => store.get('chat-a'))
  await step('delete again', () => store.delete('chat-a'))
  await step('list after a delete', () => store.list())
  const record = {
    id: 'put',
    title: 'written as it is',
    createdAt: 5,
    updatedAt: 9000,
    messages: [said(0), said(1)],
    totalUsage: { inputTokens: 1, outputTokens: 2, totalTokens: 3 },
  }
  await step('put a new chat', () => store.put(record))
  await step('get it', () => store.get('put'))
  await step('put over it: older, shorter, renamed', () =>
    store.put({ ...record, title: 'before', updatedAt: 8, messages: [said(0)] }),
  )
  await step('get it', () => store.get('put'))
  await step('putMerged keeps what is stored', () =>
    store.putMerged('put', (stored: any) => stored),
  )
  await step('get it', () => store.get('put'))
  await step('putMerged replaces it', () =>
    store.putMerged('put', (stored: any) => ({ ...stored, updatedAt: 9500, title: 'merged' })),
  )
  await step('putMerged of a chat that is not there', () =>
    store.putMerged('put-2', (stored: any) => stored ?? { ...record, id: 'put-2' }),
  )
  await step('putMerged whose function fails', () =>
    store.putMerged('put', () => {
      throw new TypeError('no')
    }),
  )
  await step('list at the end', () => store.list())
  return out
}

// ---- files, skills, lessons, voices -----------------------------------------------------------

/** `n` bytes that differ by `seed`. */
export const filled = (n: number, seed = 1): Uint8Array =>
  Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed) % 256)

/** A sum of bytes or text, for comparing what is too long to print. */
export const sumOf = async (v: string | Blob | Uint8Array): Promise<string> => {
  const bytes = new Uint8Array(await new Blob([v as BlobPart]).arrayBuffer())
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return `${bytes.length}:${[...hash.slice(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join('')}`
}

/** A workspace in a database of its own, and one on the ports over a store of its own. */
export const filePair = async (n: string) => {
  const db = names(n)
  const backend = await IndexedDbStorage.open(db.store, { broadcast: false })
  const maxFileBytes = 10 * 1024 * 1024
  return {
    old: new Workspace({ dbName: db.old, maxFileBytes }),
    port: new Workspace({
      store: new PortVfsStore(backend, { ns: 'workspace', dbName: db.port }),
      maxFileBytes,
    }),
    backend,
    db,
  }
}

/** The file system of skills or lessons, old and on the ports. */
export const bookPair = async (n: string, kind: 'skills' | 'lessons') => {
  const db = names(n)
  const backend = await IndexedDbStorage.open(db.store, { broadcast: false })
  const Books = kind === 'skills' ? PortSkillFiles : PortLessonFiles
  return {
    old: () => new VirtualFileSystem({ dbName: db.old }),
    port: () => new VirtualFileSystem({ store: new Books(backend, { dbName: db.port }) }),
    backend,
    db,
  }
}

/** Every file of a file system: what it says of each, and a sum of its content; no times. */
export const filesOf = async (files: InstanceType<typeof VirtualFileSystem>) => {
  const out = []
  for (const { updatedAt, ...info } of await files.list()) {
    const file = (await files.read(info.path))!
    out.push({ ...info, at: typeof updatedAt, sum: await sumOf(file.content) })
  }
  return out
}

export const fileScript = async (files: InstanceType<typeof Workspace>) => {
  const said: [string, unknown][] = []
  const events: unknown[] = []
  const failures: unknown[] = []
  files.onChange((c) => events.push(c))
  files.onWriteFailure((f) => failures.push(f))
  const say = async (label: string, f: () => Promise<unknown>) => {
    try {
      let value = await f()
      if (value && typeof value === 'object' && 'updatedAt' in value) {
        const { updatedAt: _at, content, ...info } = value as Record<string, unknown>
        value = {
          ...info,
          ...(content === undefined ? {} : { sum: await sumOf(content as string) }),
        }
      }
      said.push([label, value === undefined ? null : value])
    } catch (e) {
      said.push([label, { error: (e as Error).name, message: (e as Error).message }])
    }
  }
  await say('text', () => files.write('/notes/a.md', 'alpha'))
  await say('a mark', () => files.write('b.txt', '\ufeffwith a mark, ünï and 🎉'))
  await say('small', () => files.write('/img/small.png', filled(100)))
  await say('edge', () => files.write('/img/edge.bin', filled(65_536, 2)))
  await say('over the edge', () => files.write('/img/over.bin', filled(65_537, 2)))
  await say('large', () => files.write('/img/large.bin', filled(3_000_000, 3)))
  await say('empty', () => files.write('/empty', ''))
  await say('data url', () =>
    files.writeDataUrl('/u.gif', 'data:image/gif;base64,R0lGODlhAQABAAAAACw='),
  )
  await say('long path', () => files.write(`/long/${'x'.repeat(1100)}`, 'a long path'))
  await say('again', () => files.write('/notes/a.md', 'alpha, again', { mimeType: 'text/x-a' }))
  await say('too large', () => files.write('/huge', filled(10 * 1024 * 1024 + 1)))
  await say('read', () => files.read('/notes/a.md'))
  await say('read the mark', () => files.read('/b.txt'))
  await say('read large', () => files.read('/img/large.bin'))
  await say('read nothing', () => files.read('/nothing'))
  await say('read a url', () => files.readDataUrl('/u.gif'))
  await say('list a folder', async () => (await files.list('/img')).map((f) => f.path))
  await say('delete', () => files.delete('/img/small.png'))
  await say('delete again', () => files.delete('/img/small.png'))
  await say('everything', () => filesOf(files))
  await say('clear', () => files.clear())
  await say('after', () => files.list())
  return { said, events, failures }
}

const draft = (name: string, over: Record<string, unknown> = {}) => ({
  name,
  description: `what "${name}" is: quoted, with \\ and ünï`,
  content: `\n# ${name}\n\nDo this.\n---\nnot a frontmatter\n`,
  files: [
    { path: 'ref/a.md', content: 'a' },
    { path: 'z.txt', content: 'z'.repeat(100_000) },
  ],
  ...over,
})

export const skillScript = async (files: () => InstanceType<typeof VirtualFileSystem>) => {
  const store = new SkillsStore(files(), ['built-in'])
  const said: unknown[] = []
  const snap = () => structuredClone(store.getSnapshot().skills)
  said.push((await store.save(draft('one'))) ?? null, snap())
  said.push((await store.save(draft('two', { files: [] }))) ?? null, snap())
  said.push(await store.save(draft('one')), await store.save(draft('built-in')))
  said.push((await store.save(draft('one', { files: [] }), { replace: true })) ?? null, snap())
  const again = new SkillsStore(files(), ['built-in'])
  await again.load()
  said.push(again.getSnapshot().skills)
  said.push((await files().list()).map((f) => [f.path, f.encoding, f.mimeType]))
  await store.remove('two')
  said.push(snap())
  return said
}

const lesson = (name: string, over: Record<string, unknown> = {}) => ({
  name,
  description: `how to ${name}: "quoted"`,
  content: `The steps of ${name}: first look, then decide, and only after that change it.`,
  origin: { kind: 'learned' as const, at: 1000, revision: 1, sources: ['a chat'] },
  ...over,
})
const CHANGED = 'The changed steps: look twice, ask when unsure, and then change one thing.'

export const lessonScript = async (files: () => InstanceType<typeof VirtualFileSystem>) => {
  const store = new LessonsStore(files())
  const said: unknown[] = []
  const snap = () => {
    const { lessons, before } = store.getSnapshot()
    return structuredClone({ lessons, before })
  }
  await store.save(lesson('one'))
  await store.save(lesson('two', { origin: { kind: 'learned', at: 2000, revision: 1 } }))
  said.push(snap())
  await store.save(lesson('one', { content: CHANGED }))
  said.push(snap(), await store.beforeOf('one'))
  said.push(await store.remove('two'), await store.remove('two'), snap())
  said.push(await store.putBack(store.getSnapshot().before.two!), snap())
  said.push(await new LessonsStore(files()).list())
  said.push(await new VfsSkillStore(files(), '/lessons').list())
  const texts = []
  for (const f of await files().list()) texts.push([f.path, (await files().read(f.path))!.content])
  said.push(texts)
  return said
}

/** A store of the lessons or the skills, and what it says, for the move's test. */
export const lessonsSaid = async (files: InstanceType<typeof VirtualFileSystem>) => {
  const store = new LessonsStore(files)
  await store.load()
  const { lessons, before } = store.getSnapshot()
  return structuredClone({ lessons, before })
}
export const skillsSaid = async (files: InstanceType<typeof VirtualFileSystem>) => {
  const store = new SkillsStore(files, [])
  await store.load()
  return structuredClone(store.getSnapshot().skills)
}
export { draft as skillDraft, lesson as lessonOf, CHANGED }
