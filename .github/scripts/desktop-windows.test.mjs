// desktop-windows.mjs on made-up PE files: just the headers, one section, the import tables and a
// version block - what the script reads.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { addRuntime, fileVersion, peImports, redistributables } from './desktop-windows.mjs'

const VA = 0x1000
const RAW = 0x400

/** A PE32+ file that imports `imports` (and `delayed`), of version 14.`minor`. */
const pe = ({ imports = [], delayed = [], minor = 0 } = {}) => {
  const section = Buffer.alloc(0x2000)
  let end = 0x800
  const string = (text) => {
    const at = end
    section.write(`${text}\0`, at, 'latin1')
    end += text.length + 1
    return VA + at
  }
  imports.forEach((name, i) => section.writeUInt32LE(string(name), i * 20 + 12))
  delayed.forEach((name, i) => {
    section.writeUInt32LE(1, 0x400 + i * 32)
    section.writeUInt32LE(string(name), 0x400 + i * 32 + 4)
  })
  section.writeUInt32LE(0xfeef04bd, 0x1800)
  section.writeUInt32LE((14 << 16) | minor, 0x1808)
  section.writeUInt32LE(100 << 16, 0x180c)

  const head = Buffer.alloc(RAW)
  head.write('MZ', 0)
  head.writeUInt32LE(0x80, 0x3c)
  head.write('PE\0\0', 0x80, 'latin1')
  head.writeUInt16LE(0x8664, 0x84)
  head.writeUInt16LE(1, 0x86) // one section
  head.writeUInt16LE(240, 0x94) // SizeOfOptionalHeader
  const optional = 0x98
  head.writeUInt16LE(0x20b, optional)
  head.writeUInt32LE(16, optional + 108) // NumberOfRvaAndSizes
  if (imports.length) head.writeUInt32LE(VA, optional + 112 + 8)
  if (delayed.length) head.writeUInt32LE(VA + 0x400, optional + 112 + 13 * 8)
  const table = optional + 240
  head.write('.rdata', table)
  head.writeUInt32LE(section.length, table + 8)
  head.writeUInt32LE(VA, table + 12)
  head.writeUInt32LE(section.length, table + 16)
  head.writeUInt32LE(RAW, table + 20)
  return Buffer.concat([head, section])
}

