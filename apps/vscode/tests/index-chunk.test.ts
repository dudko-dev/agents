// The code index's chunking (`src/index/chunk.ts`): by symbol, a long symbol by its members or in
// windows, the rest of the file in windows of lines, blank windows left out, caps.
import assert from 'node:assert/strict'
import test from 'node:test'
import { CHUNK_LIMITS, chunkFile, embeddingText, type OutlineSymbol } from '../src/index/chunk.ts'

const numbered = (n: number, prefix = 'line') =>
  Array.from({ length: n }, (_, i) => `${prefix} ${i + 1} some code here`).join('\n')

test('without an outline: windows of lines that overlap, covering the whole file', () => {
  const chunks = chunkFile(numbered(120))
  assert.deepEqual(
    chunks.map((c) => [c.startLine, c.endLine]),
    [
      [1, 50],
      [41, 90],
      [81, 120],
    ],
  )
  assert.ok(chunks.every((c) => c.symbol === undefined))
  assert.match(chunks[0]!.text, /^line 1 some code here\nline 2/)
})

test('by symbol: each function its own chunk, the lines between them in windows', () => {
  const text = [
    "import { a } from './a'",
    "import { b } from './b'",
    '',
    'export function first() {',
    '  return a()',
    '}',
    '',
    'export function second() {',
    '  return b()',
    '}',
  ].join('\n')
  const symbols: OutlineSymbol[] = [
    { name: 'second', kind: 'Function', startLine: 8, endLine: 10 },
    { name: 'first', kind: 'Function', startLine: 4, endLine: 6 },
  ]
  const chunks = chunkFile(text, symbols)
  assert.deepEqual(
    chunks.map((c) => [c.startLine, c.endLine, c.symbol ?? '']),
    [
      [1, 3, ''],
      [4, 6, 'first'],
      [8, 10, 'second'],
    ],
  )
  assert.equal(chunks[1]!.kind, 'Function')
})

test('a long class: its head, then each method as Class.method, the rest in windows', () => {
  const lines = ['class Big {', '  field = 1']
  for (let m = 0; m < 3; m += 1) {
    lines.push(`  method${m}() {`)
    for (let i = 0; i < 40; i += 1) lines.push(`    doThing(${m}, ${i})`)
    lines.push('  }')
  }
  lines.push('}')
  const text = lines.join('\n')
  const children: OutlineSymbol[] = [0, 1, 2].map((m) => ({
    name: `method${m}`,
    kind: 'Method',
    startLine: 3 + m * 42,
    endLine: 3 + m * 42 + 41,
  }))
  const chunks = chunkFile(text, [
    { name: 'Big', kind: 'Class', startLine: 1, endLine: lines.length, children },
  ])
  const symbols = chunks.map((c) => c.symbol)
  assert.deepEqual(symbols.slice(0, 4), ['Big', 'Big.method0', 'Big.method1', 'Big.method2'])
  assert.deepEqual([chunks[0]!.startLine, chunks[0]!.endLine], [1, 2])
  assert.deepEqual([chunks[1]!.startLine, chunks[1]!.endLine], [3, 44])
})

test('a long function without children is cut into windows, each with its name', () => {
  const text = numbered(130, 'stmt')
  const chunks = chunkFile(text, [{ name: 'huge', kind: 'Function', startLine: 1, endLine: 130 }])
  assert.ok(chunks.length >= 3)
  assert.ok(chunks.every((c) => c.symbol === 'huge'))
  assert.equal(chunks.at(-1)!.endLine, 130)
})

test('blank windows are left out; symbols outside the file or inverted are skipped', () => {
  const text = ['', '   ', '}', '', 'const x = 1'].join('\n')
  assert.deepEqual(chunkFile(text), [])
  const chunks = chunkFile('a\nb\nc', [
    { name: 'ghost', kind: 'Function', startLine: 10, endLine: 20 },
    { name: 'inverted', kind: 'Function', startLine: 3, endLine: 1 },
    { name: 'ok', kind: 'Function', startLine: 1, endLine: 3 },
  ])
  assert.deepEqual(
    chunks.map((c) => c.symbol),
    ['ok'],
  )
})

test('the same place named twice is one chunk', () => {
  const text = 'function a() {\n  return 1\n}\n'
  const s: OutlineSymbol = { name: 'a', kind: 'Function', startLine: 1, endLine: 3 }
  assert.equal(chunkFile(text, [s, { ...s }]).length, 1)
})

test('caps: characters of a chunk, chunks of a file', () => {
  const long = 'x'.repeat(10_000)
  const [c] = chunkFile(long)
  assert.equal(c!.text.length, CHUNK_LIMITS.maxChars)
  const many = chunkFile(numbered(10_000), undefined, { ...CHUNK_LIMITS, maxChunks: 5 })
  assert.equal(many.length, 5)
})

test('what is embedded starts with the file and the symbol', () => {
  const t = embeddingText('src/a.ts', {
    startLine: 1,
    endLine: 2,
    symbol: 'Foo.bar',
    kind: 'Method',
    text: 'bar() {}',
  })
  assert.equal(t, 'File: src/a.ts\nSymbol: Method Foo.bar\nbar() {}')
})
