// A backup made from, and put back into, a store through its PORTS only (`IStorageBackend`): the
// chats and their messages, the person's skills, the assistant's lessons and facts, the workspace's
// files. What the ports do not hold - the settings, the model choice, the MCP servers, the keys -
// is the app's: it hands those to `exportBackup` (`extras`) and takes them back from the result of
// `importBackup` (`sections`), and the guards of what they MEAN stay with it.
//
// Keys: a backup holds the ORIGINAL key of everything (a chat id, a file path, a skill name), never
// an encoding. Export writes `legacyKey ?? key`; import stores `legacyId(key)` and names the key
// as `legacyKey` where the id differs (README "Legacy keys"). The one exception is the id of a
// message whose original key has a control character or is empty: the id of a message in a backup
// has none, so the backup holds the store's id and the original in the chat's `legacyKeys`.
import { createHash } from 'node:crypto'
import { INLINE_MAX_BYTES, legacyId, type IStorageBackend } from '../src/contract.ts'
import { BACKUP_LIMITS, createBackupValidators, type BackupDef } from '../src/backup-spec.ts'
import {
  breaksIdRules,
  pathProblem,
  uniqueMessageIds,
  type IAppSection,
  type IBackupChat,
  type IBackupContent,
  type IBackupRead,
  type IKeysPlain,
  type Json,
  type JsonObject,
} from './backup.ts'

const validators = createBackupValidators()
const PAGE = 500
const PART_BYTES = 512 * 1024

// The namespace of the workspace's files in the catalogue (the app may name another).
export const WORKSPACE_NS = 'workspace'

export interface IPortOptions {
  owner?: string
  workspaceNs?: string
}

export interface IExportOptions extends IPortOptions {
  // What the ports do not hold, from the app.
  extras?: {
    settings?: IAppSection
    models?: IAppSection
    mcp?: JsonObject[]
    keys?: { plain: IKeysPlain; passphrase: string }
  }
}

// What did not go into the backup, said (a person is told; nothing is dropped silently).
export interface ISkipped {
  part: 'chats' | 'skills' | 'lessons' | 'facts' | 'files'
  key: string
  why: string
}

export interface IExported {
  content: IBackupContent
  skipped: ISkipped[]
  // What was done to make the backup whole, said in words (`message_id_repeated:<chat>`).
  notes: string[]
}

const args = (o: IPortOptions, a: Record<string, unknown>): Record<string, unknown> =>
  o.owner === undefined ? a : { ...a, owner: o.owner }

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64')
const unb64 = (text: string): Uint8Array => new Uint8Array(Buffer.from(text, 'base64'))

interface IPage<T> {
  items: T[]
  next?: string
}

async function* pages<T>(
  backend: IStorageBackend,
  op: string,
  base: Record<string, unknown>,
): AsyncGenerator<T> {
  let cursor: string | undefined
  for (;;) {
    const page = (await backend.call(op, {
      ...base,
      limit: PAGE,
      ...(cursor ? { cursor } : {}),
    })) as IPage<T>
    yield* page.items
    if (!page.next) return
    cursor = page.next
  }
}

interface IChatHeader {
  id: string
  title: string
  createdAt: number
  contentAt: number
  usage: JsonObject | null
  source: string | null
  legacyKey: string | null
  changeSeq: number
}
interface IMessage {
  msgId: string
  json: JsonObject
  legacyKey: string | null
}
interface IRecord {
  id: string
  json: JsonObject
  legacyKey: string | null
}
interface IFileHeader {
  path: string
  size: number
  mime: string | null
  encoding: 'utf8' | 'base64'
  sha256: string | null
  updatedAt: number
  legacyKey: string | null
}

const text = (bytes: Uint8Array): string | undefined => {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return undefined
  }
}

