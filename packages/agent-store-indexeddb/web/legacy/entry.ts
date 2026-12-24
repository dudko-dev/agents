// The PREVIOUS release's storage code, as the app uses it, for the tests of the move
// (`e2e/move.spec.ts`). Bundled twice by `scripts/build-pages.mjs`:
//
// - `build/legacy.js` (`globalThis.__old`): the code AS IT IS in the tree - the core's file system,
//   run store, session store, vault and OAuth storage (`openAgentWebDB`, version 3), the chat
//   history (version 1). It writes the old data the move reads, and tries to open the old
//   databases the way the previous release does (to see that it is shut out).
// - `build/next.js` (`globalThis.__next`): the same sources with the two version constants the
//   release that switches to the new store sets (the core 3 -> 4, the chat history 1 -> 2): the
//   code that still has to read and write the keys, and that falls back to the old data when the
//   move did not complete.
//
// The four databases of the app's own (`agent-app-models`, `-memory`, `-voices`, `-knowledge`) are
// opened by the app with a plain `indexedDB.open(name, version)`: written here the same way, with
// the layout the app's code gives them (`apps/app/src/state/models-db.ts`, `memory/store.ts`,
// `voice-clone/clips.ts`, `knowledge/db.ts`).
//
// Test-only: never shipped, never part of the package's exports. Not type-checked by the package's
// `tsc` (it compiles other packages' sources, which have their own settings): `build:pages` bundles
// it, and the tests run it.
import { IndexedDBRunStore } from '../../../agent-web/src/memory/runs.ts'
import { IndexedDBStore } from '../../../agent-web/src/memory/sessions.ts'
import { VirtualFileSystem } from '../../../agent-web/src/files/vfs.ts'
import { VfsSkillStore } from '../../../agent-web/src/learning.ts'
import { VaultOAuthStorage } from '../../../agent-web/src/mcp/oauth.ts'
import { IndexedDBVault } from '../../../agent-web/src/secrets/vault.ts'
import { VaultCredentialStore } from '../../../agent-web/src/secrets/store.ts'
import { parseSkillMarkdown } from '../../../agent-web/src/skills.ts'
import { openAgentWebDB } from '../../../agent-web/src/storage/db.ts'
import { ChatHistoryStore } from '../../../agent-web-ui/src/chat-history.ts'
// The app's OWN modules that write to the old data, as the previous release has them (their imports
// reach the core only for the change notices: `core-shim.ts`).
import { dropKnowledgeVectors } from '../../../../apps/app/src/knowledge/drop.ts'
import { updateSettings } from '../../../../apps/app/src/state/settings.ts'

/** The versions this bundle opens each database at (read from the bundle's own code). */
declare const __VERSIONS__: {
  core: number
  chats: number
  models: number
  memory: number
  voices: number
  knowledge: number
}

export const DATABASES = {
  core: 'agent-app',
  files: 'agent-app-files',
  lessons: 'agent-app-lessons',
  skills: 'agent-app-skills',
  chats: 'agent-app-chats',
  models: 'agent-app-models',
  memory: 'agent-app-memory',
  voices: 'agent-app-voices',
  knowledge: 'agent-app-knowledge',
} as const

const done = (t: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    t.oncomplete = () => resolve()
    t.onerror = () => reject(t.error)
    t.onabort = () => reject(t.error ?? new Error('aborted'))
  })

const rawOpen = (
  name: string,
  version: number,
  stores: { name: string; keyPath?: string }[],
): Promise<IDBDatabase> =>
  new Promise((resolve, reject) => {
    const r = indexedDB.open(name, version)
    r.onupgradeneeded = () => {
      for (const s of stores) {
        // As the app's own code does it (an upgrade of a database that has the store is the next
        // release's to make idempotent: see the notes of the move).
        if (!r.result.objectStoreNames.contains(s.name)) {
          r.result.createObjectStore(s.name, s.keyPath ? { keyPath: s.keyPath } : undefined)
        }
      }
    }
    r.onsuccess = () => {
      const db = r.result
      db.onversionchange = () => db.close()
      resolve(db)
    }
    r.onerror = () => reject(r.error)
  })

const rawPut = async (db: IDBDatabase, store: string, value: unknown, key?: IDBValidKey) => {
  const t = db.transaction(store, 'readwrite')
  t.objectStore(store).put(value, key)
  await done(t)
}

