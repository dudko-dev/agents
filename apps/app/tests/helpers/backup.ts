import { createZip } from '../../src/files/zip.ts'
import { readZip } from '../../src/files/unzip.ts'
import type { BackupSkill, ModelChoices } from '../../src/backup/format.ts'
import type { KeysPlain } from '../../src/backup/keys.ts'
import type { BackupChat } from '../../src/backup/read.ts'
import type { RestoreTarget, StoredMemory } from '../../src/backup/restore.ts'
import type { BackupSource, SourceFileInfo } from '../../src/backup/write.ts'
import type { McpServerRecord } from '../../src/mcp/servers.ts'
import { VirtualFileSystem } from '@dudko.dev/agent-web'
import { LessonsStore } from '../../src/memory/lesson-store.ts'
import { FactsStore } from '../../src/memory/store.ts'
import type { Credential, ProviderId } from '../../src/providers/types.ts'
import { DEFAULT_SETTINGS, type AppSettings } from '../../src/state/settings.ts'

/** Obvious fakes: what a scan of a backup's bytes looks for. */
export const FAKE_KEY = 'AIza-test-key-backup-0001'
export const FAKE_HEADER = 'Bearer hdr-test-value-0002'

export interface MemoryFile {
  content: string | Uint8Array
  mimeType: string
  updatedAt: number
}

/**
 * A device in memory: every store a backup reads and a restore writes, as plain maps, with every
 * write counted - so a test can say "nothing was written".
 */
export class World {
  chats = new Map<string, BackupChat>()
  memory = new Map<string, StoredMemory[]>()
  settings: AppSettings = { ...DEFAULT_SETTINGS }
  models = new Map<ProviderId, ModelChoices>()
  skills = new Map<string, BackupSkill>()
  mcp: McpServerRecord[] = []
  headers = new Map<string, Record<string, string>>()
  /** The values of the sites' headers, by host. */
  sites = new Map<string, Record<string, string>>()
  files = new Map<string, MemoryFile>()
  credentials = new Map<ProviderId, Credential>()
  /** The assistant's notes: the app's own store, in this process's memory (Node has no IndexedDB). */
  facts = new FactsStore()
  /** Its lessons: the app's own store on a file system in this process's memory. */
  lessons = new LessonsStore(new VirtualFileSystem({ memory: true }))
  /** Writes a test started without waiting (`fullWorld`): a backup waits for them. */
  pending: Promise<unknown>[] = []
  writes: string[] = []
  /** Throw on the Nth write of a kind (a full disk), counting from 1. */
  failOn?: { kind: string; at: number }
  private seen = new Map<string, number>()
  private ids = 0

  private write(kind: string, what: string) {
    const n = (this.seen.get(kind) ?? 0) + 1
    this.seen.set(kind, n)
    if (this.failOn?.kind === kind && this.failOn.at === n) throw new Error('QuotaExceededError')
    this.writes.push(`${kind}:${what}`)
  }

  source(): BackupSource {
    return {
      chats: async () => [...this.chats.values()].map((c) => structuredClone(c)),
      settings: () => structuredClone(this.settings),
      models: async () => [...this.models.values()],
      skills: async () => [...this.skills.values()],
      mcp: () => structuredClone(this.mcp),
      facts: async () => {
        await this.facts.load()
        return this.facts.list()
      },
      lessons: async () =>
        (await Promise.all(this.pending), await this.lessons.list()).map((l) => ({
          name: l.name,
          description: l.description,
          content: l.content,
          origin: { ...l.origin!, kind: 'learned' as const },
        })),
      files: {
        list: async (): Promise<SourceFileInfo[]> =>
          [...this.files].map(([path, f]) => ({
            path,
            size:
              typeof f.content === 'string'
                ? new TextEncoder().encode(f.content).length
                : f.content.length,
            mimeType: f.mimeType,
            updatedAt: f.updatedAt,
          })),
        read: async (path) => {
          const f = this.files.get(path)
          if (!f) return undefined
          return typeof f.content === 'string'
            ? { bytes: new TextEncoder().encode(f.content), text: true }
            : { bytes: f.content, text: false }
        },
      },
      keys: async (): Promise<KeysPlain> => ({
        providers: Object.fromEntries(this.credentials),
        mcpHeaders: Object.fromEntries(this.headers),
        ...(this.sites.size ? { siteHeaders: Object.fromEntries(this.sites) } : {}),
      }),
    }
  }

