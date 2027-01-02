import { SITE_KEYS_MAX, type SiteKeyRecord } from '../agent/site-keys.ts'
import type { Fact, FactProblem } from '../memory/facts.ts'
import type { LessonProblem } from '../memory/lessons.ts'
import type { McpServerRecord } from '../mcp/servers.ts'
import { MCP_LIMITS, serverNameOf } from '../mcp/servers.ts'
import { isOnDeviceProvider, type Credential, type ProviderId } from '../providers/types.ts'
import { MAX_SERVERS } from '../providers/servers.ts'
import { LEGACY_PROVIDER, MAIN } from '../state/servers-migrate.ts'

const LEGACY = LEGACY_PROVIDER as unknown as ProviderId
import type { AppSettings } from '../state/settings.ts'
import type { BackupLesson, BackupSkill, ModelChoices } from './format.ts'
import { backupFiles, type BackupChat, type CheckedKeys, type OpenedBackup } from './read.ts'

/**
 * Writing a checked backup (`read.ts`) into the app's stores, after the person said so. Each part
 * is all or nothing: it was checked whole before anything is written, and a write that fails half
 * way (the browser's storage is full) undoes what that part wrote - the part is then `failed`,
 * and the others go on. Nothing of the person's is lost to a restore:
 *
 * - chats are merged by id: of two with one id, the one updated later stays;
 * - a file never replaces one: a name that is taken gets a free one beside it (`place`), and a
 *   file with the very same bytes is not written twice;
 * - a skill of a name the person has is replaced only when they said so;
 * - an MCP server already in the list (its address) stays as it is;
 * - a note the assistant has already is not added twice, and when the notes are full the rest is
 *   left out (counted, and said);
 * - a lesson of a name the assistant has here stays as it is here (it may be newer), and when the
 *   notebook is full the rest is left out (counted, and said);
 * - a provider connected here keeps its own key, and so does a site with headers of its own;
 * - a setting the backup sets replaces the one here, one it does not set stays; the model choices
 *   are the backup's (the dialog says so first);
 * - the models' fine settings are laid over the ones here: a model the backup does not name keeps
 *   its own.
 *
 * The keys go into the core's vault through the same call the key form's does (`save`).
 */
export interface StoredMemory {
  role: 'system' | 'user' | 'assistant'
  content: string
  ts?: number
}

export interface RestoreTarget {
  chats: {
    /** One read-and-write: `merge` gets the stored record and returns what to keep. */
    putMerged: (
      id: string,
      merge: (stored: BackupChat | undefined) => BackupChat,
    ) => Promise<BackupChat>
    put: (record: BackupChat) => Promise<void>
    delete: (id: string) => Promise<void>
  }
  /** The agent's memory of a chat (the core's `ContextStore`, by the chat's id). */
  memory: {
    load: (id: string) => Promise<StoredMemory[]>
    replace: (id: string, messages: StoredMemory[]) => Promise<void>
    clear: (id: string) => Promise<void>
  }
  settings: { read: () => AppSettings; write: (settings: AppSettings) => void }
  models: {
    get: (provider: ProviderId) => Promise<unknown>
    put: (choices: ModelChoices) => Promise<void>
    /** Put back what `get` gave (undefined: nothing was there). */
    reset: (provider: ProviderId, before: unknown) => Promise<void>
  }
  skills: {
    list: () => Promise<BackupSkill[]>
    /** Returns why not (nothing written then). */
    save: (skill: BackupSkill, replace: boolean) => Promise<string | undefined>
    remove: (name: string) => Promise<void>
  }
  mcp: {
    read: () => McpServerRecord[]
    /** False when the list was not stored (the browser refused it): the part fails, undone. */
    write: (records: McpServerRecord[]) => boolean
    setHeaders: (id: string, headers: Record<string, string>) => Promise<void>
    deleteHeaders: (id: string) => Promise<void>
    newId: () => string
  }
  /** The values of the sites' headers (`settings.siteKeys`), in the vault. */
  sites: {
    /** Whether this device has every value of the site. */
    hasHeaders: (record: SiteKeyRecord) => Promise<boolean>
    setHeaders: (host: string, headers: Record<string, string>) => Promise<void>
    deleteHeaders: (host: string) => Promise<void>
  }
  /** The assistant's lessons (`memory/lesson-store.ts`). */
  lessons: {
    names: () => Promise<string[]>
    /** Put one back, checked as any lesson (its revision and time kept). */
    putBack: (lesson: BackupLesson) => Promise<{ ok: true } | { ok: false; problem: LessonProblem }>
    remove: (name: string) => Promise<void>
  }
  /** The assistant's notes (`memory/store.ts`). */
  facts: {
    list: () => Promise<Fact[]>
    /** Put one back, checked as any new fact (its id kept when free). */
    putBack: (
      fact: Fact,
    ) => Promise<{ ok: true; id: string } | { ok: false; problem: FactProblem | 'missing' }>
    remove: (id: string) => Promise<void>
  }
  files: {
    /**
     * A new file: never over another (`Workspace.place`). Where it is, and whether it was
     * written (not: a file with these very bytes was there already).
     */
    place: (
      path: string,
      content: string | Uint8Array,
      mimeType: string,
    ) => Promise<{ path: string; written: boolean }>
    delete: (path: string) => Promise<void>
  }
  credentials: {
    connected: () => Promise<ProviderId[]>
    save: (provider: ProviderId, credential: Credential) => Promise<void>
    remove: (provider: ProviderId) => Promise<void>
  }
  /** The page gets a turn between two files. */
  pause?: () => Promise<void>
}