const APP_OWN = {
  models: [{ name: 'models', keyPath: 'provider' }],
  memory: [{ name: 'facts', keyPath: 'id' }],
  voices: [{ name: 'clips', keyPath: 'name' }],
  knowledge: [
    { name: 'meta' },
    { name: 'docs', keyPath: 'id' },
    { name: 'chunks', keyPath: 'id' },
    { name: 'vectors', keyPath: 'id' },
  ],
} as const

const vec = (...n: number[]): Float32Array => new Float32Array(n)

/** About `mb` MB of base64 text of random bytes (a length that is a multiple of 4). */
const randomText = (mb: number): string => {
  const parts: string[] = []
  // One call of `getRandomValues` gives at most 65,536 bytes; a multiple of 3 keeps each piece whole base64.
  const bytes = new Uint8Array(3 * 21_845)
  let length = 0
  const want = Math.round(mb * 1024 * 1024)
  while (length < want) {
    crypto.getRandomValues(bytes)
    const text = btoa(String.fromCharCode(...bytes))
    parts.push(text)
    length += text.length
  }
  return parts.join('').slice(0, Math.floor(want / 4) * 4)
}

/** A run checkpoint as the run store keeps it. */
const runSnapshot = (runId: string, status: string, remaining: unknown[]) => ({
  runId,
  startedAt: 10,
  status,
  goal: 'g',
  sessionId: 'chat-1',
  plan: { steps: [] },
  remaining,
  trace: [],
  done: [],
  findings: [],
  usage: {},
  iterations: 1,
})

