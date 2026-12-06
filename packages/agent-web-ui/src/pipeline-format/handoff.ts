import type { PipelineDocument } from './types.js'
import { validatePipelineDocument } from './validate.js'

// A pipeline document handed from one page to another of the SAME ORIGIN through its shared
// storage (the app's "Open in Studio": agent.dudko.dev/app/ → agent.dudko.dev/studio/). One slot,
// written by the giver and taken - read AND removed - by the taker: a document is taken once,
// a stale one (older than STUDIO_HANDOFF_MAX_AGE_MS) is dropped unread, and what is taken is
// validated as any imported document (a secret value refused). The storage is passed in (the
// page's `localStorage`): this module imports nothing and touches no global.

/** The storage key of the slot. */
export const STUDIO_HANDOFF_KEY = 'dudko-agent:studio-handoff'

/** How long a handed document waits to be taken (10 minutes). */
export const STUDIO_HANDOFF_MAX_AGE_MS = 10 * 60 * 1000

/** The longest record the slot holds (characters): a bigger document goes as a download. */
export const STUDIO_HANDOFF_MAX_CHARS = 1_000_000

/** What a storage must offer (the Web Storage API's three methods). */
export interface HandoffStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

/**
 * Put a document in the slot (replacing what was there). False when it cannot be handed: it does
 * not validate, it is too big, or the storage refused it (full, or off in a private window) - the
 * giver offers the download then.
 */
export const writeStudioHandoff = (
  storage: HandoffStorage,
  document: PipelineDocument,
  now: number,
): boolean => {
  if (!validatePipelineDocument(document).ok) return false
  const record = JSON.stringify({ at: now, document })
  if (record.length > STUDIO_HANDOFF_MAX_CHARS) return false
  try {
    storage.setItem(STUDIO_HANDOFF_KEY, record)
    return true
  } catch {
    return false
  }
}

/**
 * Take the document from the slot: it is removed whatever it holds. Undefined when there is none,
 * it is stale, not JSON, or does not validate.
 */
export const takeStudioHandoff = (
  storage: HandoffStorage,
  now: number,
): PipelineDocument | undefined => {
  let raw: string | null
  try {
    raw = storage.getItem(STUDIO_HANDOFF_KEY)
    storage.removeItem(STUDIO_HANDOFF_KEY)
  } catch {
    return undefined
  }
  if (!raw || raw.length > STUDIO_HANDOFF_MAX_CHARS) return undefined
  let record: { at?: unknown; document?: unknown }
  try {
    record = JSON.parse(raw) as typeof record
  } catch {
    return undefined
  }
  if (typeof record.at !== 'number' || !(now - record.at >= 0)) return undefined
  if (now - record.at > STUDIO_HANDOFF_MAX_AGE_MS) return undefined
  const checked = validatePipelineDocument(record.document)
  return checked.ok ? (record.document as PipelineDocument) : undefined
}
