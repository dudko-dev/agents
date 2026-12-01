// The editor's code tools (`src/tools/code-tools.ts`) over a double of the editor: every place a
// language server names goes through the reading guard (inside the workspace - links resolved -,
// never the deny list) or is left out; bounded; the data note; read-only; review comments only at
// a guarded file, plain text, capped. Each guard with a mutation check.
import assert from 'node:assert/strict'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { isReadOnlyTool } from '@dudko.dev/agent'
import {
  CODE_LIMITS,
  createCodeTools,
  type CodeHost,
  type ReviewComment,
} from '../src/tools/code-tools.ts'
import { DATA_NOTE } from '../src/tools/workspace-tools.ts'
import { fsHost, tempDir } from './helpers/fs-host.ts'

const project = async () => {
  const base = await tempDir()
  const root = path.join(base, 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(
    path.join(root, 'src', 'a.ts'),
    'export const greet = (n: string) => n\nconst x = greet("a")\n',
  )
  await writeFile(path.join(root, '.env'), 'SECRET=1\n')
  await writeFile(path.join(base, 'outside.ts'), 'secret outside\n')
  await symlink(path.join(base, 'outside.ts'), path.join(root, 'src', 'link.ts'))
  return { base, root, host: fsHost([{ name: 'project', path: root }]) }
}

const exec = (t: unknown, input: unknown) =>
  (t as { execute: (i: unknown, o: unknown) => Promise<Record<string, unknown>> }).execute(input, {
    toolCallId: 'x',
    messages: [],
  })

test('guard: every code tool is read-only', async () => {
  const { host } = await project()
  const code: CodeHost = {
    problems: () => [],
    workspaceSymbols: async () => [],
    references: async () => [],
    definitions: async () => [],
  }
  const tools = createCodeTools(host, code, { add: async () => {} })
  for (const [name, t] of Object.entries(tools)) assert.ok(isReadOnlyTool(t), name)
})

test('guard: get_problems - only files inside the workspace and not denied; bounded; data', async () => {
  const { base, root, host } = await project()
  const problems = [
    {
      fsPath: path.join(root, 'src', 'a.ts'),
      line: 1,
      column: 1,
      severity: 'warning' as const,
      message: 'unused',
    },
    {
      fsPath: path.join(root, 'src', 'a.ts'),
      line: 2,
      column: 7,
      severity: 'error' as const,
      message: 'bad‮ type',
      source: 'ts',
    },
    {
      fsPath: path.join(root, '.env'),
      line: 1,
      column: 1,
      severity: 'error' as const,
      message: 'SECRET=1 is wrong',
    },
    {
      fsPath: path.join(base, 'outside.ts'),
      line: 1,
      column: 1,
      severity: 'error' as const,
      message: 'outside',
    },
    {
      fsPath: path.join(root, 'src', 'link.ts'),
      line: 1,
      column: 1,
      severity: 'error' as const,
      message: 'through a link',
    },
  ]
  const tools = createCodeTools(host, {
    problems: () => problems,
    workspaceSymbols: async () => [],
    references: async () => [],
    definitions: async () => [],
  })
  const out = await exec(tools.get_problems, {})
  assert.equal(out.note, DATA_NOTE)
  assert.deepEqual(out.problems, [
    { path: 'src/a.ts', line: 2, column: 7, severity: 'error', message: 'bad type', source: 'ts' },
    { path: 'src/a.ts', line: 1, column: 1, severity: 'warning', message: 'unused' },
  ])
  assert.equal(out.hidden, 3)
  assert.doesNotMatch(JSON.stringify(out), /SECRET|outside|through a link/)
  const errors = await exec(tools.get_problems, { severity: 'error' })
  assert.equal((errors.problems as unknown[]).length, 1)
  const capped = await exec(tools.get_problems, { max: 1 })
  assert.equal((capped.problems as unknown[]).length, 1)
  assert.equal(capped.truncated, true)
  assert.match(JSON.stringify(await exec(tools.get_problems, { path: '.env' })), /deny list/)
})

test('guard: symbols, references and definitions - places outside or denied left out', async () => {
  const { base, root, host } = await project()
  const a = path.join(root, 'src', 'a.ts')
  const asked: [string, number, number][] = []
  const places = [
    { fsPath: a, line: 2, column: 11 },
    // The same place from a second provider: once.
    { fsPath: a, line: 2, column: 11 },
    { fsPath: path.join(root, '.env'), line: 1, column: 1 },
    { fsPath: path.join(base, 'outside.ts'), line: 1, column: 1 },
    { fsPath: path.join(root, 'src', 'link.ts'), line: 1, column: 1 },
  ]
  const tools = createCodeTools(host, {
    problems: () => [],
    workspaceSymbols: async (q) =>
      places.map((location) => ({ name: q, kind: 'Function', location })),
    references: async (f, l, c) => (asked.push([f, l, c]), places),
    definitions: async (f, l, c) => (asked.push([f, l, c]), places.slice(0, 1)),
  })
  const sym = await exec(tools.find_symbol, { query: 'greet' })
  assert.deepEqual(sym.symbols, [{ name: 'greet', kind: 'Function', path: 'src/a.ts', line: 2 }])
  assert.equal(sym.hidden, 3)
  const refs = await exec(tools.find_references, { path: 'src/a.ts', line: 2, symbol: 'greet' })
  assert.equal(refs.note, DATA_NOTE)
  assert.deepEqual(refs.locations, [
    { path: 'src/a.ts', line: 2, column: 11, text: 'const x = greet("a")' },
  ])
  assert.doesNotMatch(JSON.stringify(refs), /SECRET|secret outside/)
  // The symbol named → its column on that line (1-based).
  assert.deepEqual(asked[0], [a, 2, 11])
  await exec(tools.go_to_definition, { path: 'src/a.ts', line: 1, symbol: 'greet' })
  assert.deepEqual(asked[1], [a, 1, 14])
  // The model's place itself is guarded.
  for (const p of ['.env', '../outside.ts', 'src/link.ts']) {
    assert.match(
      JSON.stringify(await exec(tools.find_references, { path: p, line: 1 })),
      /deny list|outside|\.\./,
      p,
    )
  }
  assert.match(
    JSON.stringify(
      await exec(tools.find_references, { path: 'src/a.ts', line: 1, symbol: 'nope' }),
    ),
    /not on line 1/,
  )
})

test('guard: review comments - a guarded file, plain text cleaned, capped in number', async () => {
  const { host } = await project()
  const shown: ReviewComment[] = []
  const tools = createCodeTools(
    host,
    {
      problems: () => [],
      workspaceSymbols: async () => [],
      references: async () => [],
      definitions: async () => [],
    },
    { add: async (c) => void shown.push(c) },
  )
  const ok = await exec(tools.add_review_comment, {
    path: 'src/a.ts',
    line: 2,
    severity: 'issue',
    message: 'greet​ is called with a literal',
  })
  assert.deepEqual(ok, { commented: 'src/a.ts:2' })
  assert.equal(shown[0]!.message, 'greet is called with a literal')
  for (const p of ['.env', 'src/link.ts', '../outside.ts']) {
    const out = await exec(tools.add_review_comment, {
      path: p,
      line: 1,
      severity: 'nit',
      message: 'x',
    })
    assert.ok('error' in out, p)
  }
  assert.equal(shown.length, 1)
  for (let i = 1; i < CODE_LIMITS.comments; i++) {
    await exec(tools.add_review_comment, {
      path: 'src/a.ts',
      line: 1,
      severity: 'nit',
      message: 'n',
    })
  }
  assert.match(
    JSON.stringify(
      await exec(tools.add_review_comment, {
        path: 'src/a.ts',
        line: 1,
        severity: 'nit',
        message: 'n',
      }),
    ),
    /at most/,
  )
  assert.equal(shown.length, CODE_LIMITS.comments)
  // Without a review host there is no comment tool at all.
  assert.equal(
    createCodeTools(host, {
      problems: () => [],
      workspaceSymbols: async () => [],
      references: async () => [],
      definitions: async () => [],
    }).add_review_comment,
    undefined,
  )
})
