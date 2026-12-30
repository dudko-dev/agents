import { IndexedDBVault } from '@dudko.dev/agent-web'
import type { ChatRecord } from '@dudko.dev/agent-web-react'
import { getWorkspace } from '../files/workspace.ts'
import { getLessonsStore } from '../memory/lesson-store.ts'
import { getFactsStore } from '../memory/store.ts'
import { readRecords, writeRecords } from '../mcp/records.ts'
import { modelsStore } from '../models/store.ts'
import { PROVIDER_IDS, isOnDeviceProvider, isServerProvider } from '../providers/types.ts'
import { BUILTIN_SKILLS } from '../skills/index.ts'
import { getSkillsStore } from '../skills/store.ts'
import { getModels, type ModelsRecord } from '../state/models-db.ts'
import { readSettings, writeSettings } from '../state/settings.ts'
import { deleteSiteHeaders, readSiteHeaders, setSiteHeaders } from '../state/site-keys.ts'
import { getChats, getSessions } from '../state/stores.ts'
import { requestPersistence } from '../state/use-connections.ts'
import {
  connectedProviders,
  getCredential,
  removeCredential,
  saveCredential,
} from '../state/vault.ts'
import { STORAGE, mcpHeadersRef } from '../storage.ts'
import type { ModelChoices } from './format.ts'
import type { KeysPlain } from './keys.ts'
import type { BackupChat } from './read.ts'
import type { RestoreTarget } from './restore.ts'
import type { BackupSource } from './write.ts'

/**
 * The backup's parts from the app's own stores, and back into them - each store through its own
 * module (`storage.ts` names every one): the React package's chat history, the core's memory,
 * the settings, the models store, the skills store, the MCP list, the assistant's notes and its
 * lessons, the workspace, the vault.
 *
 * Secrets: a provider's credential is decrypted (`getCredential`) and an MCP server's header
 * values read from the vault ONLY by `keys()`, which `makeBackup` calls only with a passphrase and
 * encrypts at once; a restored credential goes into the vault through `saveCredential` (what the
 * key form's connect calls), header values to the vault under the server's ref. Nothing of
 * either is in React state, Web Storage or a log.
 */
const vault = () => new IndexedDBVault({ dbName: STORAGE.core })
const skills = () => getSkillsStore(BUILTIN_SKILLS.map((s) => s.name))

const readHeaders = async (id: string, names: readonly string[]) => {
  const stored = await vault()
    .getSecret(mcpHeadersRef(id))
    .catch(() => undefined)
  if (!stored) return undefined
  try {
    const parsed = JSON.parse(stored) as Record<string, unknown>
    const headers: Record<string, string> = {}
    for (const name of names) if (typeof parsed[name] === 'string') headers[name] = parsed[name]
    return Object.keys(headers).length === names.length ? headers : undefined
  } catch {
    return undefined
  }
}

export const appBackupSource = (): BackupSource => ({
  chats: async () => {
    const store = getChats()
    const out: ChatRecord[] = []
    for (const summary of await store.list()) {
      const record = await store.get(summary.id)
      if (record) out.push(record)
    }
    return out
  },
  settings: () => readSettings(),
  models: async () => {
    const out: ModelChoices[] = []
    // Every built-in provider's record and every connected server's.
    const servers = (await connectedProviders()).filter(isServerProvider)
    for (const provider of [...PROVIDER_IDS, ...servers]) {
      // "Chat on this device": its models are this device's downloads, never in a backup.
      if (isOnDeviceProvider(provider)) continue
      const record = await getModels(provider)
      if (!record) continue
      const overrides = Object.fromEntries(
        Object.entries(record.overrides).filter(([, id]) => typeof id === 'string' && id),
      ) as ModelChoices['overrides']
      if (Object.keys(overrides).length === 0 && !record.imageModel) continue
      out.push({
        provider,
        overrides,
        ...(record.imageModel ? { imageModel: record.imageModel } : {}),
      })
    }
    return out
  },
  skills: async () => {
    const store = skills()
    await store.load()
    return store.getSnapshot().skills.map((s) => ({
      name: s.name,
      description: s.description,
      content: s.content,
      files: s.files.map((f) => ({ path: f.path, content: f.content })),
    }))
  },
  mcp: () => readRecords(),
  facts: async () => {
    const store = getFactsStore()
    await store.load()
    return store.list()
  },
  lessons: async () =>
    (await getLessonsStore().list()).map((s) => ({
      name: s.name,
      description: s.description,
      content: s.content,
      origin: { ...s.origin!, kind: 'learned' as const },
    })),
  files: {
    list: async () =>
      (await getWorkspace().list()).map((f) => ({
        path: f.path,
        size: f.size,
        mimeType: f.mimeType,
        updatedAt: f.updatedAt,
      })),
    read: async (path) => {
      const file = await getWorkspace().read(path)
      if (!file) return undefined
      if (file.encoding === 'utf8')
        return { bytes: new TextEncoder().encode(file.content), text: true }
      const bin = atob(file.content)
      const bytes = new Uint8Array(bin.length)
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i)
      return { bytes, text: false }
    },
  },
  keys: async (): Promise<KeysPlain> => {
    const providers: KeysPlain['providers'] = {}
    for (const id of await connectedProviders()) {
      // "Chat on this device" has no key, and its connection is this device's downloads.
      if (isOnDeviceProvider(id)) continue
      const credential = await getCredential(id)
      if (credential) providers[id] = credential
    }
    const mcpHeaders: KeysPlain['mcpHeaders'] = {}
    for (const record of readRecords()) {
      if (record.auth !== 'headers') continue
      const headers = await readHeaders(record.id, record.headerNames)
      if (headers) mcpHeaders[record.id] = headers
    }
    const siteHeaders: NonNullable<KeysPlain['siteHeaders']> = {}
    for (const record of readSettings().siteKeys ?? []) {
      const headers = await readSiteHeaders(record)
      if (headers) siteHeaders[record.host] = headers
    }
    return {
      providers,
      mcpHeaders,
      ...(Object.keys(siteHeaders).length ? { siteHeaders } : {}),
    }
  },
})

