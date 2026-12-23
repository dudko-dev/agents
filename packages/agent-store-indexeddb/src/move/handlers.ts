// What each old store becomes. A handler plans one record: where it goes in the ports, how to write
// it (idempotent), how to read it back to compare. It is pure on the record (the same key and value
// always plan the same), so the check, which plans every record again, judges what the copy wrote -
// not what the copy decided at the time.
//
// Every key goes through `keyOf` (the contract's key rule): the id a moved record has IS the id the
// live store gives the same key. A record the ports have no place for is carried whole in `kv`
// (`legacy.<database>.<store>`), a field of a record that has no place is carried beside it
// (`leftover:<key>`): nothing the old databases held is dropped. What the old reader showed the
// person is never among the carried: a record is carried only when the old reader skipped it.
//
// The Dart move (`packages/agent-flutter/lib/src/store/migration/handlers.dart`) is the template;
// the differences are the old formats (IndexedDB records of the React app, not sembast) and the
// places listed in `plan.ts`.
import { base64ToBytes, bytesToBase64, storedBase64ToBytes, type StorageBackend } from '../ports.ts'
import { sha256HexAsync } from '../sha256.ts'
import { asObject, putBlob, readAllPages, INLINE_MAX_BYTES } from './backend.ts'
import { digestOf, plain, type Plain } from './canonical.ts'
import { breaksIdRules, generatedMessageId, keyOf, uniqueMessageIds } from './ids.ts'
import {
  Item,
  carryUnreadable,
  carryWhole,
  kvPart,
  leftoverPart,
  Target,
  type Part,
} from './item.ts'
import type { OldStore } from './source.ts'
import { legacyId } from '../ports.ts'
import { canResume } from '../resumable.ts'

/** Plain JSON that is an object. */
export type PlainObject = { [key: string]: Plain }

export const isObject = (v: unknown): v is PlainObject =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** What a handler reads old stores through: any store of any old database, or null (not there). */
export interface Sources {
  store(database: string, store: string): OldStore | null
}

/** The core's `parseSkillMarkdown`, passed in so that the move imports nothing of the app's core. */
export type ParseSkill = (
  markdown: string,
  files?: { path: string; content: string }[],
) => { name: string; description: string; content: string }

export interface Env {
  backend: StorageBackend
  sources: Sources
  parseSkill?: ParseSkill
}

/** One old store's plan. */
export abstract class Handler {
  readonly env: Env
  /** The step's name: `<database>.<store>` (what the places and the carried rows are named by). */
  readonly step: string

  constructor(env: Env, step: string) {
    this.env = env
    this.step = step
  }

  get backend(): StorageBackend {
    return this.env.backend
  }

  /** Before the old store is read for its plan: what the plan needs to know (reads only). */
  async prepare(): Promise<void> {}
  /** Before the first record of a run. */
  async begin(): Promise<void> {}
  /** Before the move saves its place: write what `Item.apply` held back. */
  async flush(): Promise<void> {}
  /** Before the check reads the new store. */
  async prepareVerify(): Promise<void> {}

  /**
   * Where a record goes in the order records are written (smaller first), or undefined: by key.
   * Used so that the new store's sequence numbers keep the order of the old modified times.
   */
  order?(key: IDBValidKey, value: unknown): number | undefined

  /** The plan of one record. */
  abstract plan(key: IDBValidKey, value: unknown): Promise<Item>

  /** A record the ports have no place for, held whole in `kv` (`legacy.<step>`). */
  carry(key: IDBValidKey, value: unknown, why: string): Item {
    return carryWhole(this.backend, this.step, key, value, why)
  }

  /** A record with a `Blob` that cannot be read: what is left, as `unreadable:<key>` (`item.ts`). */
  carryUnreadable(key: IDBValidKey, value: unknown, error: string): Item {
    return carryUnreadable(this.backend, this.step, key, value, error)
  }
}

/** A number JSON holds that a time can be: a whole number from 0. */
export const millisOf = (v: unknown): number | null =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= 8_640_000_000_000_000 ? v : null

/** What is said once of the fields a record has that the ports have no place for. */
export const leftoverNote = (rest: PlainObject): string =>
  `fields with no place in the ports are carried beside the record: ${Object.keys(rest).sort().join(', ')}`

/** The size of a record as JSON, near enough. */
export const weigh = (v: unknown): number => {
  try {
    return JSON.stringify(v)?.length ?? 0
  } catch {
    return 0
  }
}