/** What the previous release has written when the move starts: a little of everything. */
export const seed = async (): Promise<void> => {
  const v = __VERSIONS__
  const chats = new ChatHistoryStore({ dbName: DATABASES.chats })
  await chats.put({
    id: 'chat-1',
    title: 'First chat',
    createdAt: 1_000,
    updatedAt: 5_000,
    messages: [
      { id: 'm1', role: 'user', content: 'hello', pending: false },
      { id: 'm2', role: 'assistant', content: 'hi there', pending: false },
    ],
    totalUsage: { inputTokens: 3, outputTokens: 4 },
  } as never)
  await chats.put({
    id: 'chat-odd',
    title: 'Odd one',
    createdAt: 2_000,
    updatedAt: 6_000,
    // no ids, a repeated id, an id with a control character, a field of no port
    messages: [
      { role: 'user', content: 'no id', pending: false },
      { id: 'dup', role: 'assistant', content: 'a', pending: false },
      { id: 'dup', role: 'user', content: 'b', pending: false },
      { id: 'bad\u0001id', role: 'assistant', content: 'c', pending: false },
    ],
    pinned: true,
    // a field that is there and null is not one that is missing
    source: null,
  } as never)
  await chats.put({
    id: 'bad\u0002chat',
    title: 'Control id',
    createdAt: 3,
    updatedAt: 4,
    messages: [],
  })

  const sessions = new IndexedDBStore({ dbName: DATABASES.core })
  await sessions.replace('chat-1', [
    { role: 'user', content: 'hello', ts: 1 },
    { role: 'assistant', content: 'hi there', ts: 2 },
  ])
  await sessions.replace('chat-big', [
    { role: 'user', content: 'x'.repeat(1_500_000), ts: 3 },
    { role: 'assistant', content: 'y'.repeat(1_500_000), ts: 4 },
    { role: 'user', content: 'short', ts: 5 },
  ])
  await sessions.replace('empty', [])

  const runs = new IndexedDBRunStore({ dbName: DATABASES.core, keepCompleted: true })
  await runs.onRunStart(runSnapshot('run-live', 'executing', [{ id: 's1' }]) as never)
  await runs.onRunStart(runSnapshot('run-done', 'complete', []) as never)

  // The workspace, with modified times of their own (written under the file system's own key).
  const work = new VirtualFileSystem({ dbName: DATABASES.files })
  await work.write('/notes/a.md', 'alpha', { mimeType: 'text/markdown' })
  await work.write('/img/p.png', new Uint8Array([137, 80, 78, 71, 1, 2, 3]), {
    mimeType: 'image/png',
  })
  await work.write(
    '/big.bin',
    new Uint8Array(200_000).map((_, i) => i % 251),
    {
      mimeType: 'application/octet-stream',
    },
  )
  await work.write('/notes/b.md', 'beta')
  const filesDb = await openAgentWebDB({ dbName: DATABASES.files })
  for (const [path, at] of [
    ['/notes/a.md', 3_000],
    ['/img/p.png', 1_000],
    ['/big.bin', 2_000],
    ['/notes/b.md', 4_000],
  ] as const) {
    const key = `default:${path}`
    const rec = (await filesDb.get('files', key)) as Record<string, unknown>
    await filesDb.put('files', { ...rec, updatedAt: at }, key)
  }

  // The lessons: one good (with its origin and an undo record), one that is not a skill, a stray file.
  const lessonsFs = new VirtualFileSystem({ dbName: DATABASES.lessons })
  const lessons = new VfsSkillStore(lessonsFs, '/lessons')
  await lessons.save({
    name: 'be-brief',
    description: 'Keep answers short',
    content: 'Answer in one line.',
    origin: { kind: 'learned', at: 77, revision: 2 },
  })
  await lessonsFs.write(
    '/undo/be-brief.json',
    JSON.stringify({
      name: 'be-brief',
      description: 'older',
      content: 'older text',
      origin: { kind: 'learned', at: 70, revision: 1 },
    }),
    { mimeType: 'application/json' },
  )
  await lessonsFs.write('/lessons/broken/SKILL.md', 'this is not a skill', {
    mimeType: 'text/markdown',
  })
  await lessonsFs.write('/lessons/be-brief/notes.txt', 'stray', { mimeType: 'text/plain' })

  // The person's skills.
  const skills = new VirtualFileSystem({ dbName: DATABASES.skills })
  await skills.write(
    '/my-skill/SKILL.md',
    '---\nname: my-skill\ndescription: "Does a thing"\n---\n\nSteps go here.\n',
    { mimeType: 'text/markdown' },
  )
  await skills.write('/my-skill/refs/a.md', 'reference text', { mimeType: 'text/plain' })
  await skills.write(
    '/other/SKILL.md',
    '---\nname: not-other\ndescription: "Named differently"\n---\n\nbody\n',
    { mimeType: 'text/markdown' },
  )

  // The vault: a provider key, an MCP server's headers, an OAuth token.
  const credentials = new VaultCredentialStore({ dbName: DATABASES.core })
  await credentials.setApiKey('openai', 'sk-test-openai')
  const vault = new IndexedDBVault({ dbName: DATABASES.core })
  await vault.setSecret('app:mcp:srv1:headers', JSON.stringify({ authorization: 'Bearer abc' }))
  await new VaultOAuthStorage({ dbName: DATABASES.core }).set(
    'mcp-oauth:https://mcp.example/tokens',
    JSON.stringify({ access_token: 'tok-1' }),
  )

  // The app's own databases.
  const models = await rawOpen(DATABASES.models, v.models, [...APP_OWN.models])
  await rawPut(models, 'models', {
    provider: 'openai',
    listing: { at: 9, models: [{ id: 'gpt' }] },
    overrides: { fast: 'gpt-mini' },
    imageModel: 'img-1',
  })
  models.close()
  const memory = await rawOpen(DATABASES.memory, v.memory, [...APP_OWN.memory])
  await rawPut(memory, 'facts', { id: 'f_1', text: 'likes tea', at: 5, by: 'person' })
  await rawPut(memory, 'facts', {
    id: 'f_2',
    text: 'works at night',
    at: 6,
    edited: 7,
    by: 'assistant',
  })
  memory.close()
  const voices = await rawOpen(DATABASES.voices, v.voices, [...APP_OWN.voices])
  await rawPut(voices, 'clips', {
    name: 'My voice',
    clip: new Blob([new Uint8Array([1, 2, 3, 4, 5])], { type: 'audio/webm' }),
    savedAt: 55,
  })
  voices.close()
  const knowledge = await rawOpen(DATABASES.knowledge, v.knowledge, [...APP_OWN.knowledge])
  await rawPut(knowledge, 'meta', 'embed-small', 'vectors')
  await rawPut(knowledge, 'meta', { format: 1 }, 'format')
  await rawPut(knowledge, 'docs', { id: 'doc1', title: 'd' })
  await rawPut(knowledge, 'chunks', { id: 'doc1:0', text: 't' })
  await rawPut(knowledge, 'vectors', {
    id: 'doc1:0',
    doc: 'doc1',
    model: 'embed-small',
    hash: 'h1',
    v: vec(1, 2, 3),
  })
  await rawPut(knowledge, 'vectors', {
    id: 'doc1:1',
    doc: 'doc1',
    model: 'embed-small',
    hash: 'h2',
    v: vec(0.5, -1, 4),
  })
  await rawPut(knowledge, 'vectors', {
    id: 'doc2:0',
    doc: 'doc2',
    model: 'embed-small',
    hash: 'h1',
    v: vec(1, 2, 3),
  })
  await rawPut(knowledge, 'vectors', {
    id: 'doc2:1',
    doc: 'doc2',
    model: 'embed-small',
    hash: 'h3',
    v: vec(9, 9, 9),
  })
  await rawPut(knowledge, 'vectors', {
    id: 'doc3:0',
    doc: 'doc3',
    model: 'other-model',
    hash: 'h4',
    v: vec(1, 1, 1),
  })
  knowledge.close()

  // localStorage: the settings (no approval mode: the person never chose one), the last backup, the
  // MCP list (stays where it is).
  localStorage.setItem(
    'agent-app:settings',
    JSON.stringify({ v: 5, theme: 'dark', autoScroll: false, servers: [] }),
  )
  localStorage.setItem('agent-app:last-backup', '1700000000000')
  localStorage.setItem(
    'agent-app:mcp-servers',
    JSON.stringify([{ id: 'srv1', url: 'https://mcp.example' }]),
  )
}

