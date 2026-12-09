import type { PipelineDocument } from './types.js'
import { validatePipelineDocument } from './validate.js'

// A pipeline document handed from one page to another of the SAME ORIGIN through its shared
// storage (the app's "Open in Studio": agent.dudko.dev/app/ → agent.dudko.dev/studio/). A slot
// PER HANDOFF, named by an id the giver makes (`newStudioHandoffId`: a UUID) and puts in the
// address it opens (Studio's `/studio/import/<id>`), so two handoffs never take each other's
// document; written by the giver and taken - read AND removed - by the taker: a document is taken
// once, a stale one (older than STUDIO_HANDOFF_MAX_AGE_MS) is dropped unread, and what is taken
// is validated as any imported document (a secret value refused). The single slot of the first
// version (`STUDIO_HANDOFF_KEY`, `writeStudioHandoff` / `takeStudioHandoff`) stays readable: a
// page of an older app still hands through it. The storage is passed in (the page's
// `localStorage`): this module imports nothing and touches no global but `crypto.randomUUID`.

/** The storage key of the single slot of the first version (still read, see above). */
export const STUDIO_HANDOFF_KEY = 'dudko-agent:studio-handoff'

/** The prefix of a handoff's own slot: the key is the prefix and the handoff's id. */
export const STUDIO_HANDOFF_PREFIX = 'dudko-agent:studio-handoff:'

/** A handoff's id: a UUID in lower case, as `crypto.randomUUID()` makes it - nothing else. */
const HANDOFF_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

/** Whether `id` is a handoff id (and so may name a slot): a UUID exactly, never a path or a key. */
export const isStudioHandoffId = (id: unknown): id is string =>
  typeof id === 'string' && HANDOFF_ID.test(id)

/** The storage key of a handoff's slot; undefined for anything that is not a handoff id. */
export const studioHandoffKey = (id: string): string | undefined =>
  isStudioHandoffId(id) ? `${STUDIO_HANDOFF_PREFIX}${id}` : undefined

/** A new handoff id, from the platform's random source (`crypto.randomUUID`). */
export const newStudioHandoffId = (): string => globalThis.crypto.randomUUID()

/** How long a handed document waits to be taken (10 minutes). */
export const STUDIO_HANDOFF_MAX_AGE_MS = 10 * 60 * 1000

/** The longest record the slot holds (characters): a bigger document goes as a download. */
export const STUDIO_HANDOFF_MAX_CHARS = 1_000_000

/**
 * What a storage must offer (the Web Storage API's three methods; with `length` and `key`, as
 * `localStorage` has them, a write also clears the stale slots of handoffs nobody took).
 */
export interface HandoffStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
  readonly length?: number
  key?(index: number): string | null
}

/** The record a slot holds, as JSON - or undefined when the document cannot be handed. */
const recordOf = (document: PipelineDocument, now: number): string | undefined => {
  if (!validatePipelineDocument(document).ok) return undefined
  const record = JSON.stringify({ at: now, document })
  return record.length > STUDIO_HANDOFF_MAX_CHARS ? undefined : record
}

/** A slot's record read back: the document when it is fresh and validates. */
const documentOf = (raw: string | null, now: number): PipelineDocument | undefined => {
  if (!raw || raw.length > STUDIO_HANDOFF_MAX_CHARS) return undefined
  let record: { at?: unknown; document?: unknown }
  try {
    record = JSON.parse(raw) as typeof record
  } catch {
    return undefined
  }
  if (!record || typeof record !== 'object') return undefined
  if (typeof record.at !== 'number' || !(now - record.at >= 0)) return undefined
  if (now - record.at > STUDIO_HANDOFF_MAX_AGE_MS) return undefined
  const checked = validatePipelineDocument(record.document)
  return checked.ok ? (record.document as PipelineDocument) : undefined
}

/** Read and remove one slot: undefined when it is empty or the storage refuses. */
const takeSlot = (storage: HandoffStorage, key: string): string | null | undefined => {
  try {
    const raw = storage.getItem(key)
    storage.removeItem(key)
    return raw
  } catch {
    return undefined
  }
}

/**
 * Remove the handoff slots nobody took in time (stale, or not a record at all). Only keys under
 * `STUDIO_HANDOFF_PREFIX`; a storage without `length` / `key` is left as it is.
 */
export const sweepStudioHandoffs = (storage: HandoffStorage, now: number): number => {
  if (typeof storage.key !== 'function' || typeof storage.length !== 'number') return 0
  let removed = 0
  try {
    const keys: string[] = []
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i)
      if (key?.startsWith(STUDIO_HANDOFF_PREFIX)) keys.push(key)
    }
    for (const key of keys) {
      const raw = storage.getItem(key)
      let at: unknown
      try {
        at = (JSON.parse(raw ?? 'null') as { at?: unknown } | null)?.at
      } catch {
        at = undefined
      }
      const fresh = typeof at === 'number' && now - at >= 0 && now - at <= STUDIO_HANDOFF_MAX_AGE_MS
      if (!fresh) {
        storage.removeItem(key)
        removed++
      }
    }
  } catch {
    // a storage that refuses: nothing more to do
  }
  return removed
}

/**
 * Put a document in the slot of handoff `id` (a UUID: `newStudioHandoffId`). False when it cannot
 * be handed: the id is not a handoff id, the document does not validate, it is too big, or the
 * storage refused it (full, or off in a private window) - the giver offers the download then.
 * Stale slots of earlier handoffs are cleared first.
 */
export const writeStudioHandoffById = (
  storage: HandoffStorage,
  id: string,
  document: PipelineDocument,
  now: number,
): boolean => {
  const key = studioHandoffKey(id)
  if (!key) return false
  const record = recordOf(document, now)
  if (!record) return false
  sweepStudioHandoffs(storage, now)
  try {
    storage.setItem(key, record)
    return true
  } catch {
    return false
  }
}

/**
 * Take the document of handoff `id`: its slot is removed whatever it holds, and no other slot is
 * read. Undefined when `id` is not a handoff id, or the slot is empty, stale, not JSON, or does
 * not validate.
 */
export const takeStudioHandoffById = (
  storage: HandoffStorage,
  id: string,
  now: number,
): PipelineDocument | undefined => {
  const key = studioHandoffKey(id)
  if (!key) return undefined
  const raw = takeSlot(storage, key)
  return raw === undefined ? undefined : documentOf(raw, now)
}

/**
 * Put a document in the single slot of the first version (replacing what was there). False when
 * it cannot be handed. New givers use {@link writeStudioHandoffById}.
 */
export const writeStudioHandoff = (
  storage: HandoffStorage,
  document: PipelineDocument,
  now: number,
): boolean => {
  const record = recordOf(document, now)
  if (!record) return false
  try {
    storage.setItem(STUDIO_HANDOFF_KEY, record)
    return true
  } catch {
    return false
  }
}

/**
 * Take the document from the single slot of the first version: it is removed whatever it holds.
 * Undefined when there is none, it is stale, not JSON, or does not validate.
 */
export const takeStudioHandoff = (
  storage: HandoffStorage,
  now: number,
): PipelineDocument | undefined => {
  const raw = takeSlot(storage, STUDIO_HANDOFF_KEY)
  return raw === undefined ? undefined : documentOf(raw, now)
}