export interface RestoreChoice {
  chats: boolean
  settings: boolean
  models: boolean
  skills: boolean
  mcp: boolean
  /** The assistant's notes (added to what is kept here). */
  facts: boolean
  /** The assistant's lessons (added to what is kept here). */
  lessons: boolean
  files: boolean
  /** A skill of a name the person has is replaced (else theirs is kept). */
  replaceSkills: boolean
  /** The keys the passphrase opened (`checkKeys`); absent: no key is restored. */
  keys?: CheckedKeys
}

export type Outcome<T> = { ok: true; counts: T } | { ok: false }

export interface RestoreResult {
  chats?: Outcome<{ added: number; updated: number; kept: number }>
  files?: Outcome<{ added: number; renamed: number; same: number }>
  skills?: Outcome<{ added: number; replaced: number; kept: number }>
  /**
   * `allowed`: the "Always allow" choices the servers added bring back with them (their tools'
   * permissions come with the record) - said in the result, never taken silently.
   */
  mcp?: Outcome<{
    added: number
    kept: number
    signIn: number
    noHeaders: number
    allowed: number
  }>
  facts?: Outcome<{ added: number; kept: number; full: number }>
  lessons?: Outcome<{ added: number; kept: number; full: number }>
  models?: Outcome<{ restored: number }>
  settings?: Outcome<{ restored: number }>
  keys?: Outcome<{ added: number; kept: number }>
}

/** What the model remembers of a restored chat: exactly the transcript the person can read. */
export const memoryOf = (record: BackupChat): StoredMemory[] => {
  const messages = Array.isArray(record.messages) ? record.messages : []
  return messages.flatMap((m) => {
    const { role, content, error } = (m ?? {}) as {
      role?: unknown
      content?: unknown
      error?: unknown
    }
    if ((role !== 'user' && role !== 'assistant') || typeof content !== 'string') return []
    if (!content.trim() || error === true) return []
    return [{ role, content }]
  })
}

/** Run `part`; on a throw, `undo` what it did, and the part is `failed`. */
const allOrNothing = async <T>(
  part: (undo: (step: () => Promise<void>) => void) => Promise<T>,
): Promise<Outcome<T>> => {
  const undos: (() => Promise<void>)[] = []
  try {
    return { ok: true, counts: await part((step) => undos.push(step)) }
  } catch {
    for (const step of undos.reverse()) await step().catch(() => {})
    return { ok: false }
  }
}

const restoreChats = (chats: BackupChat[], target: RestoreTarget) =>
  allOrNothing(async (undo) => {
    const counts = { added: 0, updated: 0, kept: 0 }
    for (const chat of chats) {
      let before: BackupChat | undefined
      const written = await target.chats.putMerged(chat.id, (stored) => {
        before = stored
        return stored && stored.updatedAt >= chat.updatedAt ? stored : chat
      })
      if (written !== chat) {
        counts.kept += 1
        continue
      }
      const memory = await target.memory.load(chat.id)
      const previous = before
      undo(async () => {
        if (previous) await target.chats.put(previous)
        else await target.chats.delete(chat.id)
        if (memory.length) await target.memory.replace(chat.id, memory)
        else await target.memory.clear(chat.id)
      })
      await target.memory.replace(chat.id, memoryOf(chat))
      if (previous) counts.updated += 1
      else counts.added += 1
    }
    return counts
  })