// ---------------------------------------------------------------------------------------------
// agent-app-chats / chats: the saved conversations

export class ChatsHandler extends Handler {
  async plan(key: IDBValidKey, value: unknown): Promise<Item> {
    if (typeof key !== 'string') return this.carry(key, value, 'the key is not text')
    const raw = plain(value)
    if (!isObject(raw)) return this.carry(key, value, 'the record is not a chat')
    const k = keyOf(key)
    const rest: PlainObject = { ...raw }
    const notes: string[] = []

    // A field that is there and null is not a field that is missing: the ports have no null for
    // these, so the chat gets what a missing one gets, and the null is kept beside the chat.
    const nulls: string[] = []
    const wasNull = (field: string): boolean => {
      if (field in rest && rest[field] === null) {
        delete rest[field]
        nulls.push(field)
        return true
      }
      return false
    }

    let title = 'New chat'
    if (typeof rest.title === 'string') {
      title = rest.title
      delete rest.title
    } else {
      notes.push(`no title: given "New chat" (${key})`)
    }
    const takeMillis = (field: string): number => {
      const m = millisOf(rest[field])
      if (m !== null) {
        delete rest[field]
        return m
      }
      notes.push(`no usable ${field}: given 0 (${key})`)
      return 0
    }
    const createdAt = takeMillis('createdAt')
    const contentAt = takeMillis('updatedAt')
    let usage: Plain | undefined
    if (isObject(rest.totalUsage)) {
      usage = rest.totalUsage
      delete rest.totalUsage
    } else {
      wasNull('totalUsage')
    }
    let source: string | null = null
    if (typeof rest.source === 'string') {
      source = rest.source
      delete rest.source
    } else {
      wasNull('source')
    }
    if (rest.id === key) delete rest.id

    // The messages, by the contract's rules for an old chat. The id a message is given when it has
    // none is made from the chat's own `id` field, as the reference reads an old chat; the key is
    // what a record with no id of its own has.
    const chatId = typeof raw.id === 'string' && raw.id !== '' ? raw.id : key
    const list: Plain[] = Array.isArray(rest.messages) ? (rest.messages as Plain[]) : []
    if (Array.isArray(rest.messages)) delete rest.messages
    wasNull('messages')
    const skipped: Plain[] = []
    const ids: string[] = []
    const originals: (string | null)[] = []
    const bodies: PlainObject[] = []
    const places: number[] = []
    list.forEach((m, i) => {
      if (!isObject(m)) {
        skipped.push({ index: i, value: m })
        return
      }
      const given = m.id
      let id: string
      let original: string | null = null
      if (typeof given === 'string') {
        original = given
        id = breaksIdRules(given) ? legacyId(given) : given
      } else {
        id = generatedMessageId(chatId, i)
      }
      ids.push(id)
      originals.push(original)
      bodies.push(m)
      places.push(i)
    })
    const unique = uniqueMessageIds(ids)
    const idsLeft: Plain[] = []
    const rows: { msgId: string; legacyKey: string | null; json: Plain }[] = []
    let generated = 0
    let mapped = 0
    let repeated = 0
    for (let n = 0; n < bodies.length; n += 1) {
      const id = unique[n]!
      const original = originals[n]!
      let legacyKey: string | null = null
      if (original === null) {
        generated += 1
        // The id the message had (a number, say) is not text: it is kept beside the chat.
        const had = bodies[n]!.id
        if (had !== undefined && had !== null) idsLeft.push({ index: places[n]!, id: had })
      } else {
        const broke = ids[n] !== original
        if (broke) mapped += 1
        if (id !== ids[n]) repeated += 1
        // The row says the key it had only when its id is that key's encoding.
        if (broke && id === ids[n]) legacyKey = original
        else if (id !== original) idsLeft.push({ index: places[n]!, id: original })
      }
      rows.push({ msgId: id, legacyKey, json: { ...bodies[n]!, id } })
    }
    if (generated > 0) notes.push(`${generated} messages had no id: given one (${key})`)
    if (mapped > 0)
      notes.push(`${mapped} message ids had a control character or were empty (${key})`)
    if (repeated > 0) notes.push(`${repeated} message ids were repeated: made different (${key})`)
    if (skipped.length > 0) notes.push(`${skipped.length} messages were not objects, kept (${key})`)
    if (skipped.length > 0) rest['@messages'] = skipped
    if (idsLeft.length > 0) rest['@ids'] = idsLeft
    if (nulls.length > 0) rest['@nulls'] = nulls
    if (Object.keys(rest).length > 0) notes.push(leftoverNote(rest))

    const backend = this.backend
    const head = {
      id: k.id,
      legacyKey: k.legacyKey ?? null,
      title,
      createdAt,
      contentAt,
      usage: usage ?? null,
      source,
    }
    const part: Part = {
      target: new Target('chats', k.id),
      digest: digestOf({ ...head, messages: rows }),
      apply: async () => {
        await backend.call('chats.put', {
          id: k.id,
          title,
          createdAt,
          contentAt,
          ...(usage === undefined ? {} : { usage }),
          source,
          ...(k.legacyKey === undefined ? {} : { legacyKey: k.legacyKey }),
        })
        // What an earlier try, or anything else, left in the chat that the old one does not hold.
        const want = new Set(rows.map((r) => r.msgId))
        for (const r of await readAllPages(backend, 'messages.list', { chatId: k.id })) {
          if (!want.has(r.msgId as string)) {
            await backend.call('messages.delete', { chatId: k.id, msgId: r.msgId, contentAt })
          }
        }
        // Every message is written under the place it has in the old chat (1..n): a save of the
        // chat does not move what is where it is.
        for (let n = 0; n < rows.length; n += 1) {
          const r = rows[n]!
          await backend.call('messages.put', {
            chatId: k.id,
            msgId: r.msgId,
            ord: n + 1,
            json: r.json,
            contentAt,
            ...(r.legacyKey === null ? {} : { legacyKey: r.legacyKey }),
          })
        }
      },
      read: async () => {
        const h = asObject(await backend.call('chats.get', { id: k.id }))
        if (h === null) return null
        const back = await readAllPages(backend, 'messages.list', { chatId: k.id })
        return digestOf({
          id: h.id,
          legacyKey: h.legacyKey ?? null,
          title: h.title,
          createdAt: h.createdAt,
          contentAt: h.contentAt,
          usage: h.usage ?? null,
          source: h.source ?? null,
          messages: back.map((r) => ({
            msgId: r.msgId,
            legacyKey: r.legacyKey ?? null,
            json: r.json,
          })),
        })
      },
    }
    part.inner = () =>
      rows.map((r, n) => ({
        label: messageLabel(title, r.json),
        part: {
          target: new Target('messages', k.id, r.msgId),
          digest: digestOf(r),
          apply: async () => {
            await backend.call('messages.put', {
              chatId: k.id,
              msgId: r.msgId,
              ord: n + 1,
              json: r.json,
              contentAt,
              ...(r.legacyKey === null ? {} : { legacyKey: r.legacyKey }),
            })
          },
          read: async () => {
            const row = asObject(
              await backend.call('messages.get', { chatId: k.id, msgId: r.msgId }),
            )
            if (row === null) return null
            return digestOf({ msgId: row.msgId, legacyKey: row.legacyKey ?? null, json: row.json })
          },
        },
      }))
    const parts = [part]
    if (Object.keys(rest).length > 0) parts.push(leftoverPart(backend, this.step, key, rest))
    return new Item('migrated', parts, { notes, bytes: weigh(raw) })
  }
}