  target(): RestoreTarget {
    const same = (a: string | Uint8Array, b: string | Uint8Array) => {
      const x = typeof a === 'string' ? new TextEncoder().encode(a) : a
      const y = typeof b === 'string' ? new TextEncoder().encode(b) : b
      return x.length === y.length && x.every((v, i) => v === y[i])
    }
    return {
      chats: {
        putMerged: async (id, merge) => {
          const record = merge(this.chats.get(id))
          this.write('chat', id)
          this.chats.set(id, record)
          return record
        },
        put: async (record) => {
          this.write('chat', record.id)
          this.chats.set(record.id, record)
        },
        delete: async (id) => {
          this.write('chat-delete', id)
          this.chats.delete(id)
        },
      },
      memory: {
        load: async (id) => this.memory.get(id) ?? [],
        replace: async (id, messages) => {
          this.write('memory', id)
          this.memory.set(id, messages)
        },
        clear: async (id) => {
          this.write('memory-clear', id)
          this.memory.delete(id)
        },
      },
      settings: {
        read: () => this.settings,
        write: (s) => {
          this.write('settings', '')
          this.settings = s
        },
      },
      models: {
        get: async (p) => this.models.get(p),
        put: async (c) => {
          this.write('models', c.provider)
          this.models.set(c.provider, c)
        },
        reset: async (p, before) => {
          if (before) this.models.set(p, before as ModelChoices)
          else this.models.delete(p)
        },
      },
      skills: {
        list: async () => [...this.skills.values()],
        save: async (skill, replace) => {
          if (this.skills.has(skill.name) && !replace) return 'exists'
          this.write('skill', skill.name)
          this.skills.set(skill.name, skill)
          return undefined
        },
        remove: async (name) => {
          this.write('skill-delete', name)
          this.skills.delete(name)
        },
      },
      mcp: {
        read: () => structuredClone(this.mcp),
        // As `writeRecords` does: a refused write answers false and leaves the list as it was.
        write: (records) => {
          try {
            this.write('mcp', String(records.length))
          } catch {
            return false
          }
          this.mcp = structuredClone(records)
          return true
        },
        setHeaders: async (id, headers) => {
          this.write('headers', id)
          this.headers.set(id, headers)
        },
        deleteHeaders: async (id) => {
          this.headers.delete(id)
        },
        newId: () => `restored-${++this.ids}-0000`,
      },
      sites: {
        hasHeaders: async (record) =>
          record.headers.every((n) => this.sites.get(record.host)?.[n] !== undefined),
        setHeaders: async (host, headers) => {
          this.write('site', host)
          this.sites.set(host, headers)
        },
        deleteHeaders: async (host) => {
          this.sites.delete(host)
        },
      },
      lessons: {
        names: async () => (await this.lessons.list()).map((l) => l.name),
        putBack: async (lesson) => {
          this.write('lesson', lesson.name)
          return this.lessons.putBack(lesson)
        },
        remove: async (name) => {
          await this.lessons.remove(name)
        },
      },
      facts: {
        list: async () => {
          await this.facts.load()
          return this.facts.list()
        },
        putBack: async (fact) => {
          this.write('fact', fact.id)
          const result = await this.facts.putBack(fact)
          return result.ok
            ? { ok: true, id: result.fact.id }
            : { ok: false, problem: result.problem }
        },
        remove: async (id) => {
          await this.facts.remove(id)
        },
      },
      files: {
        place: async (path, content, mimeType) => {
          const dir = path.slice(0, path.lastIndexOf('/'))
          const name = path.slice(path.lastIndexOf('/') + 1)
          const dot = name.lastIndexOf('.')
          const [stem, ext] = dot > 0 ? [name.slice(0, dot), name.slice(dot)] : [name, '']
          for (let n = 1; ; n++) {
            const candidate = n === 1 ? path : `${dir}/${stem}-${n}${ext}`
            const there = this.files.get(candidate)
            if (there && same(there.content, content)) return { path: candidate, written: false }
            if (there) continue
            this.write('file', candidate)
            this.files.set(candidate, { content, mimeType, updatedAt: 1 })
            return { path: candidate, written: true }
          }
        },
        delete: async (path) => {
          this.files.delete(path)
        },
      },
      credentials: {
        connected: async () => [...this.credentials.keys()],
        save: async (p, c) => {
          this.write('credential', p)
          this.credentials.set(p, c)
        },
        remove: async (p) => {
          this.credentials.delete(p)
        },
      },
    }
  }
}