// The content of a store as a backup holds it.
export const exportBackup = async (
  backend: IStorageBackend,
  o: IExportOptions = {},
): Promise<IExported> => {
  const skipped: ISkipped[] = []
  const notes: string[] = []
  const ns = o.workspaceNs ?? WORKSPACE_NS
  const content: IBackupContent = {}

  const chats: IBackupChat[] = []
  for await (const h of pages<IChatHeader>(backend, 'chats.list', args(o, {}))) {
    // Each message by the id a backup gives it: the original key, but for a key that breaks the
    // rules of an id (the store's id, the key beside it in `legacyKeys`).
    const listed: { json: JsonObject; id: string; original?: string }[] = []
    for await (const m of pages<IMessage>(backend, 'messages.list', args(o, { chatId: h.id }))) {
      if (m.legacyKey !== null && breaksIdRules(m.legacyKey))
        listed.push({ json: m.json, id: m.msgId, original: m.legacyKey })
      else listed.push({ json: m.json, id: m.legacyKey ?? m.msgId })
    }
    // Two messages can come to one id (a key `50%` and an id `50%` the app made); none is dropped:
    // the later one is `<id>~<k>`.
    const unique = uniqueMessageIds(listed.map((m) => m.id))
    if (unique.some((id, i) => id !== listed[i]!.id))
      notes.push(`message_id_repeated:${h.legacyKey ?? h.id}`)
    const messages: JsonObject[] = listed.map((m, i) => ({ ...m.json, id: unique[i]! }))
    const legacyKeys: Record<string, string> = {}
    listed.forEach((m, i) => {
      if (m.original !== undefined) legacyKeys[unique[i]!] = m.original
    })
    const chat: IBackupChat = {
      id: h.legacyKey ?? h.id,
      title: h.title,
      createdAt: h.createdAt,
      contentAt: h.contentAt,
      ...(h.usage && typeof h.usage === 'object' ? { usage: h.usage } : {}),
      ...(h.source !== null ? { source: h.source } : {}),
      messages,
      ...(Object.keys(legacyKeys).length > 0 ? { legacyKeys } : {}),
    }
    const bad = validators.check('ChatRecord', chat)[0]
    if (bad) skipped.push({ part: 'chats', key: chat.id, why: bad })
    else chats.push(chat)
  }
  if (chats.length > 0) content.chats = chats

  const lists = [
    ['skills', 'skills', 'SkillRecord', 'name'],
    ['lessons', 'lessons', 'LessonRecord', 'name'],
    ['facts', 'memory', 'FactRecord', 'id'],
  ] as const
  for (const [part, port, def, key] of lists) {
    const out: JsonObject[] = []
    for await (const r of pages<IRecord>(backend, `${port}.list`, args(o, {}))) {
      const bad = validators.check(def as BackupDef, r.json)[0]
      const own = String(r.json[key])
      if (bad) skipped.push({ part, key: r.legacyKey ?? r.id, why: bad })
      else if (own !== (r.legacyKey ?? r.id))
        skipped.push({ part, key: r.legacyKey ?? r.id, why: 'its key is not the name in it' })
      else out.push(r.json)
    }
    if (out.length > 0) content[part] = out
  }

  const files: NonNullable<IBackupContent['files']> = []
  for await (const h of pages<IFileHeader>(backend, 'files.list', args(o, { ns }))) {
    const path = h.legacyKey ?? h.path
    const why = pathProblem(path)
    if (why) {
      skipped.push({ part: 'files', key: path, why })
      continue
    }
    if (h.size > BACKUP_LIMITS.maxFileBytes) {
      skipped.push({ part: 'files', key: path, why: 'it is larger than a backup takes' })
      continue
    }
    let bytes: Uint8Array
    if (h.sha256) {
      const blob = (await backend.call('blobs.get', args(o, { sha256: h.sha256 }))) as {
        data: string
      } | null
      if (!blob) {
        skipped.push({ part: 'files', key: path, why: 'its bytes are not in the store' })
        continue
      }
      bytes = unb64(blob.data)
    } else {
      const f = (await backend.call('files.get', args(o, { ns, path: h.path }))) as {
        inline: string | null
      } | null
      bytes = unb64(f?.inline ?? '')
    }
    const isText = h.encoding === 'utf8'
    if (isText && text(bytes) === undefined) {
      skipped.push({ part: 'files', key: path, why: 'it is kept as text but is not' })
      continue
    }
    files.push({
      path,
      mimeType: h.mime ?? 'application/octet-stream',
      text: isText,
      updatedAt: h.updatedAt,
      bytes,
    })
  }
  if (files.length > 0) content.files = files

  const { extras } = o
  if (extras?.settings) content.settings = extras.settings
  if (extras?.models) content.models = extras.models
  if (extras?.mcp && extras.mcp.length > 0) content.mcp = extras.mcp
  if (extras?.keys) content.keys = extras.keys
  return { content, skipped, notes }
}

