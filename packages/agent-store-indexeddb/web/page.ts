// The page every browser test of this package runs in (the bundle `build/page.js`, made by
// scripts/build-pages.mjs from this file): the package's own code on `globalThis.__lib`, and the
// harness the contract's runner drives (`__lib.harness`).
//
// The page holds no logic of its own and is never shipped: it only hands the browser's IndexedDB,
// BroadcastChannel and Web Locks to the code under test, and lets a test call it from outside
// (`page.evaluate`).
import { patchEquivalence } from '../../agent-protocol/storage/src/patch-equivalence.ts'
import { ConformanceStore } from '../src/conformance.ts'
import { StoreCore } from '../src/core.ts'
import * as full from '../src/full.ts'
import * as idb from '../src/idb.ts'
import * as lib from '../src/index.ts'
import * as move from '../src/move/index.ts'
import { base64ToBytes, bytesToBase64 } from '../src/ports.ts'
import { Sha256 } from '../src/sha256.ts'
import { PACKAGE_VERSION } from '../src/version.ts'

/**
 * A fresh `ConformanceStore` in the database `name`, one call at a time, the answer as a line of
 * JSON text: what `tool/browser-harness.mjs` carries the runner's lines to.
 */
const harness = async (name: string): Promise<void> => {
  const store = await ConformanceStore.open(name)
  const answer = async (op: string, argsJson: string): Promise<string> => {
    try {
      const args = JSON.parse(argsJson) as Record<string, unknown>
      return JSON.stringify({ result: await store.call(op, args) })
    } catch (e) {
      const code = (e as { code?: unknown }).code
      return JSON.stringify({
        error: {
          code: typeof code === 'string' ? code : 'internal',
          message: e instanceof Error ? e.message : String(e),
        },
      })
    }
  }
  Object.assign(globalThis, { __call: answer })
}

/** What a test needs in the page and the package does not export. */
const t = {
  /** `{ ok }` or `{ error: { code, message } }`: an error crosses `page.evaluate` as data. */
  attempt: async <T>(f: () => Promise<T>) => {
    try {
      return { ok: await f() }
    } catch (e) {
      const code = (e as { code?: unknown }).code
      return {
        error: {
          code: typeof code === 'string' ? code : 'internal',
          name: e instanceof Error ? e.name : typeof e,
          message: e instanceof Error ? e.message : String(e),
        },
      }
    }
  },
  /** `n` bytes of a repeatable pattern (the same `seed`, the same bytes). */
  bytes: (n: number, seed = 1): Uint8Array => {
    const out = new Uint8Array(n)
    let x = seed >>> 0 || 1
    for (let i = 0; i < n; i += 1) {
      x ^= x << 13
      x >>>= 0
      x ^= x >>> 17
      x ^= x << 5
      x >>>= 0
      out[i] = x & 255
    }
    return out
  },
  b64: bytesToBase64,
  fromB64: base64ToBytes,
  hex: (bytes: Uint8Array): string => new Sha256().update(bytes).hex(),
  /** The SHA-256 the browser itself computes, to hold the package's own to. */
  subtleHex: async (bytes: Uint8Array): Promise<string> =>
    [...new Uint8Array(await crypto.subtle.digest('SHA-256', bytes as BufferSource))]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join(''),
  equal: (a: Uint8Array, b: Uint8Array): boolean => {
    if (a.length !== b.length) return false
    for (let i = 0; i < a.length; i += 1) if (a[i] !== b[i]) return false
    return true
  },
  sleep: (ms: number) => new Promise<void>((r) => setTimeout(r, ms)),
}

/** What the move's tests read back of the new store, through the ports, without what differs per run. */
const VOLATILE = new Set(['changeSeq', 'updatedAt', 'lastTouched', 'stamp'])
const stable = (v: unknown): unknown =>
  Array.isArray(v)
    ? v.map(stable)
    : typeof v === 'object' && v !== null
      ? Object.fromEntries(
          Object.entries(v)
            .filter(([k]) => !VOLATILE.has(k))
            // What a row holds in `json` / `snapshot` is the app's data: a field of it that is called
            // `updatedAt` is that data's, not a stamp.
            .map(([k, x]) => [k, k === 'json' || k === 'snapshot' ? x : stable(x)]),
        )
      : v

