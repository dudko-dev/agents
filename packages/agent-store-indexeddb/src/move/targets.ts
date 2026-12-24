// The rows of the new store the move wrote: how to list the ones a port can list (so that the rows
// it made can be counted, and told apart from the rows of others) and how to remove one - a row it
// wrote for a record the old database has lost since (a chat deleted between two runs). Only such a
// row is ever removed: the ports are shared with the app, and a row nobody here wrote is none of
// this move's to remove.
import type { StorageBackend } from '../ports.ts'
import { asObject, forEachPage, readAllPages } from './backend.ts'
import { Target } from './item.ts'

/**
 * Whether the rows of `group` can be listed (a session and a run cannot: the ports have no list of
 * them - what was written there is told by the snapshot the move keeps, `state.ts`).
 */
export const listable = (group: string): boolean =>
  group === 'chats' ||
  group === 'lessons' ||
  group === 'skills' ||
  group === 'memory' ||
  group === 'vectors' ||
  group.startsWith('kv:') ||
  group.startsWith('files:')

/** The rows of `group` in the new store, a page at a time (nothing held but the page). */
export const listGroup = async (
  backend: StorageBackend,
  group: string,
  each: (t: Target) => void,
): Promise<void> => {
  let op: string
  let args: Record<string, unknown> = {}
  let field: string
  let make: (v: string) => Target
  if (group === 'chats') {
    ;[op, field, make] = ['chats.list', 'id', (v) => new Target('chats', v)]
  } else if (group === 'lessons' || group === 'skills' || group === 'memory') {
    ;[op, field, make] = [`${group}.list`, 'id', (v) => new Target(group, v)]
  } else if (group === 'vectors') {
    ;[op, field, make] = ['vectors.list', 'textHash', (v) => new Target('vectors', v)]
  } else if (group.startsWith('kv:')) {
    const ns = group.slice(3)
    ;[op, args, field, make] = ['kv.list', { ns }, 'key', (v) => new Target('kv', ns, v)]
  } else if (group.startsWith('files:')) {
    const ns = group.slice(6)
    ;[op, args, field, make] = ['files.list', { ns }, 'path', (v) => new Target('files', ns, v)]
  } else {
    throw new Error(`${group} cannot be listed`)
  }
  await forEachPage(
    backend,
    op,
    (page) => {
      for (const row of page) {
        const v = row[field]
        if (typeof v === 'string') each(make(v))
      }
    },
    args,
  )
}

/**
 * Remove one row of the new store (a chat takes its messages with it). The vectors are not removed
 * one by one (the port has no such call): see `removeVectors`.
 *
 * A chat the move takes away leaves its transcript. That one is a record of the old store's own,
 * which the sessions step keeps or removes - a step that does not run again where its old store
 * did not change, not even when the chat comes back. `chats.delete` takes the transcript, so it
 * is written back (beside the chat's tombstone, where the scrub finds it).
 */
export const removeTarget = async (backend: StorageBackend, t: Target): Promise<void> => {
  switch (t.kind) {
    case 'chats': {
      const session = await readAllPages(backend, 'session.read', { sessionId: t.a })
      await backend.call('chats.delete', { id: t.a })
      if (session.length > 0) {
        const items = session.map((row) => row.json)
        await backend.call('session.replace', { sessionId: t.a, items })
      }
      break
    }
    case 'session':
      await backend.call('session.delete', { sessionId: t.a })
      break
    case 'runs':
      await backend.call('runs.delete', { runId: t.a })
      break
    case 'lessons':
    case 'skills':
    case 'memory':
      await backend.call(`${t.kind}.delete`, { id: t.a })
      break
    case 'kv':
      await backend.call('kv.delete', { ns: t.a, key: t.b })
      break
    case 'files':
      await backend.call('files.delete', { ns: t.a, path: t.b })
      break
    default:
      break
  }
}

/** A backend's refusal of an operation it does not have (`core.ts`, `validate.ts`). */
const unknownOp = (e: unknown, op: string): boolean => {
  const { code, message } = (e ?? {}) as { code?: unknown; message?: unknown }
  if (code !== 'invalid_argument') return false
  return message === `not implemented: ${op}` || message === `no such operation: ${op}`
}

/**
 * Forget the vectors' model this move set (`name`), once no vector of it is left: the port's
 * optional `vectors.forget`. A backend without it keeps the name, which changes nothing until the
 * vectors of another model are put (and they set their own).
 */
export const forgetModel = async (backend: StorageBackend, name: string): Promise<void> => {
  const now = asObject(await backend.call('vectors.model', {}))
  if (now?.model !== name) return
  // One vector left is enough: the rest need not be read.
  const items = asObject(await backend.call('vectors.list', { limit: 1 }))?.items
  if (!Array.isArray(items) || items.length > 0) return
  try {
    await backend.call('vectors.forget', {})
  } catch (e) {
    if (!unknownOp(e, 'vectors.forget')) throw e
  }
}

/**
 * Remove the vectors whose text hashes are `drop`, and no other: the port takes the list of what to
 * keep (`vectors.keep`), so the vectors it lists now, less `drop`, are what it is told to keep.
 * Returns how many vectors went.
 */
export const removeVectors = async (
  backend: StorageBackend,
  drop: ReadonlySet<string>,
): Promise<number> => {
  const keep: string[] = []
  let dropped = 0
  await listGroup(backend, 'vectors', (t) => {
    if (drop.has(t.a)) dropped += 1
    else keep.push(t.a)
  })
  if (dropped > 0) await backend.call('vectors.keep', { hashes: keep })
  return dropped
}