export interface IImportOptions extends IPortOptions {
  // A skill the person has under that name is replaced (else theirs is kept).
  replaceSkills?: boolean
}

// An item that was not restored, said: its part, its key and why. Nothing stops at one item - the
// rest of its part and the other parts are still restored.
export interface IFailedItem {
  part: 'chats' | 'skills' | 'lessons' | 'facts' | 'files'
  key: string
  why: string
}

export interface IImported {
  chats?: { added: number; updated: number; kept: number }
  skills?: { added: number; replaced: number; kept: number }
  lessons?: { added: number; kept: number }
  facts?: { added: number; kept: number }
  files?: { added: number; renamed: number; same: number }
  // The sections the app applies itself (they are only handed on: what they mean is its).
  sections: {
    settings?: IAppSection
    models?: IAppSection
    mcp?: JsonObject[]
    keys?: IBackupRead['keys']
  }
  // Parts of the backup that were left out (they failed their checks) or another app's.
  leftOut: string[]
  // What was not restored: sections of another app (`app`), and the items the store refused or
  // failed on (`why`).
  skipped: (IBackupRead['skipped'][number] | IFailedItem)[]
}

// The key a store keeps for an original key, and the `legacyKey` that says so.
const keyed = (key: string): { id: string; legacyKey?: string } => {
  const id = legacyId(key)
  return id === key ? { id } : { id, legacyKey: key }
}

// A path beside the ones taken: `/a/report.md` -> `/a/report-2.md`.
const freeName = async (
  path: string,
  taken: (candidate: string) => Promise<boolean>,
): Promise<string> => {
  const slash = path.lastIndexOf('/')
  const name = path.slice(slash + 1)
  const dot = name.lastIndexOf('.')
  const ext = dot > 0 && name.length - dot <= 12 ? name.slice(dot) : ''
  const stem = ext ? name.slice(0, dot) : name
  for (let n = 2; n < 10_000; n += 1) {
    const candidate = `${path.slice(0, slash + 1)}${stem}-${n}${ext}`
    if (!(await taken(candidate))) return candidate
  }
  throw new Error(`no free name beside ${path}`)
}

// What went wrong with one item, in words.
const whyOf = (err: unknown): string =>
  err instanceof Error
    ? `${(err as { code?: unknown }).code ? `${String((err as { code?: unknown }).code)}: ` : ''}${err.message}`
    : String(err)

// A blob's bytes into the store, as `blobs.begin` says to: `complete` - the store has them (two
// paths with the same bytes, a file restored before), nothing to send; `incomplete` - parts are
// there, the upload goes on from the first one that is not (a part another uploader of other sizes
// left is found by the commit, and the set is then sent whole: a part written again replaces it);
// `new` - all of it. A blob another writer of the same bytes completes meanwhile is stored all the
// same.
const putBlob = async (
  backend: IStorageBackend,
  o: IPortOptions,
  sha: string,
  bytes: Uint8Array,
): Promise<void> => {
  const begun = (await backend.call(
    'blobs.begin',
    args(o, { sha256: sha, size: bytes.length }),
  )) as { state: 'new' | 'incomplete' | 'complete'; parts: number }
  if (begun.state === 'complete') return
  const send = async (from: number): Promise<void> => {
    for (let i = from, at = from * PART_BYTES; at < bytes.length; i += 1, at += PART_BYTES)
      await backend.call(
        'blobs.putPart',
        args(o, { sha256: sha, index: i, data: b64(bytes.subarray(at, at + PART_BYTES)) }),
      )
    await backend.call('blobs.commit', args(o, { sha256: sha }))
  }
  const from = begun.state === 'incomplete' ? begun.parts : 0
  const finish = async (): Promise<void> => {
    try {
      await send(from)
    } catch (err) {
      if (from === 0 || (err as { code?: unknown }).code !== 'blob_mismatch') throw err
      await send(0)
    }
  }
  try {
    await finish()
  } catch (err) {
    // A complete blob takes no more parts (`invalid_argument`): when it is these bytes that are
    // complete by now, there is nothing left to do.
    if ((err as { code?: unknown }).code !== 'invalid_argument') throw err
    const now = (await backend.call('blobs.has', args(o, { sha256: sha }))) as { exists: boolean }
    if (!now.exists) throw err
  }
}

