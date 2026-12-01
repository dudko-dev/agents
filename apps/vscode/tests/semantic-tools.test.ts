// `search_code_semantic` (`src/tools/semantic-tools.ts`): read-only; file:line ranges with a
// snippet under the data note; every hit through the reading guard AGAIN - a denied file, one
// outside the workspace or through a link out never appears, whatever the index says (each guard
// with a mutation check); when the index cannot answer, the reason and the fallback on symbols and
// ripgrep.
import assert from 'node:assert/strict'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { isReadOnlyTool } from '@dudko.dev/agent'
import { createCodeIndex } from '../src/index/code-index.ts'
import type { SearchAnswer } from '../src/index/manager.ts'
import type { CodeHost } from '../src/tools/code-tools.ts'
import { SEMANTIC_TOOL, createSemanticTools } from '../src/tools/semantic-tools.ts'
import { DATA_NOTE } from '../src/tools/workspace-tools.ts'
import { NO_RG, fsHost, tempDir } from './helpers/fs-host.ts'
import { fakeEmbedder, walkSource } from './helpers/index-fakes.ts'

const exec = (tools: Record<string, unknown>, input: unknown) =>
  (
    tools[SEMANTIC_TOOL] as {
      execute: (i: unknown, o: unknown) => Promise<Record<string, unknown>>
    }
  ).execute(input, { toolCallId: 'x', messages: [] })

const project = async () => {
  const base = await tempDir('vscode-sem-')
  const root = path.join(base, 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(
    path.join(root, 'src', 'db.ts'),
    'export function connectDatabase(url: string) {\n  return openPool(url)\n}\n',
  )
  await writeFile(path.join(root, '.env'), 'DATABASE_PASSWORD=never-sent\n')
  await writeFile(path.join(base, 'outside.ts'), 'export const database = "outside secret"\n')
  await symlink(path.join(base, 'outside.ts'), path.join(root, 'src', 'link.ts'))
  const folders = [{ name: 'project', path: root }]
  return { base, root, folders, host: fsHost(folders) }
}

/** A search that answers whatever hits it is given (an index that holds anything). */
const answering = (answer: SearchAnswer) => ({ search: async () => answer })

test('guard: the tool is read-only', async () => {
  const { host } = await project()
  const tools = createSemanticTools(host, answering({ hits: [] }))
  assert.ok(isReadOnlyTool(tools[SEMANTIC_TOOL]!))
})

test('results: file:line ranges with the snippet read now, under the data note', async () => {
  const { host } = await project()
  const out = await exec(
    createSemanticTools(
      host,
      answering({
        hits: [
          {
            path: 'src/db.ts',
            startLine: 1,
            endLine: 3,
            symbol: 'connectDatabase',
            score: 0.91234,
          },
        ],
      }),
    ),
    { query: 'database connection' },
  )
  assert.equal(out.note, DATA_NOTE)
  const [r] = out.results as Record<string, unknown>[]
  assert.equal(r!.location, 'src/db.ts:1-3')
  assert.equal(r!.symbol, 'connectDatabase')
  assert.equal(r!.score, 0.912)
  assert.match(String(r!.snippet), /openPool/)
})

test('guard: a hit on a denied file, outside the workspace or through a link out is never shown', async () => {
  const { host } = await project()
  const out = await exec(
    createSemanticTools(
      host,
      answering({
        hits: [
          { path: '.env', startLine: 1, endLine: 1, score: 0.99 },
          { path: '../outside.ts', startLine: 1, endLine: 1, score: 0.98 },
          { path: 'src/link.ts', startLine: 1, endLine: 1, score: 0.97 },
          { path: 'src/db.ts', startLine: 1, endLine: 3, score: 0.5 },
        ],
      }),
    ),
    { query: 'database' },
  )
  const text = JSON.stringify(out)
  assert.doesNotMatch(text, /never-sent/)
  assert.doesNotMatch(text, /outside secret/)
  assert.deepEqual(
    (out.results as { path: string }[]).map((r) => r.path),
    ['src/db.ts'],
  )
  assert.equal(out.hidden, 3)
})

test('guard: a file indexed before it was denied is not shown once it is (a real index)', async () => {
  const { root, folders, host } = await project()
  const source = walkSource(folders)
  const index = createCodeIndex({ source, embedder: fakeEmbedder(), maxFileBytes: 65536 })
  await index.build()
  assert.ok(index.paths().includes('src/db.ts'))
  // The deny list grows (the person's setting, or a project's Read rule) - the index still holds it.
  host.deny.push('src/db.ts')
  const out = await exec(
    createSemanticTools(host, {
      search: async (q, k) => ({ hits: await index.query(q, k) }),
    }),
    { query: 'connect database' },
  )
  assert.doesNotMatch(JSON.stringify(out), /openPool/)
  assert.ok(!(out.results as unknown[] | undefined)?.length)
  void root
})

test(
  'unavailable: the reason, then places from the symbols and ripgrep - still guarded',
  { skip: NO_RG },
  async () => {
    const { root, base, host } = await project()
    const code: CodeHost = {
      problems: () => [],
      workspaceSymbols: async () => [
        {
          name: 'connectDatabase',
          kind: 'Function',
          location: { fsPath: path.join(root, 'src', 'db.ts'), line: 1, column: 17 },
        },
        {
          name: 'DATABASE_PASSWORD',
          kind: 'Variable',
          location: { fsPath: path.join(root, '.env'), line: 1, column: 1 },
        },
        {
          name: 'database',
          kind: 'Variable',
          location: { fsPath: path.join(base, 'outside.ts'), line: 1, column: 1 },
        },
      ],
      references: async () => [],
      definitions: async () => [],
    }
    const out = await exec(
      createSemanticTools(host, answering({ unavailable: 'The code index is off' }), code),
      { query: 'connectDatabase pool' },
    )
    assert.equal(out.fallback, 'The code index is off')
    const results = out.results as { source: string; path: string }[]
    assert.ok(results.some((r) => r.source === 'symbol' && r.path === 'src/db.ts'))
    assert.ok(results.some((r) => r.source === 'text' && r.path === 'src/db.ts'))
    assert.ok(
      results.every((r) => r.path === 'src/db.ts'),
      JSON.stringify(results),
    )
    assert.doesNotMatch(JSON.stringify(out), /never-sent|outside secret/)
  },
)