const decodeText = (bytes: Uint8Array): string =>
  new TextDecoder('utf-8', { fatal: true }).decode(bytes)

const restoreFiles = (opened: OpenedBackup, target: RestoreTarget) =>
  allOrNothing(async (undo) => {
    const counts = { added: 0, renamed: 0, same: 0 }
    for await (const { info, bytes } of backupFiles(opened)) {
      const content = info.text ? decodeText(bytes) : bytes
      const placed = await target.files.place(info.path, content, info.mimeType)
      if (!placed.written) counts.same += 1
      else {
        undo(() => target.files.delete(placed.path))
        counts.added += 1
        if (placed.path !== info.path) counts.renamed += 1
      }
      if (target.pause) await target.pause()
    }
    return counts
  })

const restoreSkills = (skills: BackupSkill[], replace: boolean, target: RestoreTarget) =>
  allOrNothing(async (undo) => {
    const counts = { added: 0, replaced: 0, kept: 0 }
    const before = await target.skills.list()
    for (const skill of skills) {
      const own = before.find((s) => s.name === skill.name)
      if (own && !replace) {
        counts.kept += 1
        continue
      }
      const problem = await target.skills.save(skill, Boolean(own))
      if (problem) throw new Error(problem)
      undo(async () => {
        if (own) await target.skills.save(own, true)
        else await target.skills.remove(skill.name)
      })
      if (own) counts.replaced += 1
      else counts.added += 1
    }
    return counts
  })

const restoreMcp = (
  servers: McpServerRecord[],
  keys: CheckedKeys | undefined,
  target: RestoreTarget,
) =>
  allOrNothing(async (undo) => {
    const counts = { added: 0, kept: 0, signIn: 0, noHeaders: 0, allowed: 0 }
    const list = target.mcp.read()
    const next = [...list]
    for (const server of servers) {
      if (next.some((r) => r.url === server.url)) {
        counts.kept += 1
        continue
      }
      const id = next.some((r) => r.id === server.id) ? target.mcp.newId() : server.id
      const record: McpServerRecord = {
        ...server,
        id,
        name: serverNameOf(
          server.name,
          server.url,
          next.map((r) => r.name),
          true,
        ),
      }
      next.push(record)
      counts.added += 1
      counts.allowed += Object.values(record.toolPermissions).filter((p) => p === 'allow').length
      if (record.auth === 'oauth') counts.signIn += 1
      if (record.auth === 'headers') {
        const headers = keys?.mcpHeaders[server.id]
        if (headers) {
          undo(() => target.mcp.deleteHeaders(id))
          await target.mcp.setHeaders(id, headers)
        } else counts.noHeaders += 1
      }
    }
    if (next.length > MCP_LIMITS.maxServers) throw new Error('too many servers')
    if (counts.added > 0) {
      undo(async () => {
        target.mcp.write(list)
      })
      // Not stored (the site's storage full): the part fails - never "added" for a list that is
      // not there; its header values are taken back out of the vault by the undo.
      if (!target.mcp.write(next)) throw new Error('the server list could not be stored')
    }
    return counts
  })

const restoreFacts = (facts: Fact[], target: RestoreTarget) =>
  allOrNothing(async (undo) => {
    const counts = { added: 0, kept: 0, full: 0 }
    // The store checks each one as a new fact, in one transaction: a fact kept here already (the
    // same by `factKey`) is a duplicate, a full memory says so - neither is written.
    for (const fact of facts) {
      const put = await target.facts.putBack(fact)
      if (put.ok) {
        undo(() => target.facts.remove(put.id))
        counts.added += 1
      } else if (put.problem === 'duplicate') counts.kept += 1
      else if (put.problem === 'full' || put.problem === 'tokens') counts.full += 1
      else throw new Error(put.problem)
    }
    return counts
  })

const restoreLessons = (lessons: BackupLesson[], target: RestoreTarget) =>
  allOrNothing(async (undo) => {
    const counts = { added: 0, kept: 0, full: 0 }
    // A name the assistant has here is its lesson here: kept, never replaced by an older copy.
    const here = new Set(await target.lessons.names())
    for (const lesson of lessons) {
      if (here.has(lesson.name)) {
        counts.kept += 1
        continue
      }
      const put = await target.lessons.putBack(lesson)
      if (put.ok) {
        undo(() => target.lessons.remove(lesson.name))
        here.add(lesson.name)
        counts.added += 1
      } else if (put.problem === 'full') counts.full += 1
      else throw new Error(put.problem)
    }
    return counts
  })

