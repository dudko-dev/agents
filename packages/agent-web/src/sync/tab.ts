/**
 * Several tabs of one origin.
 *
 * Everything this package keeps lives in IndexedDB, and every tab (and installed PWA window) of
 * the origin shares it - but nothing told one tab what another did. This module is the plumbing
 * the rest of `sync/` stands on:
 *
 *  - which TAB this is (one per JS realm): a random id, the Web Locks it holds, and
 *  - one `BroadcastChannel` per name per tab (a hub), shared by everything in the tab that posts
 *    or listens under that name. A channel never delivers a message to itself, so a tab never
 *    hears its own messages - only the other tabs'.
 *
 * Browser APIs only, no dependency; every part is a no-op where the browser lacks the API
 * (`BroadcastChannel`, `navigator.locks`).
 *
 * Two test seams, NOT API (not exported from the package, never documented as options): a
 * function under `Symbol.for('@dudko.dev/agent-web:tab-test')` on `globalThis` names the tab a
 * caller is in (tests run two "tabs" in one Node process - Node's BroadcastChannel delivers
 * between instances of one process), and a LockManager-like object under
 * `Symbol.for('@dudko.dev/agent-web:locks-test')` stands in for `navigator.locks` (Node 22 has none;
 * Node 24+ has a real one, shared by the whole process). The seam wins over a native manager; set
 * to `null` it means "this runtime has no Web Locks", whatever the runtime has. The real API path
 * is tested in a real browser (the React package's e2e) and on Node's own Web Locks where present
 * (`tests/native-locks.test.ts`).
 */

const TAB_TEST = Symbol.for('@dudko.dev/agent-web:tab-test')
const LOCKS_TEST = Symbol.for('@dudko.dev/agent-web:locks-test')

/** What every message on a channel of this package carries: the shape's version. */
export const SYNC_VERSION = 1

/** Ids that cross a channel: a tab's, a watcher's, a request's. */
export const SYNC_ID_RE = /^[A-Za-z0-9_-]{1,64}$/

export interface Hub {
  /** Post to the OTHER tabs listening under this name (never to this tab). */
  post(message: unknown): void
  /** Hear the other tabs. Returns the unsubscribe; the channel closes with its last listener. */
  listen(listener: (data: unknown) => void): () => void
}

export interface Tab {
  readonly id: string
  /** The session locks this tab holds right now (their names). */
  readonly held: Set<string>
  readonly hubs: Map<string, Hub>
}

const randomId = (): string => {
  const c = globalThis.crypto
  if (c?.randomUUID) return c.randomUUID().replace(/-/g, '')
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`
}

// One registry per REALM, not per copy of this library: two copies in one page (an ESM and a CJS
// build, two bundles) share the tab - its id, its held locks and its channels - so they never hear
// each other as two tabs. The shape (`id`, `held`, `hubs` with `post` / `listen`) is the
// contract between copies; keep it.
const TABS = Symbol.for('@dudko.dev/agent-web:tabs')
const tabs: Map<string, Tab> = ((globalThis as Record<symbol, unknown>)[TABS] ??= new Map<
  string,
  Tab
>()) as Map<string, Tab>

/** The tab the caller is in. In a browser: one per realm. */
export const currentTab = (): Tab => {
  const seam = (globalThis as Record<symbol, unknown>)[TAB_TEST]
  const named = typeof seam === 'function' ? (seam as () => unknown)() : undefined
  const key = typeof named === 'string' ? named : ''
  let tab = tabs.get(key)
  if (!tab) {
    tab = { id: randomId(), held: new Set(), hubs: new Map() }
    tabs.set(key, tab)
  }
  return tab
}

type BroadcastChannelLike = {
  postMessage(message: unknown): void
  close(): void
  onmessage: ((event: { data: unknown }) => void) | null
  unref?: () => void
}

/** The tab's hub for `name`; undefined where there is no BroadcastChannel. */
export const hubOf = (tab: Tab, name: string): Hub | undefined => {
  const Channel = (globalThis as { BroadcastChannel?: new (name: string) => BroadcastChannelLike })
    .BroadcastChannel
  if (typeof Channel !== 'function') return undefined
  const known = tab.hubs.get(name)
  if (known) return known
  let channel: BroadcastChannelLike | undefined
  const listeners = new Set<(data: unknown) => void>()
  const open = (): BroadcastChannelLike => {
    if (channel) return channel
    const opened = new Channel(name)
    // Node: an open channel would keep the process alive. Browsers have no such method.
    opened.unref?.()
    opened.onmessage = (event) => {
      for (const listener of [...listeners]) {
        try {
          listener(event.data)
        } catch {
          /* one bad listener must not silence the others */
        }
      }
    }
    channel = opened
    return opened
  }
  const hub: Hub = {
    post(message) {
      try {
        open().postMessage(message)
      } catch {
        /* a notice is best-effort: it must never break the write it reports */
      }
    },
    listen(listener) {
      try {
        open()
      } catch {
        return () => undefined
      }
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
        if (listeners.size === 0 && channel) {
          channel.onmessage = null
          channel.close()
          channel = undefined
        }
      }
    },
  }
  tab.hubs.set(name, hub)
  return hub
}

/** The subset of the Web Locks API used here. */
export interface LockManagerLike {
  request(
    name: string,
    options: { mode?: 'exclusive' | 'shared'; ifAvailable?: boolean; signal?: AbortSignal },
    callback: (lock: unknown) => unknown,
  ): Promise<unknown>
  /** Who holds what (`navigator.locks.query()`); a watcher reads it, it never takes the lock. */
  query?(): Promise<{ held?: { name?: string; mode?: string }[] }>
}

/** True while someone holds `name` EXCLUSIVELY (a run); undefined when it cannot be asked. */
export const heldExclusively = async (
  locks: LockManagerLike,
  name: string,
): Promise<boolean | undefined> => {
  if (typeof locks.query !== 'function') return undefined
  try {
    const state = await locks.query()
    return (state?.held ?? []).some((l) => l?.name === name && l?.mode !== 'shared')
  } catch {
    return undefined
  }
}

/** `navigator.locks`, or the test seam; undefined where the browser has none. */
export const lockManager = (): LockManagerLike | undefined => {
  const seam = (globalThis as Record<symbol, unknown>)[LOCKS_TEST]
  // A test says "no Web Locks here" - also on a runtime that has them (Node 24+).
  if (seam === null) return undefined
  if (seam && typeof (seam as LockManagerLike).request === 'function') {
    return seam as LockManagerLike
  }
  const locks = (globalThis as { navigator?: { locks?: LockManagerLike } }).navigator?.locks
  return locks && typeof locks.request === 'function' ? locks : undefined
}

/** A plain object (not an array, not null): what every message must be before it is read. */
export const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value)

/** The name a database's channels and locks are under: one app's never meets another's. */
export const scopeOf = (dbName: string): string => encodeURIComponent(dbName)

/** A fresh id for a watcher or a request. */
export const newSyncId = (): string => randomId().slice(0, 32)