const folder = (t, files) => {
  const root = mkdtempSync(join(tmpdir(), 'desktop-windows-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  for (const [path, bytes] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), bytes)
  }
  return root
}

const CRT = '14.44/x64/Microsoft.VC143.CRT'
const redist = (t, extra = {}) =>
  folder(t, {
    [`${CRT}/msvcp140.dll`]: pe({ imports: ['VCRUNTIME140.dll', 'vcruntime140_1.dll'], minor: 44 }),
    [`${CRT}/vcruntime140.dll`]: pe({ imports: ['KERNEL32.dll'], minor: 44 }),
    [`${CRT}/vcruntime140_1.dll`]: pe({ imports: ['VCRUNTIME140.dll'], minor: 44 }),
    '14.44/x64/Microsoft.VC143.OpenMP/vcomp140.dll': pe({ minor: 44 }),
    '14.44/x86/Microsoft.VC143.CRT/msvcp140.dll': pe({ minor: 99 }),
    '14.44/onecore/x64/Microsoft.VC143.CRT/msvcp140.dll': pe({ minor: 99 }),
    '14.44/debug_nonredist/x64/Microsoft.VC143.CRT/msvcp140.dll': pe({ minor: 99 }),
    ...extra,
  })

test('the imports of a PE file, delayed ones too', () => {
  const file = pe({ imports: ['KERNEL32.dll', 'MSVCP140.dll'], delayed: ['vcomp140.dll'] })
  assert.deepEqual(peImports(file), ['KERNEL32.dll', 'MSVCP140.dll', 'vcomp140.dll'])
  assert.deepEqual(peImports(pe()), [])
  assert.deepEqual(fileVersion(pe({ minor: 7 })), [14, 7, 100, 0])
  for (const bad of [Buffer.from('MZ'), Buffer.alloc(200), Buffer.from('not a program'.repeat(9))])
    assert.throws(() => peImports(bad, 'x.dll'), /x\.dll is not a readable/)
})

test('only the x64 release runtime is taken from the Visual Studio folder', (t) => {
  const found = redistributables(redist(t))
  assert.deepEqual([...found.keys()].sort(), [
    'msvcp140.dll',
    'vcomp140.dll',
    'vcruntime140.dll',
    'vcruntime140_1.dll',
  ])
  assert.deepEqual(found.get('msvcp140.dll').version, [14, 44, 100, 0])
})

test('what the program, its plugins and the runtime itself import is put beside it', (t) => {
  const bundle = folder(t, {
    'ai_agent.exe': pe({ imports: ['KERNEL32.dll', 'flutter_windows.dll', 'MSVCP140.dll'] }),
    'flutter_windows.dll': pe({ imports: ['USER32.dll', 'api-ms-win-crt-heap-l1-1-0.dll'] }),
    'engine.dll': pe({ delayed: ['VCOMP140.DLL'] }),
    'data/app.so': 'aot',
  })
  const done = addRuntime(bundle, redist(t))
  assert.deepEqual([...done].map(([name, { action }]) => `${name} ${action}`).sort(), [
    'msvcp140.dll copied',
    'vcomp140.dll copied',
    'vcruntime140.dll copied',
    'vcruntime140_1.dll copied',
  ])
  assert.deepEqual(readdirSync(bundle).sort(), [
    'ai_agent.exe',
    'data',
    'engine.dll',
    'flutter_windows.dll',
    'msvcp140.dll',
    'vcomp140.dll',
    'vcruntime140.dll',
    'vcruntime140_1.dll',
  ])
})

test('an older bundled runtime is replaced, a newer one is kept', (t) => {
  const newest = pe({ minor: 50 })
  const bundle = folder(t, {
    'ai_agent.exe': pe({ imports: ['MSVCP140.dll', 'VCRUNTIME140.dll'] }),
    'MSVCP140.dll': pe({ minor: 10 }),
    'vcruntime140.dll': newest,
  })
  const done = addRuntime(bundle, redist(t))
  assert.equal(done.get('msvcp140.dll').action, 'replaced')
  assert.equal(done.get('vcruntime140.dll').action, 'kept')
  assert.deepEqual(fileVersion(readFileSync(join(bundle, 'MSVCP140.dll'))), [14, 44, 100, 0])
  assert.deepEqual(readFileSync(join(bundle, 'vcruntime140.dll')), newest)
  // The replacement's own imports are followed too.
  assert.equal(done.get('vcruntime140_1.dll').action, 'copied')
})

test('a debug runtime, a runtime nobody has, or a stray file stops the build', (t) => {
  const source = redist(t)
  const debug = folder(t, { 'ai_agent.exe': pe({ imports: ['MSVCP140D.dll'] }) })
  assert.throws(() => addRuntime(debug, source), /debug runtime MSVCP140D\.dll/)
  const missing = folder(t, { 'ai_agent.exe': pe({ imports: ['msvcp140_2.dll'] }) })
  assert.throws(() => addRuntime(missing, source), /neither the bundle nor/)
  const stray = folder(t, { 'ai_agent.exe': pe(), 'ai_agent.exp': 'x' })
  assert.throws(() => addRuntime(stray, source), /ai_agent\.exp.*updater accepts only/)
  const none = folder(t, { 'other.exe': pe() })
  assert.throws(() => addRuntime(none, source), /ai_agent\.exe is not in/)
})

test('the command fails a bundle it found nothing in', (t) => {
  const script = fileURLToPath(new URL('./desktop-windows.mjs', import.meta.url))
  const run = (bundle, source) =>
    execFileSync(process.execPath, [script, bundle, source], { stdio: 'pipe' }).toString()
  const source = redist(t)
  const good = folder(t, { 'ai_agent.exe': pe({ imports: ['VCRUNTIME140.dll'] }) })
  assert.match(run(good, source), /vcruntime140\.dll 14\.44\.100\.0: copied/)
  const empty = folder(t, { 'ai_agent.exe': pe() })
  assert.throws(() => run(empty, source), /nothing imports/)
})
