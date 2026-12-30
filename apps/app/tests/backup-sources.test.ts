import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'

/**
 * Where the secrets of a backup go, read from the source: a provider's credential and an MCP
 * server's header values are read for a backup only by `keys()`, which `makeBackup` calls only
 * with a passphrase; restored, they go to the vault through the key form's own call and the
 * server's vault ref - never Web Storage, React state or a log. The passphrase lives in its
 * fields (uncontrolled inputs) and nowhere else.
 */
const src = (path: string) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8')

test('makeBackup reads the keys only under a passphrase, and encrypts them at once', () => {
  const write = src('backup/write.ts')
  const calls = write.match(/source\.keys\(\)/g) ?? []
  assert.equal(calls.length, 1)
  assert.match(
    write,
    /options\.passphrase\s*\?\s*await encryptKeys\(\s*fitKeys\(await source\.keys\(\), mcp, sitesOf\(settings\), leftOut, \(\) => \{\s*version = BACKUP_VERSION\s*\}\),\s*options\.passphrase,\s*id,\s*\)\s*:\s*undefined/,
  )
})

test('restored keys go into the vault: credentials by saveCredential, header values by their ref', () => {
  const io = src('backup/app-io.ts')
  assert.match(io, /await saveCredential\(provider, credential\)/)
  assert.match(io, /setSecret\(mcpHeadersRef\(id\), JSON\.stringify\(headers\)\)/)
  assert.equal(io.match(/setSecret\(/g)?.length, 1)
  assert.match(io, /new IndexedDBVault\(\{ dbName: STORAGE\.core \}\)/)
  // Web Storage holds only the time of the last backup, which has a module of its own.
  assert.doesNotMatch(io, /localStorage/)
  const last = src('backup/last-backup.ts')
  assert.deepEqual(last.match(/localStorage\.\w+\(\w+/g), [
    'localStorage.getItem(KEY',
    'localStorage.setItem(KEY',
  ])
  assert.match(last, /const KEY = storageKey\('last-backup'\)/)
  for (const path of [
    'backup/app-io.ts',
    'backup/last-backup.ts',
    'backup/read.ts',
    'backup/restore.ts',
    'backup/write.ts',
    'backup/keys.ts',
    'ui/settings/BackupSection.tsx',
  ])
    assert.doesNotMatch(src(path), /console\.|sessionStorage/, path)
})

test('the passphrase is in its field only: uncontrolled, read at submit, never in state', () => {
  const ui = src('ui/settings/BackupSection.tsx')
  assert.match(ui, /type=\{shown \? 'text' : 'password'\}/)
  assert.match(ui, /defaultValue=""/)
  assert.doesNotMatch(ui, /value=\{(passphrase|first|again|pass)/)
  assert.doesNotMatch(ui, /useState<string>\(\)|setPassphrase/)
  // The keys a passphrase opened are handed to the restore, never to React.
  assert.doesNotMatch(ui, /set\w*\(\s*(plain|keys)\s*\)/)
  assert.doesNotMatch(src('ui/settings/BackupSection.tsx'), /localStorage/)
})