/** A message as a person can tell it: its chat, who wrote it and how it begins. */
const messageLabel = (title: string, json: Plain): string => {
  const m = isObject(json) ? json : {}
  const text = typeof m.content === 'string' ? m.content : ''
  return `${title}: ${typeof m.role === 'string' ? `${m.role}: ` : ''}${text.slice(0, 60)}`
}

// ---------------------------------------------------------------------------------------------
// agent-app / sessions: the agent's own transcript per session (`session.*`)

export class SessionsHandler extends Handler {
  /** An item is held to about this much per call. */
  static readonly CHUNK_BYTES = 1024 * 1024

  async plan(key: IDBValidKey, value: unknown): Promise<Item> {
    if (typeof key !== 'string') return this.carry(key, value, 'the key is not text')
    const items = plain(value)
    if (!Array.isArray(items)) return this.carry(key, value, 'the record is not a transcript')
    const id = keyOf(key).id
    const backend = this.backend

    // In calls of a bounded size: the first replaces the session, the rest are added to it.
    const chunks: Plain[][] = []
    let size = 0
    for (const item of items) {
      const w = weigh(item)
      if (chunks.length === 0 || size + w > SessionsHandler.CHUNK_BYTES) {
        chunks.push([])
        size = 0
      }
      chunks[chunks.length - 1]!.push(item)
      size += w
    }
    return new Item(
      'migrated',
      [
        {
          target: new Target('session', id),
          digest: digestOf({ id, items }),
          apply: async () => {
            if (chunks.length === 0) {
              await backend.call('session.replace', { sessionId: id, items: [] })
            }
            for (let i = 0; i < chunks.length; i += 1) {
              await backend.call(i === 0 ? 'session.replace' : 'session.append', {
                sessionId: id,
                items: chunks[i],
              })
            }
          },
          read: async () => {
            const back = await readAllPages(backend, 'session.read', { sessionId: id })
            return digestOf({ id, items: back.map((r) => r.json) })
          },
        },
      ],
      { bytes: weigh(items) },
    )
  }
}

