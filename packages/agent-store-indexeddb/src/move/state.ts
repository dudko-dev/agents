// What the move keeps in the new store besides the data: where each old store got to (the
// contract's `importState`), the snapshot of the rows it wrote (so a row whose old record is gone
// can be removed - and no row else: the ports are shared with the app, whose rows are not this
// move's to remove), and the record that says the whole move is complete - with what the old data
// was at that moment.
//
// Everything here is kept under one name, `MOVE_NAME`: the move moves ONE old app. More would need
// a rule for rows of the same id, which the ports hold once.
import { legacyId, type StorageBackend } from '../ports.ts'
import { asObject } from './backend.ts'
import { plain } from './canonical.ts'

/** The `kv` namespace of the snapshots. No namespace of a carried store is this one (`legacy.`). */
export const STATE_NAMESPACE = 'move~state'

/** What the move's places (`importState`: `idb:<store>`) and snapshots are kept under. */
export const MOVE_NAME = 'idb'

const key = (store: string, what: string): string => legacyId(`${MOVE_NAME}/${store}/${what}`)

/** What the move knew of one old store when it began the run its place belongs to. */
export interface StoreMeta {
  /** The fingerprint of the old store the rows were planned from. */
  fingerprint: string
  /**
   * How many chunks of the snapshot there are, and in which of the two slots they are kept (a new
   * snapshot is written to the other slot, and only then does the meta point to it: a run that dies
   * in the middle of writing one leaves the last whole snapshot as it was).
   */
  chunks: number
  slot: 0 | 1
  /**
   * The count and hash (`Tally`) of the records read whole: what a later look at the old store is
   * held to. `fingerprint` is over every record, so it can leave none of them out.
   */
  whole: string
  /** How many chunks name the records that could NOT be read whole. */
  unreadChunks: number
}

/** The place of an old record's key: its kind and the key, so that no two keys share one. */
export const place = (key: IDBValidKey): string =>
  typeof key === 'string'
    ? `s:${key}`
    : typeof key === 'number'
      ? `n:${key}`
      : `x:${JSON.stringify(plain(key))}`

const metaOf = (json: unknown): StoreMeta | null => {
  const o = asObject(json)
  if (o && typeof o.fingerprint === 'string' && typeof o.chunks === 'number') {
    return {
      fingerprint: o.fingerprint,
      chunks: o.chunks,
      slot: o.slot === 1 ? 1 : 0,
      whole: typeof o.whole === 'string' ? o.whole : '',
      unreadChunks: typeof o.unreadChunks === 'number' ? o.unreadChunks : 0,
    }
  }
  return null
}

export const readMeta = async (
  backend: StorageBackend,
  store: string,
): Promise<StoreMeta | null> => {
  const row = asObject(
    await backend.call('kv.get', { ns: STATE_NAMESPACE, key: key(store, 'meta') }),
  )
  return metaOf(row?.json)
}

/**
 * The rows the snapshot names, as encoded targets, a chunk at a time (so that a large store's
 * snapshot is never held whole).
 */
export const forEachSnapshotChunk = async (
  backend: StorageBackend,
  store: string,
  meta: StoreMeta,
  each: (chunk: string[]) => Promise<void>,
): Promise<void> => {
  for (let n = 0; n < meta.chunks; n += 1) {
    const row = asObject(
      await backend.call('kv.get', { ns: STATE_NAMESPACE, key: key(store, `${meta.slot}:${n}`) }),
    )
    const targets = asObject(row?.json)?.targets
    if (Array.isArray(targets))
      await each(targets.filter((t): t is string => typeof t === 'string'))
  }
}

const CHUNK = 300

/** What a moved store's old copy is held to when it is looked at again. */
export interface Verified {
  /** `count:hash` over the records read whole (`sourceDigest` of each, summed). */
  whole: string
  /** The places (`place`) of the records that could not be read whole: not part of `whole`. */
  unread: Set<string>
}

/** What the move verified of `store`, or null where it did not say. */
export const readVerified = async (
  backend: StorageBackend,
  store: string,
): Promise<Verified | null> => {
  const meta = await readMeta(backend, store)
  if (meta === null || meta.whole === '') return null
  const unread = new Set<string>()
  for (let n = 0; n < meta.unreadChunks; n += 1) {
    const row = asObject(
      await backend.call('kv.get', { ns: STATE_NAMESPACE, key: key(store, `${meta.slot}:u${n}`) }),
    )
    const places = asObject(row?.json)?.places
    // A list that is not all there names less than it should: nothing is said of the store.
    if (!Array.isArray(places)) return null
    for (const p of places) if (typeof p === 'string') unread.add(p)
  }
  return { whole: meta.whole, unread }
}