/** A chat record of the React package's shape: a question, an answer with a tool call, usage. */
export const chatRecord = (id: string, updatedAt: number, text = 'What is 2+2?'): BackupChat => ({
  id,
  title: text,
  createdAt: updatedAt - 1000,
  updatedAt,
  messages: [
    {
      id: 'msg-0',
      role: 'user',
      content: text,
      pending: false,
      startedAt: updatedAt - 500,
      attachments: [
        {
          name: 'dot.png',
          mediaType: 'image/png',
          dataUrl: 'data:image/png;base64,iVBORw0KGgo=',
          path: '/attachments/dot.png',
          size: 8,
        },
      ],
    },
    {
      id: 'msg-1',
      role: 'assistant',
      content: '**4**',
      pending: false,
      startedAt: updatedAt - 500,
      steps: [
        {
          id: 's1',
          index: 1,
          total: 1,
          step: { id: 's1', description: 'Add' },
          text: '',
          reasoning: '',
          toolCalls: [
            { name: 'run_js', input: { code: '2+2' }, output: 4, ok: true, status: 'done' },
          ],
          status: 'done',
          blocked: false,
        },
      ],
      usage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 },
    },
  ],
  totalUsage: { inputTokens: 10, outputTokens: 2, totalTokens: 12 },
})

/** A device with something of everything, and its keys. */
export const fullWorld = (): World => {
  const w = new World()
  w.chats.set('chat-a', chatRecord('chat-a', 2_000_000))
  w.chats.set('chat-b', chatRecord('chat-b', 3_000_000, 'Hello'))
  w.settings = {
    ...DEFAULT_SETTINGS,
    language: 'de',
    roles: { chat: 'google' },
    approvalMode: 'ask-all',
  }
  w.models.set('google', { provider: 'google', overrides: { cheap: 'gemini-3.8-flash' } })
  w.skills.set('house-style', {
    name: 'house-style',
    description: 'How we write',
    content: '# House style\n\nShort sentences.',
    files: [{ path: 'notes/words.txt', content: 'plain' }],
  })
  w.mcp = [
    {
      id: 'srv-aaaa-0001',
      name: 'docs',
      url: 'https://mcp.example.com/mcp',
      auth: 'headers',
      headerNames: ['Authorization'],
      enabled: true,
      skills: false,
      apps: false,
      toolPermissions: {},
    },
    {
      id: 'srv-bbbb-0002',
      name: 'signin',
      url: 'https://other.example.com/mcp',
      auth: 'oauth',
      headerNames: [],
      enabled: true,
      skills: false,
      apps: false,
      toolPermissions: {},
    },
  ]
  w.headers.set('srv-aaaa-0001', { Authorization: FAKE_HEADER })
  w.files.set('/uploads/note.txt', { content: 'keep me', mimeType: 'text/plain', updatedAt: 5 })
  w.files.set('/media/pic.png', {
    content: new Uint8Array([137, 80, 78, 71, 1, 2, 3]),
    mimeType: 'image/png',
    updatedAt: 6,
  })
  w.credentials.set('google', { apiKey: FAKE_KEY })
  void w.facts.add('Prefers metric units', 'person')
  void w.facts.add('Works on a garden planner', 'assistant')
  w.pending.push(
    (async () => {
      await w.lessons.putBack(LESSON_CSV)
      await w.lessons.putBack(LESSON_DATES)
    })(),
  )
  return w
}

/** Two lessons of the assistant's (neutral): what `fullWorld` has in its notebook. */
export const LESSON_CSV = {
  name: 'csv-with-semicolons',
  description: 'When a CSV file uses semicolons between its columns',
  content: 'Load it with sql_load_file and pass the separator ";" from the first call.',
  origin: { kind: 'learned' as const, at: 1_000, revision: 1 },
}
export const LESSON_DATES = {
  name: 'dates-in-week-plans',
  description: 'When a week plan needs the dates of the days',
  content: 'Compute the dates with run_js from the date in the state, never by hand.',
  origin: {
    kind: 'learned' as const,
    at: 2_000,
    revision: 2,
    sources: ['https://example.com/docs'],
  },
}

export const bytesOf = async (parts: Uint8Array[]): Promise<Uint8Array> =>
  new Uint8Array(await new Blob(parts as BlobPart[]).arrayBuffer())

/** A backup's entries, changed by `edit`, written again (stored): a hand-made, altered backup. */
export const alter = async (
  archive: Uint8Array,
  edit: (entries: Map<string, Uint8Array>) => void,
): Promise<Uint8Array> => {
  const entries = new Map((await readZip(archive, { limits: LOOSE })).map((f) => [f.name, f.bytes]))
  edit(entries)
  const zip = await createZip(
    [...entries].map(([path, bytes]) => ({ path, bytes })),
    { compress: false },
  )
  return bytesOf(zip.parts)
}

const LOOSE = {
  maxArchiveBytes: 1e9,
  maxEntries: 70_000,
  maxFileBytes: 1e9,
  maxTotalBytes: 1e9,
  maxRatio: 1e9,
  ratioFloorBytes: 1e9,
}

export const asJson = (bytes: Uint8Array | undefined): unknown =>
  JSON.parse(new TextDecoder().decode(bytes))
export const jsonBytes = (value: unknown): Uint8Array =>
  new TextEncoder().encode(JSON.stringify(value))