export const importBackup = async (
  backend: IStorageBackend,
  read: IBackupRead,
  o: IImportOptions = {},
): Promise<IImported> => {
  const out: IImported = { sections: {}, leftOut: [], skipped: [...read.skipped] }
  const parts = [
    'chats',
    'skills',
    'lessons',
    'facts',
    'files',
    'mcp',
    'settings',
    'models',
    'keys',
  ] as const
  for (const part of parts) {
    const p = read[part]
    if (p && !p.ok) out.leftOut.push(part)
  }
  // One item at a time: what fails is said (`skipped`) and the rest goes on, the other parts too.
  const attempt = async (
    part: IFailedItem['part'],
    key: string,
    f: () => Promise<void>,
  ): Promise<boolean> => {
    try {
      await f()
      return true
    } catch (err) {
      out.skipped.push({ part, key, why: whyOf(err) })
      return false
    }
  }

  // Chats: of two with one id, the one whose content is newer stays (the stored one on a tie).
  // A chat the store does not have is saved as it is; one it has is REPLACED (the backup's view
  // saved over what is stored: `base` is what the store says of it now, and the chat's `changeSeq`
  // as read says nothing was saved since), never merged message by message - a restore is not the
  // second window of a conversation.
  if (read.chats?.ok) {
    const counts = { added: 0, updated: 0, kept: 0 }
    for (const chat of read.chats.value) {
      await attempt('chats', chat.id, async () => {
        const { id } = keyed(chat.id)
        const stored = (await backend.call('chats.get', args(o, { id }))) as IChatHeader | null
        if (stored && stored.contentAt >= chat.contentAt) {
          counts.kept += 1
          return
        }
        await backend.call(
          'messages.saveChat',
          args(o, {
            id,
            title: chat.title,
            createdAt: chat.createdAt,
            contentAt: chat.contentAt,
            ...(chat.usage ? { usage: chat.usage } : {}),
            ...(chat.source !== undefined ? { source: chat.source } : {}),
            messages: chat.messages.map((m) => ({ json: m })),
            ...(stored
              ? {
                  base: { contentAt: stored.contentAt, changeSeq: stored.changeSeq, known: [] },
                }
              : {}),
          }),
        )
        if (stored) counts.updated += 1
        else counts.added += 1
        // A message of an older store whose key breaks the rules of an id: the save has it under
        // its id; the key it had is written on its row, as the migration writes it. (The chat is
        // saved by now: a failure here says so and leaves it.)
        // A row keeps the key its id is the encoding of; a message whose id was made different from
        // another's (`<id>~2`) is not that, and the key it had stays in the backup only (said).
        const keys: [string, string][] = []
        for (const [msgId, original] of Object.entries(chat.legacyKeys ?? {})) {
          if (legacyId(original) === msgId) keys.push([msgId, original])
          else
            out.skipped.push({
              part: 'chats',
              key: chat.id,
              why: `the original key of the message ${msgId} is not kept on its row: its id was made different from another message's`,
            })
        }
        if (keys.length === 0) return
        try {
          const rows = new Map<string, IMessage & { ord: number }>()
          for await (const m of pages<IMessage & { ord: number }>(
            backend,
            'messages.list',
            args(o, { chatId: id }),
          ))
            rows.set(m.msgId, m)
          for (const [msgId, original] of keys) {
            const row = rows.get(msgId)
            if (!row || row.legacyKey === original) continue
            await backend.call(
              'messages.put',
              args(o, {
                chatId: id,
                msgId,
                ord: row.ord,
                json: row.json,
                contentAt: chat.contentAt,
                legacyKey: original,
              }),
            )
          }
        } catch (err) {
          out.skipped.push({
            part: 'chats',
            key: chat.id,
            why: `restored, but the original key of a message could not be written: ${whyOf(err)}`,
          })
        }
      })
    }
    out.chats = counts
  }

  if (read.skills?.ok) {
    const counts = { added: 0, replaced: 0, kept: 0 }
    for (const skill of read.skills.value) {
      const name = String(skill.name)
      await attempt('skills', name, async () => {
        const k = keyed(name)
        const own = (await backend.call('skills.get', args(o, { id: k.id }))) !== null
        if (own && !o.replaceSkills) {
          counts.kept += 1
          return
        }
        await backend.call('skills.put', args(o, { id: k.id, json: skill, legacyKey: k.legacyKey }))
        if (own) counts.replaced += 1
        else counts.added += 1
      })
    }
    out.skills = counts
  }
  // A lesson, a fact the store has stays as it is there (it may be newer).
  for (const [part, port, key] of [
    ['lessons', 'lessons', 'name'],
    ['facts', 'memory', 'id'],
  ] as const) {
    const p = read[part]
    if (!p?.ok) continue
    const counts = { added: 0, kept: 0 }
    for (const item of p.value) {
      await attempt(part, String(item[key]), async () => {
        const k = keyed(String(item[key]))
        if ((await backend.call(`${port}.get`, args(o, { id: k.id }))) !== null) {
          counts.kept += 1
          return
        }
        await backend.call(`${port}.put`, args(o, { id: k.id, json: item, legacyKey: k.legacyKey }))
        counts.added += 1
      })
    }
    out[part] = counts
  }

  // Files: one never replaces another. The same bytes are not written twice; a path that is
  // taken by other bytes gives its file a free name beside it.
  if (read.files?.ok) {
    const counts = { added: 0, renamed: 0, same: 0 }
    const wsNs = o.workspaceNs ?? WORKSPACE_NS
    const lookup = async (path: string): Promise<IFileHeader | null> =>
      (await backend.call(
        'files.get',
        args(o, { ns: wsNs, path: keyed(path).id }),
      )) as IFileHeader | null
    for (const f of read.files.value) {
      await attempt('files', f.path, async () => {
        const sha = createHash('sha256').update(f.bytes).digest('hex')
        const sameBytes = (h: IFileHeader & { inline?: string | null }): boolean =>
          h.sha256 !== null
            ? h.sha256 === sha
            : Buffer.from(h.inline ?? '', 'base64').equals(Buffer.from(f.bytes))
        let path = f.path
        let renamed = false
        const have = await lookup(path)
        if (have) {
          if (sameBytes(have as IFileHeader & { inline?: string | null })) {
            counts.same += 1
            return
          }
          path = await freeName(path, async (c) => (await lookup(c)) !== null)
          renamed = true
        }
        const k = keyed(path)
        const base = {
          ns: wsNs,
          path: k.id,
          mime: f.mimeType,
          encoding: f.text ? 'utf8' : 'base64',
          ...(k.legacyKey !== undefined ? { legacyKey: k.legacyKey } : {}),
        }
        if (f.bytes.length <= INLINE_MAX_BYTES) {
          await backend.call('files.put', args(o, { ...base, inline: b64(f.bytes) }))
        } else {
          await putBlob(backend, o, sha, f.bytes)
          await backend.call('files.put', args(o, { ...base, sha256: sha }))
        }
        counts.added += 1
        if (renamed) counts.renamed += 1
      })
    }
    out.files = counts
  }

  if (read.settings?.ok) out.sections.settings = read.settings.value
  if (read.models?.ok) out.sections.models = read.models.value
  if (read.mcp?.ok) out.sections.mcp = read.mcp.value
  if (read.keys) out.sections.keys = read.keys
  return out
}

export type { Json }