/** The raw rows of one store of one database, by key (for comparing what a move did not touch). */
export const dumpStore = async (
  database: string,
  store: string,
): Promise<{ key: unknown; value: unknown }[]> => {
  const db: IDBDatabase = await new Promise((resolve, reject) => {
    const r = indexedDB.open(database)
    r.onsuccess = () => resolve(r.result)
    r.onerror = () => reject(r.error)
  })
  try {
    if (!db.objectStoreNames.contains(store)) return []
    const t = db.transaction(store, 'readonly')
    const keys = await new Promise<IDBValidKey[]>((res, rej) => {
      const q = t.objectStore(store).getAllKeys()
      q.onsuccess = () => res(q.result)
      q.onerror = () => rej(q.error)
    })
    const out: { key: unknown; value: unknown }[] = []
    for (const key of keys) {
      const value = await new Promise<unknown>((res, rej) => {
        const q = t.objectStore(store).get(key)
        q.onsuccess = () => res(q.result)
        q.onerror = () => rej(q.error)
      })
      // A CryptoKey is compared by what it is, not by its bytes (it has none we may read).
      out.push({
        key,
        value:
          typeof CryptoKey !== 'undefined' && value instanceof CryptoKey
            ? { cryptoKey: value.algorithm, extractable: value.extractable }
            : value instanceof Float32Array
              ? Array.from(value)
              : value,
      })
    }
    return out
  } finally {
    db.close()
  }
}

/**
 * Try to open every old database the way THIS bundle's code does. `ok`, or the name of the error
 * (`VersionError` is a database that is at a higher version than this code opens: shut out).
 */
export const tryOpenAll = async (): Promise<Record<string, string>> => {
  const v = __VERSIONS__
  const out: Record<string, string> = {}
  const attempt = async (name: string, open: () => Promise<unknown>): Promise<void> => {
    try {
      await open()
      out[name] = 'ok'
    } catch (e) {
      out[name] = (e as { name?: string }).name ?? String(e)
    }
  }
  for (const name of [DATABASES.core, DATABASES.files, DATABASES.lessons, DATABASES.skills]) {
    await attempt(name, () => openAgentWebDB({ dbName: name }))
  }
  await attempt(DATABASES.chats, () => new ChatHistoryStore({ dbName: DATABASES.chats }).list())
  await attempt(DATABASES.models, async () =>
    (await rawOpen(DATABASES.models, v.models, [...APP_OWN.models])).close(),
  )
  await attempt(DATABASES.memory, async () =>
    (await rawOpen(DATABASES.memory, v.memory, [...APP_OWN.memory])).close(),
  )
  await attempt(DATABASES.voices, async () =>
    (await rawOpen(DATABASES.voices, v.voices, [...APP_OWN.voices])).close(),
  )
  await attempt(DATABASES.knowledge, async () =>
    (await rawOpen(DATABASES.knowledge, v.knowledge, [...APP_OWN.knowledge])).close(),
  )
  return out
}