/**
 * Write the snapshot `targets` of `store` - every row its records make, in the order they come -,
 * the places of the records not read whole and, last, the meta that says it is whole. `previous`
 * is the meta of the snapshot it replaces.
 */
export const writeSnapshot = async (
  backend: StorageBackend,
  store: string,
  targets: Iterable<string>,
  o: {
    fingerprint: string
    whole: string
    unread: Iterable<string>
    previous: StoreMeta | null
  },
): Promise<void> => {
  const slot = o.previous === null ? 0 : ((1 - o.previous.slot) as 0 | 1)
  /** `items` in rows of at most `CHUNK`; how many rows. */
  const chunked = async (
    items: Iterable<string>,
    name: (n: number) => string,
    json: (page: string[]) => { kind: string; targets?: string[]; places?: string[] },
  ): Promise<number> => {
    let n = 0
    let page: string[] = []
    const put = async (): Promise<void> => {
      await backend.call('kv.put', {
        ns: STATE_NAMESPACE,
        key: key(store, name(n)),
        json: json(page),
      })
      n += 1
      page = []
    }
    for (const item of items) {
      page.push(item)
      if (page.length >= CHUNK) await put()
    }
    if (page.length > 0) await put()
    return n
  }
  const chunks = await chunked(
    targets,
    (n) => `${slot}:${n}`,
    (page) => ({ kind: 'chunk', targets: page }),
  )
  const unreadChunks = await chunked(
    o.unread,
    (n) => `${slot}:u${n}`,
    (page) => ({ kind: 'unread', places: page }),
  )
  await backend.call('kv.put', {
    ns: STATE_NAMESPACE,
    key: key(store, 'meta'),
    json: {
      kind: 'meta',
      store,
      fingerprint: o.fingerprint,
      whole: o.whole,
      chunks,
      unreadChunks,
      slot,
    },
  })
  // The snapshot that was replaced is not needed any more.
  const old = [
    ...Array.from({ length: o.previous?.chunks ?? 0 }, (_, n) => `${o.previous!.slot}:${n}`),
    ...Array.from({ length: o.previous?.unreadChunks ?? 0 }, (_, n) => `${o.previous!.slot}:u${n}`),
  ]
  for (const name of old) {
    await backend.call('kv.delete', { ns: STATE_NAMESPACE, key: key(store, name) })
  }
}

// ---------------------------------------------------------------------------------------------
// complete

/** What the `@complete` place says of the old data when the move was completed. */
export interface Completed {
  /** There was no old data to move: the host said so (`markMoveComplete`). */
  none?: boolean
  /** The old data's fingerprint (one per store, by name) at that moment: for a person to compare. */
  fingerprint?: string
}

const encodeCompleted = (c: Completed): string =>
  JSON.stringify({
    v: 1,
    ...(c.none ? { none: true } : {}),
    ...(c.fingerprint === undefined ? {} : { fingerprint: c.fingerprint }),
  })

const decodeCompleted = (lastKey: unknown): Completed => {
  if (typeof lastKey !== 'string') return {}
  try {
    const j = asObject(JSON.parse(lastKey))
    if (!j) return {}
    return {
      ...(j.none === true ? { none: true } : {}),
      ...(typeof j.fingerprint === 'string' ? { fingerprint: j.fingerprint } : {}),
    }
  } catch {
    return {}
  }
}

/** The `@complete` place, or null while the move has not run to the end. */
export const readCompleted = async (backend: StorageBackend): Promise<Completed | null> => {
  const s = asObject(await backend.call('importState.get', { store: `${MOVE_NAME}:@complete` }))
  if (s === null || s.done !== true) return null
  return decodeCompleted(s.lastKey)
}

export const writeCompleted = async (backend: StorageBackend, c: Completed): Promise<void> => {
  await backend.call('importState.set', {
    store: `${MOVE_NAME}:@complete`,
    lastKey: encodeCompleted(c),
    done: true,
  })
}

/**
 * Whether the move ran to the end: every old store moved and checked - or the host said there was
 * nothing to move. A cheap question (one read of the new store; the old data is not opened) for the
 * host's start-up.
 */
export const isMoveComplete = async (backend: StorageBackend): Promise<boolean> =>
  (await readCompleted(backend)) !== null

/**
 * Say that there is nothing to move - a fresh install, or no old data in this browser - so that the
 * host has one flag to gate on (`isMoveComplete`). Writes nothing when the move is complete
 * already. Old data that turns up afterwards is never moved over what the new store holds by then.
 * Returns whether it wrote the marker. The caller must have LOOKED: "unknown" is never "none".
 */
export const markMoveComplete = async (backend: StorageBackend): Promise<boolean> => {
  if (await isMoveComplete(backend)) return false
  await writeCompleted(backend, { none: true })
  return true
}
