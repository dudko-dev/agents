// Every place outside `storage/` that opens a database, listed. An opener added without a thought
// for which side the data is on (`state/side.ts`) and at which version (`state/versions.ts`) -
// an old database made again beside the new store, or one opened at a number the move has raised -
// fails here.
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { test } from 'node:test'

const SRC = new URL('../src/', import.meta.url)

const OPENER =
  /\b(?:indexedDB\s*\.\s*open|IndexedDbStorage\s*\.\s*open|openDB|openAgentWebDB|new\s+(?:ChatHistoryStore|IndexedDB\w*|Idb\w+|VaultCredentialStore|VaultOAuthStorage|VirtualFileSystem|Workspace))\s*\(/g

const EXPECTED: Record<string, readonly string[]> = {
  // The keys stay in the core's database on both sides.
  'backup/app-io.ts': ['new IndexedDBVault'],
  'mcp/manager.ts': ['new IndexedDBVault', 'new VaultOAuthStorage'],
  'state/vault.ts': ['new IndexedDBVault', 'new VaultCredentialStore'],
  // Routed: the ports' store where they are chosen.
  'files/workspace.ts': ['new Workspace'],
  // In memory, on the ports, and on the old database.
  'memory/lesson-store.ts': [
    'new VirtualFileSystem',
    'new VirtualFileSystem',
    'new VirtualFileSystem',
  ],
  'memory/store.ts': ['indexedDB.open'],
  'skills/store.ts': ['new VirtualFileSystem'],
  'state/models-db.ts': ['indexedDB.open'],
  'state/stores.ts': ['new ChatHistoryStore', 'new IndexedDBStore'],
  'voice-clone/clips.ts': ['indexedDB.open'],
  // The index: its worker is told the side, the page takes the ports first.
  'knowledge/db.ts': ['indexedDB.open'],
  'knowledge/drop.ts': ['indexedDB.open', 'indexedDB.open'],
  'knowledge/knowledge.worker.ts': ['new IdbKnowledgeStore'],
  // Before the choice, and read only.
  'state/outdated.ts': ['indexedDB.open'],
  // The switch itself.
  'switch/env.ts': ['indexedDB.open', 'IndexedDbStorage.open'],
  'switch/index-store.ts': ['IndexedDbStorage.open', 'new IdbKnowledgeStore'],
  'switch/probe.ts': ['indexedDB.open'],
  'switch/run.tsx': ['openAgentWebDB'],
}

/** The code of a file: what a comment says is not an open. */
const code = (text: string) =>
  text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/.*$/gm, '$1')

test('the openers outside storage/ are these', () => {
  const found: Record<string, string[]> = {}
  for (const path of readdirSync(SRC, { recursive: true, encoding: 'utf8' })) {
    const file = path.replaceAll('\\', '/')
    if (!/\.tsx?$/.test(file) || file.startsWith('storage/')) continue
    for (const m of code(readFileSync(new URL(file, SRC), 'utf8')).matchAll(OPENER))
      (found[file] ??= []).push(m[0].replace(/\s*\($/, '').replace(/\s+/g, ' '))
  }
  assert.deepEqual(found, EXPECTED)
})