const pages = async (
  backend: lib.StorageBackend,
  op: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>[]> => {
  const out: Record<string, unknown>[] = []
  let cursor: string | undefined
  do {
    const page = (await backend.call(op, {
      ...args,
      limit: 500,
      ...(cursor ? { cursor } : {}),
    })) as {
      items: Record<string, unknown>[]
      next?: string
    }
    out.push(...page.items)
    cursor = page.next
  } while (cursor)
  return out
}

/** Everything the move writes, as the ports read it back (volatile stamps dropped). */
const snapshot = async (
  backend: lib.StorageBackend,
  want: { sessions: string[]; runs: string[]; kv: string[]; files: string[] },
): Promise<unknown> => {
  const chats: Record<string, unknown> = {}
  for (const c of await pages(backend, 'chats.list', {})) {
    chats[String(c.id)] = {
      head: c,
      messages: await pages(backend, 'messages.list', { chatId: c.id }),
    }
  }
  const sessions: Record<string, unknown> = {}
  for (const id of want.sessions)
    sessions[id] = await pages(backend, 'session.read', { sessionId: id })
  const runs: Record<string, unknown> = {}
  for (const runId of want.runs) runs[runId] = await backend.call('runs.get', { runId })
  const kv: Record<string, unknown> = {}
  for (const ns of want.kv) {
    const rows = await pages(backend, 'kv.list', { ns })
    if (rows.length > 0) kv[ns] = rows
  }
  const files: Record<string, unknown> = {}
  for (const ns of want.files) {
    const rows = []
    for (const f of await pages(backend, 'files.list', { ns })) {
      rows.push(await backend.call('files.get', { ns, path: f.path }))
    }
    if (rows.length > 0) files[ns] = rows
  }
  return stable({
    chats,
    sessions,
    runs,
    kv,
    files,
    lessons: await pages(backend, 'lessons.list', {}),
    skills: await pages(backend, 'skills.list', {}),
    memory: await pages(backend, 'memory.list', {}),
    vectors: {
      model: await backend.call('vectors.model', {}),
      items: await pages(backend, 'vectors.list', {}),
    },
  })
}

/** Wraps `backend` so that its `n`-th call and every one after it fails: a crash at that point. */
const crashAfter = (backend: lib.StorageBackend, n: number): lib.StorageBackend => {
  let calls = 0
  return {
    call: async (op, args) => {
      calls += 1
      if (calls > n) throw new Error(`injected failure at call ${calls} (${op})`)
      return backend.call(op, args)
    },
  }
}

/**
 * Wraps `backend` so that the first `times` calls of `op` (all of them when `times` is null) do not
 * do what was asked: they write a changed `json` (a row that does not read back as it was sent), or,
 * given `drop`, write nothing at all (a row that is not there).
 */
const tamper = (
  backend: lib.StorageBackend,
  op: string,
  times: number | null,
  drop = false,
): lib.StorageBackend => {
  let done = 0
  return {
    call: async (o, args) => {
      if (o === op && (times === null || done < times)) {
        done += 1
        if (drop) return {}
        const a = args as { json?: Record<string, unknown> }
        return backend.call(o, { ...a, json: { ...a.json, '@tampered': true } })
      }
      return backend.call(o, args)
    },
  }
}

/**
 * Wraps `backend` so that the first call that `when` accepts is made, and then held: `reached`
 * settles, and the call answers only after `release()`. The test does what "another tab" does in
 * between.
 */
const gate = (
  backend: lib.StorageBackend,
  when: (op: string, args: any) => boolean,
): { backend: lib.StorageBackend; reached: Promise<void>; release: () => void } => {
  let release!: () => void
  const open = new Promise<void>((resolve) => (release = resolve))
  let reach!: () => void
  const reached = new Promise<void>((resolve) => (reach = resolve))
  let fired = false
  return {
    backend: {
      call: async (op, args) => {
        const out = await backend.call(op, args)
        if (!fired && when(op, args)) {
          fired = true
          reach()
          await open
        }
        return out
      },
    },
    reached,
    release,
  }
}

/** Wraps `backend` and counts the calls made through it, by operation. */
const count = (
  backend: lib.StorageBackend,
): { backend: lib.StorageBackend; calls: Record<string, number> } => {
  const calls: Record<string, number> = {}
  return {
    backend: {
      call: async (op, args) => {
        calls[op] = (calls[op] ?? 0) + 1
        return backend.call(op, args)
      },
    },
    calls,
  }
}

/** Counts what the page asks IndexedDB for: which databases are opened, which stores read. */
const spy = (() => {
  const log = { opens: [] as string[], stores: [] as string[] }
  let installed = false
  return {
    log,
    install: (): void => {
      if (installed) return
      installed = true
      const open = IDBFactory.prototype.open
      IDBFactory.prototype.open = function (this: IDBFactory, name: string, version?: number) {
        log.opens.push(`${name}@${version ?? ''}`)
        return open.call(this, name, version)
      } as typeof open
      const tx = IDBDatabase.prototype.transaction
      IDBDatabase.prototype.transaction = function (
        this: IDBDatabase,
        stores: string | string[],
        mode?: IDBTransactionMode,
        options?: IDBTransactionOptions,
      ) {
        log.stores.push(`${this.name}:${[stores].flat().join(',')}`)
        return tx.call(this, stores, mode, options)
      } as typeof tx
    },
    clear: (): void => {
      log.opens.length = 0
      log.stores.length = 0
    },
  }
})()

Object.assign(globalThis, {
  __lib: {
    ...lib,
    move,
    ConformanceStore,
    patchEquivalence,
    StoreCore,
    full,
    Sha256,
    idb,
    harness,
    t,
    snapshot,
    crashAfter,
    tamper,
    gate,
    count,
    spy,
  },
  __version: PACKAGE_VERSION,
  __ready: true,
})
