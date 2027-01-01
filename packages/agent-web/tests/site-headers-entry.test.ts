import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { fileURLToPath } from 'node:url'
import * as main from '../dist/index.js'
import * as entry from '../dist/site-headers.js'

// `<package>/site-headers`: the rules of `egress.siteHeaders` without the agent - a settings form
// judges an entry with them, in an app's first script. And what that judging answers: it must
// agree with what `resolveEgressPolicy` refuses, or a form would keep an entry that refuses the
// whole agent.

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  name: string
  exports: Record<string, { import: Record<string, string>; require: Record<string, string> }>
}
const DIST = new URL('../dist/', import.meta.url)
const { siteEntryProblem, siteHeaderNameProblem, siteHeaderValueProblem } = entry

test('site-headers entry: resolves through the exports, ES module, CommonJS and types', () => {
  const exported = manifest.exports['./site-headers']
  assert.ok(exported, 'package.json exports "./site-headers"')
  const subpath = `${manifest.name}/site-headers`
  assert.equal(import.meta.resolve(subpath), new URL('site-headers.js', DIST).href, 'import')
  assert.equal(
    createRequire(import.meta.url).resolve(subpath),
    fileURLToPath(new URL('site-headers.cjs', DIST)),
    'require',
  )
  for (const types of [exported.import.types, exported.require.types])
    assert.ok(existsSync(new URL(`../${types}`, import.meta.url)), `${types} is built`)
  // The same functions as the main entry's.
  assert.equal(main.siteEntryProblem, entry.siteEntryProblem)
  assert.equal(main.SITE_HEADERS_MAX, 20)
  assert.equal(main.SITE_HEADER_MAX_CHARS, 8192)
})

test('site-headers entry: the built ES module loads no package at all', () => {
  const files = new Set<string>()
  const packages: string[] = []
  const visit = (file: string) => {
    if (files.has(file)) return
    files.add(file)
    const source = readFileSync(new URL(file, DIST), 'utf8')
    assert.doesNotMatch(source, /\bimport\s*\(/, `${file}: no dynamic import`)
    for (const m of source.matchAll(
      /(?:^|\n)\s*(?:import|export)\b[^'"]*?from\s*["']([^"']+)["']/g,
    ))
      if (m[1].startsWith('./')) visit(m[1].slice(2))
      else packages.push(m[1])
  }
  visit('site-headers.js')
  assert.deepEqual(packages, [])
  assert.ok(!files.has('index.js'), 'never the main entry')
})

const HOST = 'api.example.com'
/** Whether the core takes `siteHeaders: [entry]`. */
const taken = (given: unknown): boolean => {
  try {
    main.resolveEgressPolicy({ siteHeaders: [given] } as never)
    return true
  } catch {
    return false
  }
}

test('siteEntryProblem: the first thing wrong, exactly where the core refuses the entry', () => {
  const cases: [given: Record<string, unknown>, problem: object | undefined][] = [
    [{ host: HOST, headers: { Authorization: 'Bearer k' } }, undefined],
    [{ host: 'API.Example.com.', headers: { a: 'b' }, write: true }, undefined],
    [{ host: HOST, headers: () => ({ a: 'b' }) }, undefined],
    [{ host: 'https://api.example.com', headers: { a: 'b' } }, { field: 'host' }],
    [{ host: '*.example.com', headers: { a: 'b' } }, { field: 'host' }],
    [{ host: 'localhost', headers: { a: 'b' } }, { field: 'host' }],
    [{ host: '10.0.0.1', headers: { a: 'b' } }, { field: 'host' }],
    [{ host: 'api.example.123', headers: { a: 'b' } }, { field: 'host' }],
    [{ host: HOST, headers: { a: 'b' }, write: 'yes' }, { field: 'write' }],
    [{ host: HOST, headers: { a: 'b' }, method: 'POST' }, { field: 'entry' }],
    [
      { host: HOST, headers: {} },
      { field: 'headers', problem: 'count' },
    ],
    [
      {
        host: HOST,
        headers: Object.fromEntries(Array.from({ length: 21 }, (_, i) => [`h${i}`, 'v'])),
      },
      { field: 'headers', problem: 'count' },
    ],
    [
      { host: HOST, headers: 'Authorization: x' },
      { field: 'headers', problem: 'shape' },
    ],
    [
      { host: HOST, headers: { 'bad name': 'v' } },
      { field: 'header', name: 'bad name', problem: 'name' },
    ],
    [
      { host: HOST, headers: { Cookie: 'v' } },
      { field: 'header', name: 'Cookie', problem: 'refused' },
    ],
    [
      { host: HOST, headers: { 'Sec-Fetch-Mode': 'v' } },
      { field: 'header', name: 'Sec-Fetch-Mode', problem: 'refused' },
    ],
    [
      { host: HOST, headers: { 'X-Key': 'a', 'x-key': 'b' } },
      { field: 'header', name: 'x-key', problem: 'twice' },
    ],
    [
      { host: HOST, headers: { 'X-Key': 'a\r\nb' } },
      { field: 'header', name: 'X-Key', problem: 'characters' },
    ],
    [
      { host: HOST, headers: { 'X-Key': 1 } },
      { field: 'header', name: 'X-Key', problem: 'characters' },
    ],
    [
      { host: HOST, headers: { 'X-Key': '  ' } },
      { field: 'header', name: 'X-Key', problem: 'length' },
    ],
    [
      { host: HOST, headers: { 'X-Key': 'k'.repeat(8193) } },
      { field: 'header', name: 'X-Key', problem: 'length' },
    ],
  ]
  for (const [given, problem] of cases) {
    assert.deepEqual(siteEntryProblem(given as never), problem, JSON.stringify(given))
    assert.equal(taken(given), problem === undefined, `the core agrees: ${JSON.stringify(given)}`)
  }
  assert.deepEqual(siteEntryProblem(null as never), { field: 'entry' })
})

test('siteEntryProblem: a form judges the host alone, or the names alone', () => {
  assert.equal(siteEntryProblem({ host: HOST }), undefined)
  assert.deepEqual(siteEntryProblem({ host: 'intranet' }), { field: 'host' })
  assert.equal(siteEntryProblem({ host: HOST, headers: ['Authorization', 'X-Key'] }), undefined)
  assert.deepEqual(siteEntryProblem({ host: HOST, headers: [] }), {
    field: 'headers',
    problem: 'count',
  })
  assert.deepEqual(siteEntryProblem({ host: HOST, headers: ['X-Key', 'X-KEY'] }), {
    field: 'header',
    name: 'X-KEY',
    problem: 'twice',
  })
  assert.deepEqual(siteEntryProblem({ host: HOST, headers: [7] as never }), {
    field: 'header',
    name: '',
    problem: 'name',
  })
  assert.equal(siteHeaderNameProblem('X-Key'), undefined)
  assert.equal(siteHeaderNameProblem('a:b'), 'name')
  assert.equal(siteHeaderNameProblem('Proxy-Authorization'), 'refused')
  assert.equal(siteHeaderValueProblem(' k '), undefined)
  assert.equal(siteHeaderValueProblem('é'), 'characters')
  assert.equal(siteHeaderValueProblem(''), 'length')
})
