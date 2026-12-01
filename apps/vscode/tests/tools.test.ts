// The four workspace tools over real files: what they return, their bounds, the deny list in
// every one of them, `.gitignore` and `files.exclude` honoured, the data note on every result
// that carries the workspace's text.
import assert from 'node:assert/strict'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { DATA_NOTE, TOOL_LIMITS, createWorkspaceTools } from '../src/tools/workspace-tools.ts'
import { isReadOnlyTool } from '@dudko.dev/agent'
import { NO_RG, fsHost, tempDir } from './helpers/fs-host.ts'

const project = async () => {
  const base = await tempDir()
  const root = path.join(base, 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await mkdir(path.join(root, 'dist'), { recursive: true })
  await mkdir(path.join(root, '.git'), { recursive: true })
  await writeFile(path.join(root, 'src', 'a.ts'), 'export const answer = 42\n// TODO: tidy\n')
  await writeFile(path.join(root, 'src', 'b.ts'), 'import { answer } from "./a"\n')
  await writeFile(path.join(root, 'dist', 'a.js'), 'const answer = 42 // TODO built\n')
  await writeFile(path.join(root, '.gitignore'), 'dist/\n')
  await writeFile(path.join(root, '.git', 'config'), 'answer TODO\n')
  await writeFile(path.join(root, '.env'), 'API_TOKEN=answer TODO\n')
  await writeFile(path.join(root, 'server.pem'), '-----BEGIN answer TODO-----\n')
  await writeFile(path.join(base, 'outside.txt'), 'answer TODO outside\n')
  const host = fsHost([{ name: 'project', path: root }])
  const tools = createWorkspaceTools(host)
  const call = async (name: string, input: Record<string, unknown>) =>
    (await tools[name]!.execute!(
      input as never,
      {
        toolCallId: 't',
        messages: [],
        abortSignal: new AbortController().signal,
      } as never,
    )) as Record<string, unknown>
  return { base, root, host, tools, call }
}

test('every tool is read-only, and there are exactly four', async () => {
  const { tools } = await project()
  assert.deepEqual(Object.keys(tools).sort(), [
    'list_files',
    'open_file',
    'read_file',
    'search_text',
  ])
  for (const t of Object.values(tools)) assert.equal(isReadOnlyTool(t), true)
})

test('read_file: numbered lines, a range, the data note', async () => {
  const { call } = await project()
  const all = await call('read_file', { path: 'src/a.ts' })
  assert.equal(all.path, 'src/a.ts')
  assert.equal(all.totalLines, 2)
  assert.equal(all.note, DATA_NOTE)
  assert.match(String(all.content), /^ {4}1 {2}export const answer = 42\n {4}2 {2}\/\/ TODO: tidy$/)
  const second = await call('read_file', { path: 'src/a.ts', startLine: 2, endLine: 2 })
  assert.equal(second.startLine, 2)
  assert.equal(second.endLine, 2)
  assert.match(String(second.content), /TODO: tidy/)
  assert.doesNotMatch(String(second.content), /answer = 42/)
})

test('read_file: refusals are results the model reads, never a throw', async () => {
  const { call, root, base } = await project()
  await symlink(path.join(base, 'outside.txt'), path.join(root, 'link.txt'))
  assert.match(String((await call('read_file', { path: '.env' })).error), /deny list/)
  assert.match(String((await call('read_file', { path: '../outside.txt' })).error), /"\.\."/)
  assert.match(
    String((await call('read_file', { path: path.join(base, 'outside.txt') })).error),
    /absolute/,
  )
  assert.match(
    String((await call('read_file', { path: 'link.txt' })).error),
    /outside the workspace/,
  )
  assert.match(String((await call('read_file', { path: 'src' })).error), /not a file/)
})

test('guard: read_file refuses a file over the size cap and a binary file', async () => {
  const { root, host } = await project()
  await writeFile(path.join(root, 'big.txt'), 'x'.repeat(2048))
  await writeFile(path.join(root, 'blob.bin'), Buffer.from([1, 2, 0, 3]))
  const small = createWorkspaceTools({ ...host, maxReadBytes: () => 1024 })
  const exec = (input: Record<string, unknown>) =>
    small.read_file!.execute!(
      input as never,
      { toolCallId: 't', messages: [] } as never,
    ) as Promise<Record<string, unknown>>
  assert.match(String((await exec({ path: 'big.txt' })).error), /over the 1024-byte limit/)
  assert.match(String((await exec({ path: 'blob.bin' })).error), /binary/)
})

test('read_file: a long file is cut at the line and character caps, saying where to go on', async () => {
  const { root, call } = await project()
  const lines = Array.from({ length: TOOL_LIMITS.readLines + 50 }, (_, i) => `line ${i + 1}`)
  await writeFile(path.join(root, 'long.txt'), lines.join('\n'))
  const r = await call('read_file', { path: 'long.txt' })
  assert.equal(r.endLine, TOOL_LIMITS.readLines)
  assert.equal(r.truncated, true)
  assert.match(String(r.more), new RegExp(`line ${TOOL_LIMITS.readLines + 1}`))
  await writeFile(
    path.join(root, 'wide.txt'),
    Array.from({ length: 300 }, () => 'y'.repeat(1000)).join('\n'),
  )
  const w = await call('read_file', { path: 'wide.txt' })
  assert.ok(String(w.content).length <= TOOL_LIMITS.readChars)
  assert.equal(w.truncated, true)
})

test(
  'list_files: a capped listing is always the first files by path (ripgrep walks in parallel)',
  { skip: NO_RG },
  async () => {
    const { root, call } = await project()
    const names: string[] = []
    for (let d = 0; d < 8; d += 1) {
      await mkdir(path.join(root, 'many', `d${d}`), { recursive: true })
      for (let f = 0; f < 25; f += 1) {
        const rel = `many/d${d}/f${String(f).padStart(2, '0')}.txt`
        await writeFile(path.join(root, ...rel.split('/')), 'x\n')
        names.push(rel)
      }
    }
    names.sort()
    for (let i = 0; i < 20; i += 1) {
      const r = await call('list_files', { glob: 'many/**', max: 7 })
      assert.deepEqual(r.files, names.slice(0, 7), `run ${i + 1}`)
      assert.equal(r.truncated, true)
    }
  },
)

test(
  'list_files: honours .gitignore, skips .git and the deny list, a glob narrows it',
  { skip: NO_RG },
  async () => {
    const { call } = await project()
    const r = await call('list_files', {})
    assert.deepEqual(r.files, ['.gitignore', 'src/a.ts', 'src/b.ts'])
    const ts = await call('list_files', { glob: 'src/**/*.ts', max: 1 })
    assert.deepEqual(ts.files, ['src/a.ts'])
    assert.equal(ts.truncated, true)
    assert.match(String((await call('list_files', { glob: '../**' })).error), /"\.\."/)
    assert.match(String((await call('list_files', { glob: '/etc/*' })).error), /absolute/)
  },
)

test('list_files: files.exclude patterns are left out', { skip: NO_RG }, async () => {
  const { call, host } = await project()
  host.excludes = ['**/b.ts']
  assert.deepEqual((await call('list_files', {})).files, ['.gitignore', 'src/a.ts'])
})

test(
  'guard: search_text never returns a denied file, an ignored one or one outside',
  { skip: NO_RG },
  async () => {
    const { call } = await project()
    const r = await call('search_text', { query: 'TODO' })
    assert.deepEqual(
      (r.matches as { path: string; line: number }[]).map((m) => `${m.path}:${m.line}`),
      ['src/a.ts:2'],
    )
    assert.equal(r.note, DATA_NOTE)
    const re = await call('search_text', { query: 'answer\\s*=', isRegex: true })
    assert.deepEqual(
      (re.matches as { path: string }[]).map((m) => m.path),
      ['src/a.ts'],
    )
    assert.match(
      String((await call('search_text', { query: '(', isRegex: true })).error),
      /not valid/,
    )
    const caseHit = await call('search_text', { query: 'todo', caseSensitive: true })
    assert.equal(caseHit.count, 0)
  },
)

test(
  'guard: the deny list is applied when a person widens nothing - changing it changes the results',
  { skip: NO_RG },
  async () => {
    const { call, host } = await project()
    host.deny = []
    const r = await call('search_text', { query: 'API_TOKEN' })
    assert.deepEqual(
      (r.matches as { path: string }[]).map((m) => m.path),
      ['.env'],
    )
  },
)

test('open_file: the real path and the line go to the editor; outside and denied are refused', async () => {
  const { call, host, root } = await project()
  assert.deepEqual(await call('open_file', { path: 'src/b.ts', line: 1 }), {
    opened: 'src/b.ts',
    line: 1,
  })
  assert.deepEqual(host.opened, [{ realPath: path.join(root, 'src', 'b.ts'), line: 1 }])
  assert.match(String((await call('open_file', { path: '../outside.txt' })).error), /"\.\."/)
  assert.match(String((await call('open_file', { path: '.env' })).error), /deny list/)
  assert.equal(host.opened.length, 1)
})

test(
  'several folders: paths carry the folder name; a glob may pick a folder',
  { skip: NO_RG },
  async () => {
    const base = await tempDir()
    for (const name of ['web', 'api']) {
      await mkdir(path.join(base, name, 'src'), { recursive: true })
      await writeFile(path.join(base, name, 'src', 'main.ts'), `// ${name} main\n`)
    }
    const host = fsHost([
      { name: 'web', path: path.join(base, 'web') },
      { name: 'api', path: path.join(base, 'api') },
    ])
    const tools = createWorkspaceTools(host)
    const run = (name: string, input: Record<string, unknown>) =>
      tools[name]!.execute!(input as never, { toolCallId: 't', messages: [] } as never) as Promise<
        Record<string, unknown>
      >
    assert.deepEqual((await run('list_files', {})).files, ['web/src/main.ts', 'api/src/main.ts'])
    assert.deepEqual((await run('list_files', { glob: 'api/**' })).files, ['api/src/main.ts'])
    assert.match(String((await run('read_file', { path: 'api/src/main.ts' })).content), /api main/)
    const found = await run('search_text', { query: 'main' })
    assert.deepEqual((found.matches as { path: string }[]).map((m) => m.path).sort(), [
      'api/src/main.ts',
      'web/src/main.ts',
    ])
  },
)