const restoreModels = (models: ModelChoices[], target: RestoreTarget) =>
  allOrNothing(async (undo) => {
    // Never the choices of "Chat on this device": its models are the ones downloaded to the device the
    // backup was made on (`checkKeys` leaves its connection out the same way).
    models = models
      .filter((choices) => !isOnDeviceProvider(choices.provider))
      // The one "Local server" of a backup from before several servers is the first of them.
      .map((choices) => (choices.provider === LEGACY ? { ...choices, provider: MAIN } : choices))
    for (const choices of models) {
      const before = await target.models.get(choices.provider)
      undo(() => target.models.reset(choices.provider, before))
      await target.models.put(choices)
    }
    return { restored: models.length }
  })

/** The sites with keys here, and after them the backup's of other hosts. */
const mergeSites = (
  here: readonly SiteKeyRecord[],
  added: readonly SiteKeyRecord[],
): SiteKeyRecord[] =>
  [...here, ...added.filter((k) => !here.some((h) => h.host === k.host))].slice(0, SITE_KEYS_MAX)

const restoreKeys = (keys: CheckedKeys, target: RestoreTarget) =>
  allOrNothing(async (undo) => {
    const counts = { added: 0, kept: 0 }
    const here = await target.credentials.connected()
    for (const [id, credential] of Object.entries(keys.providers) as [ProviderId, Credential][]) {
      // A backup from before several servers: its "Local server" (`local`) is restored under its
      // old ref and moved when the app starts again (`moveLegacyServer`) - kept while the first
      // server is here.
      if (here.includes(id) || (id === LEGACY && here.includes(MAIN))) {
        counts.kept += 1
        continue
      }
      undo(() => target.credentials.remove(id))
      await target.credentials.save(id, credential)
      counts.added += 1
    }
    // A site's values go to the site as it is HERE (the settings are restored before the keys):
    // one that is not on the list, or sends other headers, takes none, and this device's stay.
    const sites = target.settings.read().siteKeys ?? []
    for (const [host, headers] of Object.entries(keys.siteHeaders ?? {})) {
      const record = sites.find((s) => s.host === host)
      const names = Object.keys(headers)
      if (record?.headers.length !== names.length) continue
      if (!record.headers.every((n) => names.includes(n))) continue
      if (await target.sites.hasHeaders(record)) {
        counts.kept += 1
        continue
      }
      undo(() => target.sites.deleteHeaders(host))
      await target.sites.setHeaders(host, headers)
      counts.added += 1
    }
    return counts
  })

type Fields = Record<string, unknown>

/** `to` with the fields of `from` that `names` lists: one `from` has no value of is unset. */
const lay = (to: object, from: object, names: Iterable<string>): Fields => {
  const out: Fields = { ...(to as Fields) }
  for (const name of names) {
    if (!Object.hasOwn(to, name) && !Object.hasOwn(from, name)) continue
    const value = (from as Fields)[name]
    if (value === undefined) delete out[name]
    else out[name] = value
  }
  return out
}

/**
 * The backup's settings over this device's. A setting the backup does not set stays as it is
 * here - one added after the backup was made, one left out of the file because nothing was
 * chosen, and every one the Flutter app has no word for - so a restore resets nothing, and makes
 * nothing looser, that the file says nothing of.
 */
