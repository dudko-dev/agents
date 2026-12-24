// The built `@dudko.dev/agent/search` (`package.json`'s exports): ESM and CommonJS, standing alone.
// Needs the build (nx builds before it tests); skipped on a checkout with no dist/.
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'

const skip = !existsSync('./dist/search.js')

const use = `
const engine = new search.SearchEngine()
engine.put({ kind: 'file', key: 'a', path: '/a.md', format: 'markdown', text: '# Trees\\nwalnut' })
const [hit] = engine.search({ kind: 'file', query: 'walnut' })
process.stdout.write(JSON.stringify([search.TOKENIZER_ID, hit.chunk, hit.heading]))
`

test('the subpath works as ESM and as CommonJS, by its own name', { skip }, () => {
  for (const [type, load] of [
    ['module', `const search = await import('@dudko.dev/agent/search')`],
    ['commonjs', `const search = require('@dudko.dev/agent/search')`],
  ]) {
    const out = execFileSync(process.execPath, [`--input-type=${type}`, '-e', `${load}\n${use}`], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
    })
    assert.deepEqual(JSON.parse(out), ['t1-basic', 'a#0', 'Trees'], type)
  }
})

test('the subpath imports nothing, and the main entry holds nothing of it', { skip }, () => {
  for (const file of ['search.js', 'search.cjs']) {
    const text = readFileSync(`./dist/${file}`, 'utf8')
    assert.doesNotMatch(text, /(\bfrom\s*|\brequire\(|\bimport\()\s*["']/, file)
  }
  for (const file of ['index.js', 'index.cjs']) {
    assert.doesNotMatch(readFileSync(`./dist/${file}`, 'utf8'), /t1-basic|SearchEngine/, file)
  }
})
