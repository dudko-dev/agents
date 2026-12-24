import assert from 'node:assert/strict'
import { readdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { OLD_DATABASES } from '@dudko.dev/agent-store-indexeddb/move'
import { DATABASES, isOwnKey, STORAGE, storageKey } from '../src/storage.ts'
import { DEVICE_MODELS_CACHE, cacheNameOf } from '../src/pwa/sw-core.ts'

/**
 * The app shares its origin with the demo: every store it opens must be opened under its own
 * name (src/storage.ts). This reads the source: each place a store is made names STORAGE.
 */
const SRC = new URL('../src/', import.meta.url).pathname
const files = (dir: string): string[] =>
  readdirSync(dir).flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? files(path) : /\.tsx?$/.test(name) ? [path] : []
  })
const sources = files(SRC).map((path) => ({
  path: path.slice(SRC.length),
  text: readFileSync(path, 'utf8'),
}))

const STORES = [
  /new\s+VaultCredentialStore\s*\(([^)]*)\)/g,
  /new\s+IndexedDBVault\s*\(([^)]*)\)/g,
  /new\s+IndexedDBStore\s*\(([^)]*)\)/g,
  /new\s+IndexedDBRunStore\s*\(([^)]*)\)/g,
  /new\s+VirtualFileSystem\s*\(([^)]*)\)/g,
  // The app's own subclass of it (src/files/workspace.ts).
  /new\s+Workspace\s*\(([^)]*)\)/g,
  /new\s+VaultOAuthStorage\s*\(([^)]*)\)/g,
  /new\s+ChatHistoryStore\s*\(([^)]*)\)/g,
  /useCredentials\s*\(([^)]*)\)/g,
  /indexedDB\.open\s*\(([^,)]*)/g,
  /(?:localStorage|sessionStorage)\.(?:getItem|setItem|removeItem)\s*\(([^,)]*)/g,
  /caches\.open\s*\(([^)]*)\)/g,
]