/** The vault as this bundle's code reads and writes it: the keys must still be there and usable. */
export const keys = {
  read: async () => ({
    openai: await new VaultCredentialStore({ dbName: DATABASES.core }).getApiKey('openai'),
    headers: await new IndexedDBVault({ dbName: DATABASES.core }).getSecret('app:mcp:srv1:headers'),
    token: await new VaultOAuthStorage({ dbName: DATABASES.core }).get(
      'mcp-oauth:https://mcp.example/tokens',
    ),
  }),
  write: async (suffix: string) => {
    await new VaultCredentialStore({ dbName: DATABASES.core }).setApiKey(
      'anthropic',
      `sk-new-${suffix}`,
    )
    await new VaultOAuthStorage({ dbName: DATABASES.core }).set(
      'mcp-oauth:https://mcp.example/tokens',
      JSON.stringify({ access_token: `tok-${suffix}` }),
    )
    return {
      anthropic: await new VaultCredentialStore({ dbName: DATABASES.core }).getApiKey('anthropic'),
      token: await new VaultOAuthStorage({ dbName: DATABASES.core }).get(
        'mcp-oauth:https://mcp.example/tokens',
      ),
    }
  },
}

/** The workspace as this bundle's own file system writes and reads it. */
export const workspace = {
  write: async (path: string, content: string, encoding: 'utf8' | 'base64'): Promise<void> => {
    await new VirtualFileSystem({ dbName: DATABASES.files }).write(path, content, { encoding })
  },
  read: (path: string) => new VirtualFileSystem({ dbName: DATABASES.files }).read(path),
}

/** What this bundle's code reads of the OLD data (the fallback after a move that did not complete). */
export const readOldData = async () => {
  const chats = new ChatHistoryStore({ dbName: DATABASES.chats })
  const sessions = new IndexedDBStore({ dbName: DATABASES.core })
  const work = new VirtualFileSystem({ dbName: DATABASES.files })
  return {
    chats: (await chats.list()).map((c) => c.id).sort(),
    session: await sessions.load('chat-1'),
    files: (await work.list('/')).map((f) => f.path).sort(),
  }
}

/** A change to the old data by the code of THIS bundle (a person deleting a chat or a file). */
/** The file system of the person's skills, as the previous release writes it. */
export const skills = (): VirtualFileSystem => new VirtualFileSystem({ dbName: DATABASES.skills })