// ---------------------------------------------------------------------------------------------
// agent-app / runs: the run checkpoints (`runs.*`)

// The rule of "a run a resume can continue" is one: `resumable.ts` (the port-backed run store of the
// app uses it too). Kept exported here for the tests that name it by this path.
export { canResume } from '../resumable.ts'

export class RunsHandler extends Handler {
  async plan(key: IDBValidKey, value: unknown): Promise<Item> {
    if (typeof key !== 'string') return this.carry(key, value, 'the key is not text')
    const snapshot = plain(value)
    if (!isObject(snapshot)) return this.carry(key, value, 'the record is not a run')
    const k = keyOf(key)
    // What the old reader makes of the record: a run whose status is not `complete` is listed as one
    // that can be resumed (`resumableOf`), and `resume` takes it when `resolveResume` does; a record
    // it cannot read (no status, say) is moved as it is, as a run that is not resumable.
    const readable = typeof snapshot.status === 'string'
    const status = readable ? (snapshot.status as string) : 'unknown'
    const resumable = readable && canResume(snapshot)
    const sessionId =
      typeof snapshot.sessionId === 'string' && snapshot.sessionId !== ''
        ? keyOf(snapshot.sessionId).id
        : null
    const backend = this.backend
    const view = {
      runId: k.id,
      legacyKey: k.legacyKey ?? null,
      sessionId,
      status,
      resumable,
      snapshot,
    }
    return new Item(
      'migrated',
      [
        {
          target: new Target('runs', k.id),
          digest: digestOf(view),
          apply: async () => {
            await backend.call('runs.save', {
              runId: k.id,
              ...(k.legacyKey === undefined ? {} : { legacyKey: k.legacyKey }),
              sessionId,
              status,
              resumable,
              snapshot,
            })
          },
          read: async () => {
            const r = asObject(await backend.call('runs.get', { runId: k.id }))
            if (r === null) return null
            return digestOf({
              runId: r.runId,
              legacyKey: r.legacyKey ?? null,
              sessionId: r.sessionId ?? null,
              status: r.status,
              resumable: r.resumable,
              snapshot: r.snapshot,
            })
          },
        },
      ],
      {
        notes: readable
          ? []
          : [`the old reader cannot read this run: moved as it is, not resumable (${key})`],
        bytes: weigh(snapshot),
      },
    )
  }
}

// ---------------------------------------------------------------------------------------------
// agent-app-memory / facts, agent-app-models / models: records of one shape

/** One keyed object as a row of one port: `memory.put` (the assistant's facts). */
export class FactsHandler extends Handler {
  async plan(key: IDBValidKey, value: unknown): Promise<Item> {
    if (typeof key !== 'string') return this.carry(key, value, 'the key is not text')
    const json = plain(value)
    if (!isObject(json)) return this.carry(key, value, 'the record is not a fact')
    const k = keyOf(key)
    const backend = this.backend
    return new Item(
      'migrated',
      [
        {
          target: new Target('memory', k.id),
          digest: digestOf({ id: k.id, legacyKey: k.legacyKey ?? null, json }),
          apply: async () => {
            await backend.call('memory.put', {
              id: k.id,
              json,
              ...(k.legacyKey === undefined ? {} : { legacyKey: k.legacyKey }),
            })
          },
          read: async () => {
            const row = asObject(await backend.call('memory.get', { id: k.id }))
            if (row === null) return null
            return digestOf({ id: row.id, legacyKey: row.legacyKey ?? null, json: row.json })
          },
        },
      ],
      { bytes: weigh(json) },
    )
  }
}

