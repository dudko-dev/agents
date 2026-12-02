// The model on this device is a DELIBERATE COPY of the app's e5 entry
// (`apps/app/src/device-models/models.ts`): this test reads the app's file and fails when the
// repository, the commit, a file, its size or its hash, e5's window or its prefixes differ - change
// both in the same pull request.
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import {
  E5_MODEL,
  E5_WINDOW,
  MB,
  MODEL_HOST,
  e5Input,
  modelBytes,
  modelMegabytes,
} from '../src/index/device/catalog.ts'

const appFile = fileURLToPath(new URL('../../app/src/device-models/models.ts', import.meta.url))
const appAdapters = fileURLToPath(
  new URL('../../app/src/device-models/adapters.ts', import.meta.url),
)
const ownEmbedder = fileURLToPath(new URL('../src/index/device/embedder.ts', import.meta.url))
const ownPooling = fileURLToPath(new URL('../src/index/device/pooling.ts', import.meta.url))

/** A function's code as text: comments, blank space and the name of the token estimate out. */
const codeOf = (file: string, start: string, end = '\n}\n'): string => {
  const text = readFileSync(file, 'utf8')
  const at = text.indexOf(start)
  assert.ok(at >= 0, `${start} in ${file}`)
  return text
    .slice(at, text.indexOf(end, at) + end.length)
    .replace(/^\s*\/\/.*$/gm, '')
    .replace(/\b(embeddingTokens|estimateTokens)\b/g, 'tokens')
    .replace(/\s+/g, '')
}

test("the catalogue is the app's e5 entry, file for file", () => {
  // In this monorepo the app is always there: a missing file is a failure, not a skip.
  assert.ok(existsSync(appFile), appFile)
  const text = readFileSync(appFile, 'utf8').replace(/(\d)_(?=\d)/g, '$1')
  const start = text.indexOf("'multilingual-e5-small': {")
  assert.ok(start > 0, 'the app still has the e5 entry')
  const entry = text.slice(start, text.indexOf('dtype:', start))
  assert.ok(entry.includes(`repo: '${E5_MODEL.repo}'`), 'repo')
  assert.ok(entry.includes(`revision: '${E5_MODEL.revision}'`), 'revision')
  assert.ok(entry.includes(`license: '${E5_MODEL.license}'`), 'license')
  const files = [...entry.matchAll(/path: '([^']+)',\s*bytes: (\d+),\s*sha256: '([0-9a-f]{64})'/g)]
  assert.deepEqual(
    files.map(([, p, b, h]) => ({ path: p, bytes: Number(b), sha256: h })),
    E5_MODEL.files.map((f) => ({ ...f })),
  )
  assert.ok(text.includes(`MODEL_HOST = '${MODEL_HOST}'`))
  assert.ok(text.includes(`MB = ${MB}`))
  assert.ok(
    text.includes(
      `E5_WINDOW = { maxChars: ${E5_WINDOW.maxChars}, maxEstimatedTokens: ${E5_WINDOW.maxEstimatedTokens} }`,
    ),
  )
  assert.ok(text.includes("`${purpose === 'query' ? 'query' : 'passage'}: ${text}`"))
})

test('the size the consent names', () => {
  assert.equal(modelBytes(E5_MODEL), 135_392_016)
  assert.equal(modelMegabytes(E5_MODEL), '129.1 MB')
  assert.equal(e5Input('query', 'x'), 'query: x')
  assert.equal(e5Input('document', 'x'), 'passage: x')
})

test("splitForWindow and meanVector are the app's, line for line", () => {
  assert.ok(existsSync(appAdapters), appAdapters)
  assert.equal(
    codeOf(ownEmbedder, 'export const splitForWindow'),
    codeOf(appAdapters, 'export const splitForWindow'),
  )
  assert.equal(
    codeOf(ownPooling, 'export const meanVector'),
    codeOf(appAdapters, 'export const meanVector'),
  )
})

test("the size in the setting is the catalogue's", () => {
  const pkg = readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')
  assert.ok(pkg.includes(`multilingual-e5-small, ${modelMegabytes(E5_MODEL)} downloaded once`))
})