export const appRestoreTarget = (): RestoreTarget => {
  const history = getChats()
  const sessions = getSessions()
  const files = getWorkspace()
  return {
    chats: {
      putMerged: (id, merge) =>
        history.putMerged(
          id,
          (stored) => merge(stored as unknown as BackupChat | undefined) as unknown as ChatRecord,
        ) as unknown as Promise<BackupChat>,
      put: (record) => history.put(record as unknown as ChatRecord),
      delete: (id) => history.delete(id),
    },
    memory: {
      load: (id) => sessions.load(id),
      replace: (id, messages) => sessions.replace(id, messages),
      clear: (id) => sessions.clear(id),
    },
    settings: { read: readSettings, write: writeSettings },
    models: {
      get: (provider) => getModels(provider),
      put: (choices) => modelsStore.putChoices(choices.provider, choices),
      reset: (provider, before) =>
        modelsStore.putRecord(provider, before as ModelsRecord | undefined),
    },
    skills: {
      list: async () => {
        const store = skills()
        await store.load()
        return store.getSnapshot().skills.map((s) => ({
          name: s.name,
          description: s.description,
          content: s.content,
          files: s.files,
        }))
      },
      save: (skill, replace) =>
        skills().save({ ...skill, skipped: [], guessed: false }, { replace }),
      remove: (name) => skills().remove(name),
    },
    mcp: {
      read: readRecords,
      write: writeRecords,
      setHeaders: (id, headers) => vault().setSecret(mcpHeadersRef(id), JSON.stringify(headers)),
      deleteHeaders: (id) => vault().deleteSecret(mcpHeadersRef(id)),
      newId: () => globalThis.crypto.randomUUID(),
    },
    sites: {
      hasHeaders: async (record) => (await readSiteHeaders(record)) !== undefined,
      setHeaders: setSiteHeaders,
      deleteHeaders: deleteSiteHeaders,
    },
    lessons: {
      names: async () => (await getLessonsStore().list()).map((s) => s.name),
      putBack: (lesson) => getLessonsStore().putBack(lesson),
      remove: async (name) => {
        await getLessonsStore().remove(name)
      },
    },
    facts: {
      list: async () => {
        const store = getFactsStore()
        await store.load()
        return store.list()
      },
      putBack: async (fact) => {
        const result = await getFactsStore().putBack(fact)
        return result.ok ? { ok: true, id: result.fact.id } : { ok: false, problem: result.problem }
      },
      remove: async (id) => {
        await getFactsStore().remove(id)
      },
    },
    files: {
      place: async (path, content, mimeType) => {
        const dir = path.slice(0, path.lastIndexOf('/')) || '/'
        const before = new Set((await files.list(dir)).map((f) => f.path))
        const info = await files.place(path, content, { mimeType, own: true })
        return { path: info.path, written: !before.has(info.path) }
      },
      delete: async (path) => {
        await files.delete(path)
      },
    },
    credentials: {
      connected: connectedProviders,
      save: async (provider, credential) => {
        await saveCredential(provider, credential)
        requestPersistence()
      },
      remove: removeCredential,
    },
    pause: () => new Promise((resolve) => setTimeout(resolve, 0)),
  }
}

export { readLastBackup, writeLastBackup } from './last-backup.ts'