/** The model listings and the person's model choices: `kv` namespace `models`, one key per provider. */
export class ModelsHandler extends Handler {
  static readonly NAMESPACE = 'models'

  async plan(key: IDBValidKey, value: unknown): Promise<Item> {
    if (typeof key !== 'string') return this.carry(key, value, 'the key is not text')
    const json = plain(value)
    if (!isObject(json)) return this.carry(key, value, 'the record is not a models record')
    return new Item('migrated', [kvPart(this.backend, ModelsHandler.NAMESPACE, key, json)], {
      bytes: weigh(json),
    })
  }
}

// ---------------------------------------------------------------------------------------------
// localStorage: the settings and the time of the last backup

/** The `kv` namespace of the settings, and the keys the localStorage keys become. */
export const SETTINGS_NAMESPACE = 'settings'
export const LOCAL_KEYS = {
  'agent-app:settings': 'app',
  'agent-app:last-backup': 'last-backup',
} as const
/**
 * The settings' text as the move converted it, kept beside them: a window of the release before may
 * stay open and go on writing its own key, and what it changed is told against this.
 */
export const PREVIOUS_WINDOW_KEY = 'previous-window'

/**
 * The settings, copied VERBATIM: the text of the stored settings parsed as JSON and written as it
 * is (in the store's encoding: a key that starts with `@` gets one more, `encoding.ts`) - no default
 * filled in, no migration of an old version, no field added. A key that is not
 * set gives no row. What the app does with a missing field (a default, its migration) it does when
 * it reads, as it did before: this move decides nothing for the person. In particular the approval
 * mode: what the person never chose stays unchosen.
 */
export class LocalSettingsHandler extends Handler {
  async plan(key: IDBValidKey, value: unknown): Promise<Item> {
    const name = typeof key === 'string' ? (LOCAL_KEYS as Record<string, string>)[key] : undefined
    if (name === undefined) return this.carry(key, value, 'a key the move does not know')
    if (typeof value !== 'string') return this.carry(key, value, 'the value is not text')
    let json: Plain
    try {
      json = plain(JSON.parse(value))
    } catch {
      return this.carry(key, value, 'the text is not JSON: the old reader used its defaults')
    }
    if (name === 'app' && !isObject(json)) {
      return this.carry(
        key,
        value,
        'the settings are not an object: the old reader used its defaults',
      )
    }
    if (
      name === 'last-backup' &&
      !(typeof json === 'number' && Number.isFinite(json) && json >= 0)
    ) {
      return this.carry(key, value, 'the time of the last backup is not a number')
    }
    const parts = [kvPart(this.backend, SETTINGS_NAMESPACE, name, json)]
    if (name === 'app') {
      parts.push(kvPart(this.backend, SETTINGS_NAMESPACE, PREVIOUS_WINDOW_KEY, value))
    }
    return new Item('migrated', parts, { bytes: value.length })
  }
}

// ---------------------------------------------------------------------------------------------
// the files of the core's file system (`VirtualFileSystem`): `<namespace>:<path>` -> the file

/** A key of the core's file system as its namespace and path, or null. */
export const splitVfsKey = (key: IDBValidKey): { ns: string; path: string } | null => {
  if (typeof key !== 'string') return null
  const at = key.indexOf(':')
  return at <= 0 ? null : { ns: key.slice(0, at), path: key.slice(at + 1) }
}

/** A stored file of the core's file system, read as what the old reader reads: text or base64. */
export interface VfsFile {
  content: string
  encoding: 'utf8' | 'base64'
  mimeType: string | null
  rest: PlainObject
}

export const vfsFile = (value: unknown): VfsFile | null => {
  const raw = plain(value)
  if (!isObject(raw) || typeof raw.content !== 'string') return null
  const rest: PlainObject = { ...raw }
  const content = rest.content as string
  delete rest.content
  const encoding = rest.encoding === 'base64' ? 'base64' : 'utf8'
  if (rest.encoding === 'base64' || rest.encoding === 'utf8') delete rest.encoding
  let mimeType: string | null = null
  if (typeof rest.mimeType === 'string') {
    mimeType = rest.mimeType
    delete rest.mimeType
  }
  return { content, encoding, mimeType, rest }
}