export const mutate = {
  /** A chat of one message, saved by the code of THIS bundle. */
  putChat: (id: string, content: string): Promise<unknown> =>
    new ChatHistoryStore({ dbName: DATABASES.chats }).put({
      id,
      title: content,
      createdAt: 9_000,
      updatedAt: 9_000,
      messages: [{ id: 'n1', role: 'user', content, pending: false }],
    } as never),
  deleteChat: (id: string) => new ChatHistoryStore({ dbName: DATABASES.chats }).delete(id),
  /** What a run adds to a transcript, with no chat saved. */
  appendSession: (id: string, content: string): Promise<void> =>
    new IndexedDBStore({ dbName: DATABASES.core }).append(id, { role: 'user', content }),
  /** A turn in a chat, later than anything done so far: the transcript gets it, and the chat. */
  sayInChat: async (id: string, content: string): Promise<void> => {
    await new IndexedDBStore({ dbName: DATABASES.core }).append(id, { role: 'user', content })
    const chats = new ChatHistoryStore({ dbName: DATABASES.chats })
    const at = Date.now() + 60_000
    const before = await chats.get(id)
    await chats.put({
      id,
      title: id,
      createdAt: before?.createdAt ?? at,
      updatedAt: at,
      messages: [...(before?.messages ?? []), { id: content, role: 'user', content }],
    } as never)
  },
  deleteFile: (path: string) => new VirtualFileSystem({ dbName: DATABASES.files }).delete(path),
  /** `count` more facts of the assistant's memory (`g_00`, `g_01`, ...): a store with some length. */
  addFacts: async (count: number): Promise<void> => {
    const db = await rawOpen(DATABASES.memory, __VERSIONS__.memory, [...APP_OWN.memory])
    for (let i = 0; i < count; i += 1) {
      const n = String(i).padStart(2, '0')
      await rawPut(db, 'facts', { id: `g_${n}`, text: `fact ${n}`, at: 100 + i, by: 'person' })
    }
    db.close()
  },
  /** One file of about `mb` MB in the workspace (a measurement of the blob step, not a test of it). */
  addBigFile: async (path: string, mb: number): Promise<void> => {
    const chunk = btoa(
      String.fromCharCode(...Array.from({ length: 3000 }, (_, i) => (i * 7) % 251)),
    )
    const content = chunk.repeat(Math.ceil((mb * 1024 * 1024) / 3000))
    const db = await openAgentWebDB({ dbName: DATABASES.files })
    await db.put(
      'files',
      {
        path,
        content,
        encoding: 'base64',
        mimeType: 'application/octet-stream',
        size: (content.length / 4) * 3,
        updatedAt: 500,
      },
      `default:${path}`,
    )
    db.close()
  },
  /**
   * A chat of about `mb` MB of text that does not compress (the browser compresses what it stores:
   * a megabyte of one letter takes a few kilobytes), saved by the code of THIS bundle - the app
   * saving a chat.
   */
  addBigChat: async (id: string, mb: number): Promise<void> => {
    await new ChatHistoryStore({ dbName: DATABASES.chats }).put({
      id,
      title: 'Big',
      createdAt: 1,
      updatedAt: 2,
      messages: [{ id: 'b1', role: 'user', content: randomText(mb), pending: false }],
    } as never)
  },
  /** A workspace file of about `mb` MB of bytes that do not compress (base64 of random bytes). */
  addRandomFile: async (path: string, mb: number): Promise<void> => {
    const db = await openAgentWebDB({ dbName: DATABASES.files })
    const content = randomText(mb)
    await db.put(
      'files',
      {
        path,
        content,
        encoding: 'base64',
        mimeType: 'application/octet-stream',
        size: (content.length / 4) * 3,
        updatedAt: 500,
      },
      `default:${path}`,
    )
    db.close()
  },
  /** A run checkpoint written as it is given (a field changed or taken away: what a store may hold). */
  putRun: async (
    runId: string,
    change: (snapshot: Record<string, unknown>) => void,
  ): Promise<void> => {
    const snapshot = runSnapshot(runId, 'executing', [{ id: 's1' }]) as Record<string, unknown>
    change(snapshot)
    const db = await openAgentWebDB({ dbName: DATABASES.core })
    // The core's connection is a shared one (`openAgentWebDB`): left open, as the stores do.
    await db.put('runs', snapshot, runId)
  },
  /** A voice clip of 4 bytes of the given MIME type (a test makes the browser unable to read one type). */
  addClip: async (name: string, type: string): Promise<void> => {
    const db = await rawOpen(DATABASES.voices, __VERSIONS__.voices, [...APP_OWN.voices])
    await rawPut(db, 'clips', {
      name,
      clip: new Blob([new Uint8Array([4, 3, 2, 1])], { type }),
      savedAt: 66,
    })
    db.close()
  },
  /** `names.length` voice clips like `addClip`, in one connection. */
  addClips: async (names: string[], type: string): Promise<void> => {
    const db = await rawOpen(DATABASES.voices, __VERSIONS__.voices, [...APP_OWN.voices])
    for (const name of names) {
      await rawPut(db, 'clips', {
        name,
        clip: new Blob([new Uint8Array([4, 3, 2, 1])], { type }),
        savedAt: 66,
      })
    }
    db.close()
  },
  /** A fact changed or (given null) removed, as a person editing the memory would. */
  changeFact: async (id: string, text: string | null): Promise<void> => {
    const db = await rawOpen(DATABASES.memory, __VERSIONS__.memory, [...APP_OWN.memory])
    const t = db.transaction('facts', 'readwrite')
    if (text === null) t.objectStore('facts').delete(id)
    else t.objectStore('facts').put({ id, text, at: 999, by: 'person' })
    await done(t)
    db.close()
  },
}