test('every store the app opens is named by src/storage.ts', () => {
  let seen = 0
  for (const { path, text } of sources) {
    if (path === 'storage.ts') continue
    for (const re of STORES) {
      for (const m of text.matchAll(re)) {
        seen++
        const arg = m[1].trim()
        const named =
          /STORAGE\.\w+/.test(arg) ||
          /storageKey\(/.test(arg) ||
          /^(DB|KEY|RELOADED|CACHE|STORE)\b/.test(arg) ||
          // A file system in this page's memory opens no store (the lessons without IndexedDB).
          (/^\{\s*memory:\s*true\s*\}$/.test(arg) && /new\s+VirtualFileSystem/.test(m[0])) ||
          // A file system on a store of the storage ports opens no database of the browser.
          (/^\{\s*store:\s*ports\.\w+\s*\}$/.test(arg) && /new\s+VirtualFileSystem/.test(m[0])) ||
          // The switch's look at the old databases and its raise of them: the names of
          // `OLD_DATABASES`, each one of `DATABASES` (below).
          (arg === 'name' && (path === 'switch/env.ts' || path === 'switch/probe.ts')) ||
          // The search index's, one of two STORAGE names by its type (tests/knowledge.test.ts).
          (arg === 'this.database' && path === 'knowledge/db.ts') ||
          // A name the service worker took from ownCaches() (the app's prefix only).
          (arg === 'own' && text.includes('for (const own of ownCaches(')) ||
          // The models' cache, which the service worker only looks at (written out there: it
          // imports nothing the page shares - held equal to STORAGE.deviceModels below).
          (arg === 'DEVICE_MODELS_CACHE' && path === 'pwa/sw.ts') ||
          // The record of the chat models downloaded, looked at the same way (held equal to
          // STORAGE.deviceChatModels + `downloads` in tests/device-chat.test.ts).
          (arg === 'DEVICE_CHAT_DOWNLOADS_CACHE' && path === 'pwa/sw.ts')
        assert.ok(named, `${path}: ${m[0]} is not named by STORAGE`)
      }
    }
  }
  assert.ok(seen >= 8, `found only ${seen} stores: the scan is not looking at the code`)
  for (const name of Object.keys(OLD_DATABASES))
    assert.ok(
      (DATABASES as readonly string[]).includes(name),
      `${name} is not a database of the app`,
    )
})

test('the named constants themselves come from STORAGE', () => {
  const constants = sources.flatMap(({ path, text }) =>
    [...text.matchAll(/const (DB|KEY|RELOADED|CACHE)\s*=\s*([^\n]+)/g)].map((m) => ({
      path,
      value: m[2],
    })),
  )
  for (const c of constants)
    assert.match(c.value, /STORAGE\.|storageKey\(|cacheNameOf\(/, `${c.path}: ${c.value}`)
})

test('no name of the demo, the core or the React package defaults is used', () => {
  for (const name of [STORAGE.core, STORAGE.chats, STORAGE.models]) {
    assert.ok(name.startsWith('agent-app'))
    assert.notEqual(name, 'agent-web')
    assert.notEqual(name, 'agent-web-react')
  }
  assert.equal(storageKey('settings'), 'agent-app:settings')
  assert.ok(cacheNameOf('abc').startsWith(STORAGE.shellCache))
})

test('"delete everything" takes the keys a delete on a full store left, and no key of another', () => {
  assert.equal(isOwnKey(`${STORAGE.prefix}settings`), true)
  assert.equal(isOwnKey('dudko-agent-store:agent-app-store:mark:abc'), true)
  assert.equal(isOwnKey('dudko-agent-store:agent-app-store:free:abc'), true)
  assert.equal(isOwnKey('dudko-agent-store:agent-app-store-2:mark:abc'), false)
  assert.equal(isOwnKey('dudko-agent-store:other:mark:abc'), false)
  assert.equal(isOwnKey('demo-key'), false)
  assert.match(readFileSync(join(SRC, 'state', 'wipe.ts'), 'utf8'), /isOwnKey\(key\)/)
})

test('the files, knowledge, memory and lessons databases are named apart from the keys, and "delete everything" covers every database', async () => {
  const { DATABASES } = await import('../src/storage.ts')
  assert.notEqual(STORAGE.files, STORAGE.core)
  assert.notEqual(STORAGE.knowledge, STORAGE.core)
  // The assistant's notes: a database of their own - not the index (which can be built again and
  // is never in a backup), not the keys.
  assert.equal(STORAGE.memory, 'agent-app-memory')
  assert.notEqual(STORAGE.memory, STORAGE.knowledge)
  assert.notEqual(STORAGE.memory, STORAGE.core)
  // Its lessons: a file system of their own - never the workspace's (the model's file tools, the
  // Files panel, the index and "Download all" would reach them), nor the person's skills'.
  assert.equal(STORAGE.lessons, 'agent-app-lessons')
  for (const other of [STORAGE.files, STORAGE.skills, STORAGE.core, STORAGE.memory])
    assert.notEqual(STORAGE.lessons, other)
  assert.equal(new Set(Object.values(STORAGE)).size, Object.values(STORAGE).length)
  for (const name of [
    STORAGE.core,
    STORAGE.chats,
    STORAGE.models,
    STORAGE.files,
    STORAGE.knowledge,
    STORAGE.search,
    STORAGE.skills,
    STORAGE.memory,
    STORAGE.lessons,
    STORAGE.store,
  ])
    assert.ok((DATABASES as readonly string[]).includes(name), name)
  // Every database of STORAGE is one "Delete everything" deletes (the caches and the Web Storage
  // prefix are not databases).
  const databases = Object.entries(STORAGE)
    .filter(([k]) => !['shellCache', 'prefix', 'deviceModels', 'deviceChatModels'].includes(k))
    .map(([, v]) => v)
  assert.deepEqual([...DATABASES].sort(), databases.sort())
})

test('the on-device models are one cache of STORAGE: the runtime reads it, the wipe deletes it, the service worker never touches it', () => {
  const read = (p: string) => sources.find((s) => s.path === p)!.text
  // Not under the shell's prefix: the service worker's clean-up of old versions never takes it.
  assert.ok(!STORAGE.deviceModels.startsWith(STORAGE.shellCache))
  assert.ok(STORAGE.deviceModels.startsWith('agent-app-'))
  const worker = read('device-models/worker-main.ts')
  // transformers.js opens its cache by `env.cacheKey`: the app's name, never its default.
  assert.match(worker, /env\.cacheKey = STORAGE\.deviceModels/)
  assert.match(worker, /caches\.open\(STORAGE\.deviceModels\)/)
  assert.match(read('device-models/client.ts'), /caches\.open\(STORAGE\.deviceModels\)/)
  // "Delete everything" deletes it (`deleteAppCaches`, with the shell's and the chat models').
  assert.match(read('state/wipe.ts'), /await deleteAppCaches\(typeof caches/)
  assert.match(
    read('state/wipe.ts'),
    /name === STORAGE\.deviceModels\s*\)\s*await cs\.delete\(name\)/,
  )
  for (const { path, text } of sources) assert.doesNotMatch(text, /transformers-cache/, path)
  // The service worker's copy of the name is the same name.
  assert.equal(DEVICE_MODELS_CACHE, STORAGE.deviceModels)
  // A backup never carries it: the backup reads only what `BackupSource` lists (chats, settings,
  // models, skills, MCP, notes, lessons, files) and nothing of it opens a cache.
  for (const { path, text } of sources.filter((s) => s.path.startsWith('backup/')))
    assert.doesNotMatch(text, /\bcaches\.|deviceModels/, path)
})

test("the lessons' store is the core's on a file system of STORAGE.lessons - and nothing else opens that name", () => {
  const store = sources.find((s) => s.path === 'memory/lesson-store.ts')!.text
  assert.match(store, /new LessonsStore\(new VirtualFileSystem\(\{ dbName: STORAGE\.lessons \}\)\)/)
  assert.match(store, /new VfsSkillStore\(/)
  // The workspace is never where a lesson goes, and no other module opens the lessons' database.
  assert.doesNotMatch(store, /getWorkspace|STORAGE\.files/)
  // `storage/side.ts`: the name the ports' lessons tell their changes under, no database.
  // `switch/run.tsx`: names the version of a raised database of the core's layout, no more.
  const named = ['memory/lesson-store.ts', 'storage.ts', 'storage/side.ts', 'switch/run.tsx']
  for (const { path, text } of sources)
    if (!named.includes(path)) assert.doesNotMatch(text, /STORAGE\.lessons/, path)
})