const FILE_NS_BAD = /[:\u0000-\u001f\u007f]/

/**
 * The files of a core file system as the ports' catalogue: the namespace is `ns` (a file system
 * namespace other than `default` is `ns.<name>`), the path the old path as it is. The old modified
 * time cannot be held (the backend stamps its own): it is kept beside the file, with what the file
 * was when it was moved (`@moved`: its size and sha256), so that a later step can tell a file that
 * was changed since from one that was not.
 */
export class VfsFilesHandler extends Handler {
  readonly #ns: string

  constructor(env: Env, step: string, ns: string) {
    super(env, step)
    this.#ns = ns
  }

  order(_key: IDBValidKey, value: unknown): number | undefined {
    const t = isObject(value) ? millisOf((value as { updatedAt?: unknown }).updatedAt) : null
    return t ?? undefined
  }

  async plan(key: IDBValidKey, value: unknown): Promise<Item> {
    const at = splitVfsKey(key)
    if (at === null) return this.carry(key, value, 'the key has no file system namespace')
    const ns = at.ns === 'default' ? this.#ns : `${this.#ns}.${at.ns}`
    if ([...ns].length > 256 || FILE_NS_BAD.test(ns)) {
      return this.carry(key, value, 'the namespace is not one the ports take')
    }
    const file = vfsFile(value)
    if (file === null) return this.carry(key, value, 'the record is not a file')
    // What the old reader could open arrives, byte for byte; what it could not is set aside.
    const bytes =
      file.encoding === 'base64'
        ? storedBase64ToBytes(file.content)
        : new TextEncoder().encode(file.content)
    if (bytes === null) return this.carry(key, value, 'the content is not base64')
    const rest = file.rest
    if (rest.path === at.path) delete rest.path
    if (rest.size === bytes.length) delete rest.size
    const sha = await sha256HexAsync(bytes)
    // The old time stays in `rest` (`updatedAt`), as the Dart move leaves it; what the file was at
    // the move goes with it.
    rest['@moved'] = { size: bytes.length, sha256: sha }
    return filePart(this, key, {
      ns,
      path: at.path,
      mime: file.mimeType,
      encoding: file.encoding,
      bytes,
      sha,
      rest,
    })
  }
}

/** The plan of one file in the ports' catalogue (shared by the workspace, the core's files, voices). */
export const filePart = (
  h: Handler,
  key: IDBValidKey,
  f: {
    ns: string
    path: string
    mime: string | null
    encoding: 'utf8' | 'base64'
    bytes: Uint8Array
    sha: string
    rest: PlainObject
  },
): Item => {
  const backend = h.backend
  const k = keyOf(f.path)
  const inline = f.bytes.length <= INLINE_MAX_BYTES
  const digest = digestOf({
    ns: f.ns,
    path: k.id,
    legacyKey: k.legacyKey ?? null,
    mime: f.mime,
    encoding: f.encoding,
    size: f.bytes.length,
    sha256: f.sha,
  })
  const parts: Part[] = [
    {
      target: new Target('files', f.ns, k.id),
      digest,
      apply: async () => {
        const args: Record<string, unknown> = {
          ns: f.ns,
          path: k.id,
          mime: f.mime,
          encoding: f.encoding,
          ...(k.legacyKey === undefined ? {} : { legacyKey: k.legacyKey }),
        }
        if (inline) args.inline = bytesToBase64(f.bytes)
        else args.sha256 = await putBlob(backend, f.bytes)
        await backend.call('files.put', args)
      },
      read: async () => {
        const got = asObject(await backend.call('files.get', { ns: f.ns, path: k.id }))
        if (got === null) return null
        const held = got.inline
        const heldBytes = typeof held === 'string' ? base64ToBytes(held) : null
        const sha = heldBytes !== null ? await sha256HexAsync(heldBytes) : got.sha256
        return digestOf({
          ns: got.ns,
          path: got.path,
          legacyKey: got.legacyKey ?? null,
          mime: got.mime ?? null,
          encoding: got.encoding,
          size: got.size,
          sha256: sha,
        })
      },
    },
  ]
  const notes: string[] = []
  if (Object.keys(f.rest).length > 0) {
    parts.push(leftoverPart(backend, h.step, typeof key === 'string' ? key : String(key), f.rest))
    notes.push(leftoverNote(f.rest))
  }
  return new Item('migrated', parts, { notes, bytes: f.bytes.length })
}
