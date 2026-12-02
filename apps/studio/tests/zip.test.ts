// The ZIP writer of "Download .zip": what it writes opens with the system's `unzip` (names, sizes,
// the CRC each entry carries, the bytes), and it refuses a name that would climb out of the folder.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { test } from 'node:test'
import { crc32 as nodeCrc32 } from 'node:zlib'
import { crc32, zip, zipEntryName } from '../src/zip.ts'

const enc = new TextEncoder()

test('the CRC-32 is the standard one', () => {
  for (const s of ['', 'a', '<h1>Hello</h1>', 'привет 🙂'.repeat(50)]) {
    assert.equal(crc32(enc.encode(s)), nodeCrc32(s), s.slice(0, 10))
  }
})

test('an archive the system unzip opens, every file byte for byte', (t) => {
  const files = {
    'site/index.html': '<!doctype html><h1>Hello</h1>',
    'site/styles.css': 'h1 { color: rebeccapurple }',
    'site/ünïcode.txt': 'ok',
  }
  const bytes = zip(
    Object.entries(files).map(([name, text]) => ({
      name,
      data: enc.encode(text),
      date: new Date(2026, 11, 1, 12, 30, 10),
    })),
  )
  const dir = mkdtempSync(join(tmpdir(), 'studio-zip-'))
  const file = join(dir, 'site.zip')
  writeFileSync(file, bytes)
  // -t checks every entry's CRC; then extract and compare.
  assert.match(execFileSync('unzip', ['-t', file]).toString(), /No errors detected/)
  // An unzip built without Unicode names (Apple's) ignores the UTF-8 flag and cannot create
  // `ünïcode.txt`: the test above read every entry; extraction is compared where it can be.
  if (!/UNICODE_SUPPORT/.test(execFileSync('unzip', ['-v']).toString()))
    return t.diagnostic('this unzip has no Unicode names: extraction not compared')
  execFileSync('unzip', ['-q', file, '-d', join(dir, 'out')])
  for (const [name, text] of Object.entries(files)) {
    assert.equal(readFileSync(join(dir, 'out', name), 'utf8'), text, name)
  }
})

test('a name is relative and stays inside: no climbing, no empty name', () => {
  assert.equal(zipEntryName('/site/index.html'), 'site/index.html')
  assert.equal(zipEntryName('site\\a.css'), 'site/a.css')
  for (const bad of ['', '/', '../x', 'site/../../x', './x']) {
    assert.throws(() => zipEntryName(bad), bad)
  }
})
