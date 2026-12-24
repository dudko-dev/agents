// The built package: the main entry never loads node:sqlite (the package runs on Node 22.6, where
// it is behind a flag), and a Node without it is told so by the store's subpath only. Needs the
// build (nx builds before it tests); skipped on a checkout with no dist/.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const skip = !existsSync('./dist/store-sqlite.js')

const run = (code: string, args: string[] = [], type: string = 'module'): unknown =>
  JSON.parse(
    execFileSync(process.execPath, [...args, `--input-type=${type}`, '-e', code], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    }),
  )

// What a child reports: whether Node has loaded its sqlite module after each step, and what opening
// a store gave.
const steps = (load: (path: string) => string): string => `
const { tmpdir } = ${load('node:os')}
const { join } = ${load('node:path')}
const { existsSync, rmSync } = ${load('node:fs')}
const loaded = () => process.moduleLoadList.some((m) => m === 'NativeModule sqlite')
const out = {}
const main = ${load('./dist/index')}
out.createAgent = typeof main.createAgent
out.afterMain = loaded()
const store = ${load('./dist/store-sqlite')}
out.afterSubpath = loaded()
const dir = join(tmpdir(), 'store-package-' + process.pid)
try {
  const db = await store.openSqliteStore({ path: join(dir, 'store.db') })
  await db.close()
  out.opened = true
} catch (e) {
  out.error = { code: e.code, message: e.message }
  out.made = existsSync(dir)
}
out.afterOpen = loaded()
rmSync(dir, { recursive: true, force: true })
process.stdout.write(JSON.stringify(out))
`

const esm = steps((p) => `await import('${p.startsWith('.') ? `${p}.js` : p}')`)
const cjs = `;(async () => {${steps((p) => `require('${p.startsWith('.') ? `${p}.cjs` : p}')`)}})()`

test(
  'the main entry never loads node:sqlite; the subpath does when a store opens',
  { skip },
  () => {
    const expected = {
      createAgent: 'function',
      afterMain: false,
      afterSubpath: false,
      opened: true,
      afterOpen: true,
    }
    assert.deepEqual(run(esm), expected, 'ESM')
    assert.deepEqual(run(cjs, [], 'commonjs'), expected, 'CommonJS')
  },
)

test('a Node without node:sqlite is told so by the store, and by nothing else', { skip }, () => {
  for (const [code, type] of [
    [esm, 'module'],
    [cjs, 'commonjs'],
  ] as const) {
    const out = run(code, ['--no-experimental-sqlite'], type) as {
      createAgent: string
      error: { code: string; message: string }
      made: boolean
    }
    assert.equal(out.createAgent, 'function')
    assert.equal(out.error.code, 'store_unusable')
    assert.match(
      out.error.message,
      /node:sqlite module, which Node .* does not provide: use Node 22\.13\.0 or newer/,
    )
    assert.equal(out.made, false, 'nothing is made before the refusal')
  }
})

test('no build of the package imports node:sqlite', { skip }, () => {
  for (const file of ['index.js', 'index.cjs', 'store-sqlite.js', 'store-sqlite.cjs', 'cli.js']) {
    const text = readFileSync(`./dist/${file}`, 'utf8')
    assert.doesNotMatch(text, /(from\s*|require\(|import\()\s*["'](node:)?sqlite["']/, file)
    if (!file.startsWith('store-sqlite')) assert.doesNotMatch(text, /node:sqlite/, file)
  }
})