/**
 * What a previous-release tab that is NOT shut out can still do to the old data once the move has
 * bumped the databases (the bump shuts out only what opens WITH a version: `indexedDB.open(name)`
 * opens whatever version there is, and localStorage has no version at all).
 *
 * - `dropVectors`: the app's own `dropKnowledgeVectors` ("Search by meaning" turned off), the real
 *   module - the one unversioned open of the app's code that writes;
 * - `changeSettings`: the app's own `updateSettings`, the real module, writing localStorage;
 * - `write(store, n)`: ONE valid write to the old store the step `store` moves, through an open with
 *   no version - what any unversioned open of an old tab would do to that store (`n` makes it a new
 *   record each time).
 */
export const oldTab = {
  dropVectors: (): Promise<void> => dropKnowledgeVectors(),
  changeSettings: (patch: Record<string, unknown>): void => {
    updateSettings(patch as never)
  },
  write: async (step: string, n = 0): Promise<void> => {
    const put = async (
      database: string,
      store: string,
      value: unknown,
      key?: IDBValidKey,
    ): Promise<void> => {
      const db: IDBDatabase = await new Promise((resolve, reject) => {
        const r = indexedDB.open(database) // no version: the one there is
        r.onsuccess = () => resolve(r.result)
        r.onerror = () => reject(r.error)
      })
      try {
        await rawPut(db, store, value, key)
      } finally {
        db.close()
      }
    }
    const skill = (name: string) =>
      `---\nname: ${name}\ndescription: "Late ${n}"\n---\n\nbody ${n}\n`
    const file = (path: string, content: string, mimeType = 'text/markdown') => ({
      path,
      content,
      encoding: 'utf8',
      mimeType,
      size: content.length,
      updatedAt: 9_000 + n,
    })
    switch (step) {
      case 'agent-app-chats.chats':
        return put(DATABASES.chats, 'chats', {
          id: `late-${n}`,
          title: `Late ${n}`,
          createdAt: 7_000 + n,
          updatedAt: 8_000 + n,
          messages: [{ id: `l${n}`, role: 'user', content: 'written late', pending: false }],
        })
      case 'agent-app.sessions':
        return put(
          DATABASES.core,
          'sessions',
          [{ role: 'user', content: `late ${n}`, ts: 90 + n }],
          `late-${n}`,
        )
      case 'agent-app.runs':
        return put(
          DATABASES.core,
          'runs',
          runSnapshot(`run-late-${n}`, 'executing', [{ id: 's1' }]),
          `run-late-${n}`,
        )
      case 'agent-app-files.files':
        return put(
          DATABASES.files,
          'files',
          file(`/late-${n}.md`, `late ${n}`),
          `default:/late-${n}.md`,
        )
      case 'agent-app.files':
        return put(
          DATABASES.core,
          'files',
          file(`/late-${n}.md`, `late ${n}`),
          `default:/late-${n}.md`,
        )
      case 'agent-app-skills.files':
        return put(
          DATABASES.skills,
          'files',
          file(`/late-${n}/SKILL.md`, skill(`late-${n}`)),
          `default:/late-${n}/SKILL.md`,
        )
      case 'agent-app-lessons.files':
        return put(
          DATABASES.lessons,
          'files',
          file(`/lessons/late-${n}/SKILL.md`, skill(`late-${n}`)),
          `default:/lessons/late-${n}/SKILL.md`,
        )
      case 'agent-app-memory.facts':
        return put(DATABASES.memory, 'facts', {
          id: `late_${n}`,
          text: `written late ${n}`,
          at: 300 + n,
          by: 'person',
        })
      case 'agent-app-models.models':
        return put(DATABASES.models, 'models', {
          provider: 'openai',
          listing: { at: 9 + n, models: [{ id: 'gpt' }, { id: `late-${n}` }] },
          overrides: { fast: 'gpt-mini' },
          imageModel: 'img-1',
        })
      case 'agent-app-voices.clips':
        return put(DATABASES.voices, 'clips', {
          name: `Late voice ${n}`,
          clip: new Blob([new Uint8Array([9, 8, 7, n])], { type: 'audio/webm' }),
          savedAt: 70 + n,
        })
      case 'agent-app-knowledge.vectors':
        return put(DATABASES.knowledge, 'vectors', {
          id: `late:${n}`,
          doc: 'late',
          model: 'embed-small',
          hash: `h-late-${n}`,
          v: vec(n, 1, 2),
        })
      default:
        throw new Error(`no late write for ${step}`)
    }
  },
}

export { parseSkillMarkdown }