const overDevice = (
  before: AppSettings,
  settings: AppSettings,
  opened: OpenedBackup,
): AppSettings => {
  const record = opened.settingsRecord ?? {}
  const flutter = opened.flutter
  const named = new Set(Object.keys(record))
  // What goes with another: why Search by meaning is off, which sites a chat added.
  if (named.has('semanticSearch') || named.has('semanticEngine')) named.add('semanticOff')
  if (named.has('egressAllow')) named.add('egressFromChat')
  // A backup from before there were three choices says only the switch: the choice goes with it,
  // or the one here would win over what the file says.
  if (named.has('voiceTurnsBargeIn') || named.has('voiceTurnsBargeInMode'))
    for (const name of ['voiceTurnsBargeIn', 'voiceTurnsBargeInMode']) named.add(name)
  named.delete('v')
  for (const name of flutter?.defaulted ?? []) named.delete(name)
  const out = lay(before, settings, named) as unknown as AppSettings

  // A record of several choices: each as the backup sets it. The Flutter app's role models are
  // such a record too (a tier on Auto, or of a provider that is not here, is not said).
  const several = ['roles', 'agentPrefs', ...(flutter ? ['roleModels'] : [])] as const
  for (const key of several as readonly ('roles' | 'agentPrefs' | 'roleModels')[]) {
    const inner = record[key]
    if (!inner || typeof inner !== 'object') continue
    const laid = lay(before[key] ?? {}, settings[key] ?? {}, Object.keys(inner))
    if (key === 'roles' || Object.keys(laid).length) Object.assign(out, { [key]: laid })
    else delete out[key]
  }

  if (flutter) {
    for (const name of flutter.defaulted as (keyof AppSettings)[])
      if (before[name] === undefined) Object.assign(out, { [name]: settings[name] })
    // Its list says which of ITS skills are off: one it does not know stays as it is here.
    if (named.has('skillsOff'))
      out.skillsOff = [
        ...before.skillsOff.filter((name) => !flutter.skillNames.includes(name)),
        ...settings.skillsOff,
      ]
  }

  // Search by meaning sends the person's text to the model that embeds it: on here, it keeps
  // that model unless the backup itself says it is on.
  if (out.semanticSearch && record.semanticSearch !== true) {
    const kept = ['embeddingModel', 'semanticEngine', 'semanticOff', 'deviceEmbeddingModel']
    const laid = lay(out, before, kept) as unknown as AppSettings
    laid.roles = lay(out.roles, before.roles, ['embeddings']) as AppSettings['roles']
    return laid
  }
  return out
}

/** Write what the person chose of a checked backup. Parts that were not chosen are untouched. */
export const restoreBackup = async (
  opened: OpenedBackup,
  choice: RestoreChoice,
  target: RestoreTarget,
): Promise<RestoreResult> => {
  const result: RestoreResult = {}
  if (choice.files && opened.files?.ok) result.files = await restoreFiles(opened, target)
  if (choice.chats && opened.chats?.ok)
    result.chats = await restoreChats(opened.chats.value, target)
  if (choice.skills && opened.skills?.ok)
    result.skills = await restoreSkills(opened.skills.value, choice.replaceSkills, target)
  if (choice.mcp && opened.mcp?.ok)
    result.mcp = await restoreMcp(opened.mcp.value, choice.keys, target)
  if (choice.facts && opened.facts?.ok)
    result.facts = await restoreFacts(opened.facts.value, target)
  if (choice.lessons && opened.lessons?.ok)
    result.lessons = await restoreLessons(opened.lessons.value, target)
  if (choice.models && opened.models?.ok)
    result.models = await restoreModels(opened.models.value, target)
  if (choice.settings && opened.settings?.ok) {
    const settings = opened.settings.value
    result.settings = await allOrNothing(async (undo) => {
      const before = target.settings.read()
      undo(async () => target.settings.write(before))
      // The servers here stay named as they are (their keys are kept): the backup's are added,
      // and a choice of models in use that a server here has none of comes from the backup.
      const restored = (s: (typeof settings.servers)[number]) => {
        const models = s.models ?? settings.servers.find((b) => b.id === s.id)?.models
        return models ? { ...s, models } : s
      }
      // The gateway's choice of models likewise: the one made here stays.
      const modelUse = { ...settings.modelUse, ...before.modelUse }
      // The models' fine settings: the backup's laid over the ones here, a model's whole.
      const modelTuning = { ...before.modelTuning, ...settings.modelTuning }
      // The sites with keys as the servers: a key here is kept, so its record stays as it is.
      const siteKeys =
        before.siteKeys || settings.siteKeys
          ? mergeSites(before.siteKeys ?? [], settings.siteKeys ?? [])
          : undefined
      target.settings.write({
        ...overDevice(before, settings, opened),
        ...(siteKeys ? { siteKeys } : {}),
        ...(Object.keys(modelUse).length ? { modelUse } : {}),
        ...(Object.keys(modelTuning).length ? { modelTuning } : {}),
        servers: [
          ...before.servers.map(restored),
          ...settings.servers.filter((s) => !before.servers.some((b) => b.id === s.id)),
        ].slice(0, MAX_SERVERS),
      })
      return { restored: 1 }
    })
  }
  if (choice.keys) result.keys = await restoreKeys(choice.keys, target)
  return result
}
