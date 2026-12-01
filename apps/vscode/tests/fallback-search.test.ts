// The search fallback (no ripgrep): every file through read_file's guard - a link to a file of the
// deny list and a link out of the workspace are never read -, and literal text only (a model's
// regular expression never runs on the extension host's thread). A security boundary: each test
// has a mutation check (the PR lists them).
import assert from 'node:assert/strict'
import { mkdir, symlink, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { test } from 'node:test'
import { FALLBACK_REGEX_REFUSED, fallbackSearch } from '../src/tools/fallback-search.ts'
import { DEFAULT_DENY, PathRefusedError, createDenyList } from '../src/tools/paths.ts'
import {
  TOOL_LIMITS,
  createWorkspaceTools,
  type SearchRequest,
} from '../src/tools/workspace-tools.ts'
import { fsHost, tempDir } from './helpers/fs-host.ts'

const deny = createDenyList([...DEFAULT_DENY])

const request = (query: string, extra: Partial<SearchRequest> = {}): SearchRequest => ({
  query,
  isRegex: false,
  caseSensitive: false,
  lineChars: TOOL_LIMITS.lineChars,
  max: 100,
  accept: (rel) => !deny.denies(rel),
  ...extra,
})

/** A workspace with a secret, links to it and out of it, and one honest file. */
const workspace = async () => {
  const base = await tempDir()
  const root = path.join(base, 'project')
  const outside = path.join(base, 'outside')
  await mkdir(root, { recursive: true })
  await mkdir(outside, { recursive: true })
  await writeFile(path.join(root, '.env'), 'TOKEN=in-dotenv\n')
  await writeFile(path.join(outside, 'secret.txt'), 'TOKEN=outside-file\n')
  await writeFile(path.join(root, 'ok.txt'), 'first\nTOKEN=honest\n')
  await symlink('.env', path.join(root, 'notes.txt'))
  await symlink(path.join(outside, 'secret.txt'), path.join(root, 'out-link.txt'))
  await symlink(outside, path.join(root, 'out-dir'))
  // What `workspace.findFiles` lists (it follows links): the names, links included.
  const files = ['.env', 'notes.txt', 'ok.txt', 'out-dir/secret.txt', 'out-link.txt']
  return { folder: { name: 'project', path: root }, files }
}

test('fallback: a link to a file of the deny list and links out of the workspace are skipped, not read', async () => {
  const { folder, files } = await workspace()
  const out = await fallbackSearch(folder, files, request('token'))
  assert.deepEqual(out.matches, [{ path: 'ok.txt', line: 2, text: 'TOKEN=honest' }])
  assert.equal(out.truncated, false)
  const all = JSON.stringify(out)
  for (const leaked of ['in-dotenv', 'outside-file']) assert.ok(!all.includes(leaked), leaked)
})

test('fallback: literal text only - a regular expression is refused, saying ripgrep was not found', async () => {
  const { folder, files } = await workspace()
  await assert.rejects(
    fallbackSearch(folder, files, request('(a+)+$', { isRegex: true })),
    (err: unknown) => err instanceof PathRefusedError && err.message === FALLBACK_REGEX_REFUSED,
  )
  // The same characters as plain text are matched literally (no regex engine involved).
  await writeFile(path.join(folder.path, 'rx.txt'), 'x (a+)+$ y\naaaaaaaaaaaaaaaaaaaaaaaaaaaaab\n')
  const literal = await fallbackSearch(folder, ['rx.txt'], request('(a+)+$'))
  assert.deepEqual(literal.matches, [{ path: 'rx.txt', line: 1, text: 'x (a+)+$ y' }])
  // `.` is not a wildcard.
  const dot = await fallbackSearch(folder, ['ok.txt'], request('fir.t'))
  assert.deepEqual(dot.matches, [])
})

test('fallback: case-sensitive and the result bound', async () => {
  const { folder } = await workspace()
  assert.deepEqual(
    (await fallbackSearch(folder, ['ok.txt'], request('Token', { caseSensitive: true }))).matches,
    [],
  )
  assert.deepEqual(
    (await fallbackSearch(folder, ['ok.txt'], request('TOKEN', { caseSensitive: true }))).matches,
    [{ path: 'ok.txt', line: 2, text: 'TOKEN=honest' }],
  )
  await writeFile(path.join(folder.path, 'many.txt'), 'hit\nhit\nhit\n')
  const out = await fallbackSearch(folder, ['many.txt'], request('hit', { max: 2 }))
  assert.equal(out.matches.length, 2)
  assert.equal(out.truncated, true)
})

test('fallback through search_text: the model reads the refusal as an error, the guard as missing hits', async () => {
  const { folder, files } = await workspace()
  const host = fsHost([folder])
  host.searchText = async (f, req) => {
    if (req.isRegex) throw new PathRefusedError(FALLBACK_REGEX_REFUSED)
    return fallbackSearch(f, files, req)
  }
  const tools = createWorkspaceTools(host)
  const run = (input: Record<string, unknown>) =>
    (tools.search_text!.execute as (i: unknown, o: unknown) => Promise<Record<string, unknown>>)(
      input,
      { toolCallId: 't', messages: [] },
    )
  assert.deepEqual(await run({ query: 'a+', isRegex: true }), { error: FALLBACK_REGEX_REFUSED })
  const ok = await run({ query: 'token' })
  assert.deepEqual(ok.matches, [{ path: 'ok.txt', line: 2, text: 'TOKEN=honest' }])
})
