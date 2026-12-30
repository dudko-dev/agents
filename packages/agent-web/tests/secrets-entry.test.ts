import 'fake-indexeddb/auto'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import * as main from '../dist/index.js'
import { spyChannel, until } from './helpers/tabs.ts'

// `<package>/secrets` is the vault and the credential stores without the agent: a page that only
// stores or lists the user's keys (an app's first script, a settings form) must not load `ai`,
// `zod` and the whole agent for it. The main entry's `VaultCredentialStore` once did exactly that
// - it was defined in dist/index.js itself, whose module scope builds the agent's schemas - and
// put ~700 kB into an app's first script. These tests hold the BUILT files to it.

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  name: string
  exports: Record<string, { import: Record<string, string>; require: Record<string, string> }>
}
const SUBPATH = `${manifest.name}/secrets`
const DIST = new URL('../dist/', import.meta.url)
const VALUES = [
  'IndexedDBVault',
  'MemoryCredentialStore',
  'VaultCredentialStore',
  'decryptJSON',
  'encryptJSON',
  'findSecret',
  'getOrCreateVaultKey',
]
/** The only package the secrets may load: IndexedDB's promise wrapper. */
const ALLOWED = ['idb']

/** Every module a built ES module loads, following its relative imports (chunks) - and the rest. */
const esmGraph = (entry: string) => {
  const files = new Set<string>()
  const packages = new Set<string>()
  const dynamic: string[] = []
  const visit = (file: string) => {
    if (files.has(file)) return
    files.add(file)
    const source = readFileSync(new URL(file, DIST), 'utf8')
    for (const m of source.matchAll(
      /(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s*["']([^"']+)["']/g,
    ))
      (m[1].startsWith('./') ? visit(m[1].slice(2)) : packages.add(m[1])) as unknown
    for (const m of source.matchAll(/(?:^|\n)\s*import\s*["']([^"']+)["']/g))
      (m[1].startsWith('./') ? visit(m[1].slice(2)) : packages.add(m[1])) as unknown
    for (const m of source.matchAll(/\bimport\s*\(/g)) dynamic.push(`${file}@${m.index}`)
  }
  visit(entry)
  return { files: [...files].sort(), packages: [...packages].sort(), dynamic }
}

test('secrets entry: resolves through the exports, ES module, CommonJS and types', () => {
  const entry = manifest.exports['./secrets']
  assert.ok(entry, 'package.json exports "./secrets"')
  assert.equal(import.meta.resolve(SUBPATH), new URL('secrets.js', DIST).href, 'import')
  assert.equal(
    createRequire(import.meta.url).resolve(SUBPATH),
    fileURLToPath(new URL('secrets.cjs', DIST)),
    'require',
  )
  for (const types of [entry.import.types, entry.require.types]) {
    assert.ok(existsSync(new URL(`../${types}`, import.meta.url)), `${types} is built`)
    const declared = readFileSync(new URL(`../${types}`, import.meta.url), 'utf8')
    for (const name of [...VALUES, 'CredentialStore', 'VaultOptions', 'EncryptedBlob'])
      assert.match(declared, new RegExp(`\\b${name}\\b`), `${types} declares ${name}`)
  }
})

test('secrets entry: the built ES module loads idb and its own few files - not ai, not zod, not the agent', () => {
  const graph = esmGraph('secrets.js')
  assert.deepEqual(graph.packages, ALLOWED)
  assert.deepEqual(graph.dynamic, [], 'no dynamic import either')
  assert.ok(!graph.files.includes('index.js'), 'never the main entry')
  // The graph is the vault's, nothing more: a few small files (a chunk the agent shares with it
  // would show up here, and so would its size).
  const bytes = graph.files.reduce((sum, f) => sum + readFileSync(new URL(f, DIST)).length, 0)
  assert.ok(bytes < 24_000, `${graph.files.join(', ')}: ${bytes} bytes`)
})

test('secrets entry: the built CommonJS module requires idb only', () => {
  const source = readFileSync(new URL('secrets.cjs', DIST), 'utf8')
  const required = [...source.matchAll(/\brequire\(\s*["']([^"']+)["']\s*\)/g)].map((m) => m[1])
  assert.deepEqual([...new Set(required)].sort(), ALLOWED)
  const cjs = createRequire(import.meta.url)(SUBPATH) as Record<string, unknown>
  assert.deepEqual(Object.keys(cjs).sort(), VALUES)
})

test('secrets entry: the same classes and functions as the main entry - one connection cache, one key per database', async () => {
  const secrets = (await import(SUBPATH)) as Record<string, unknown>
  assert.deepEqual(Object.keys(secrets).sort(), VALUES)
  for (const name of VALUES)
    assert.equal(secrets[name], (main as Record<string, unknown>)[name], name)
  // ...so the main entry defines none of them itself: it re-exports them from the chunks this
  // entry loads, and a host that imports them from the main entry does not load the agent either.
  const index = readFileSync(new URL('index.js', DIST), 'utf8')
  for (const name of VALUES)
    assert.doesNotMatch(index, new RegExp(`(?:var|function|class) ${name}\\b`), `index.js: ${name}`)
})

test('secrets entry: it works on its own - a key stored, read and removed, the other tabs told', async () => {
  const { VaultCredentialStore } = (await import(SUBPATH)) as typeof main
  const dbName = 'secrets-entry'
  const store = new VaultCredentialStore({ dbName })
  // Another tab of the origin: a raw channel of that database.
  const other = spyChannel(`@dudko.dev/agent-web/storage:${dbName}`)
  try {
    await store.setApiKey('openai', 'sk-entry')
    assert.equal(await store.getApiKey('openai'), 'sk-entry')
    await store.deleteApiKey('openai')
    assert.equal(await store.getApiKey('openai'), undefined)
    await until(() => other.messages.length >= 2, 'both notices')
    await other.drained()
    assert.deepEqual(
      other.messages.map((m) => {
        const { kind, op, ...rest } = m as Record<string, unknown>
        assert.ok(!JSON.stringify(rest).includes('sk-entry'), 'no key on the wire')
        return [kind, op]
      }),
      [
        ['credentials', 'put'],
        ['credentials', 'delete'],
      ],
    )
  } finally {
    other.close()
  }
})
