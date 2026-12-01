// The git tools (`src/tools/git-tools.ts`) on a real repository (the git CLI stands in for VS
// Code's git extension: `helpers/git-cli.ts`). Each guard here has a mutation check.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { isReadOnlyTool } from '@dudko.dev/agent'
import {
  checkBranchName,
  createGitTools,
  filterPatch,
  gitPathFilter,
} from '../src/tools/git-tools.ts'
import { DEFAULT_DENY } from '../src/tools/paths.ts'
import { fsHost, tempDir } from './helpers/fs-host.ts'
import { NO_GIT, cliGitHost, git } from './helpers/git-cli.ts'

const opts = { toolCallId: 't', messages: [], context: {} } as never

const repo = async () => {
  const base = await tempDir()
  const root = path.join(base, 'repo')
  await mkdir(path.join(root, 'src'), { recursive: true })
  git(base, 'init', '-q', '-b', 'main', root)
  await writeFile(path.join(root, 'src', 'a.ts'), 'one\n')
  await writeFile(path.join(root, '.env'), 'TOKEN=committed-secret\n')
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'first')
  await writeFile(path.join(root, 'src', 'a.ts'), 'one\ntwo\n')
  await writeFile(path.join(root, '.env'), 'TOKEN=changed-secret\n')
  await writeFile(path.join(root, 'src', 'new.ts'), 'new\n')
  const log: string[] = []
  let confirm = true
  const host = fsHost([{ name: 'repo', path: root }])
  const gitHost = cliGitHost([root], () => confirm, log)
  const tools = createGitTools({ host, git: gitHost })
  return { root, tools, log, setConfirm: (v: boolean) => (confirm = v) }
}

test('the read-only tools are marked read-only; the others are not', { skip: NO_GIT }, async () => {
  const { tools } = await repo()
  for (const n of ['git_status', 'git_diff', 'git_log', 'git_blame']) {
    assert.equal(isReadOnlyTool(tools[n]!), true, n)
  }
  for (const n of ['git_stage', 'git_commit', 'git_branch', 'git_stash', 'git_push']) {
    assert.equal(isReadOnlyTool(tools[n]!), false, n)
  }
})

test('guard: status and diff leave out the deny list (.env)', { skip: NO_GIT }, async () => {
  const { tools } = await repo()
  const status = (await tools.git_status!.execute!({}, opts)) as {
    branch: string
    changes: { path: string }[]
    hidden?: number
  }
  assert.equal(status.branch, 'main')
  assert.deepEqual(status.changes.map((c) => c.path).sort(), ['src/a.ts', 'src/new.ts'])
  assert.equal(status.hidden, 1)
  const diff = (await tools.git_diff!.execute!({}, opts)) as { diff: string; hidden?: number }
  assert.match(diff.diff, /\+two/)
  assert.doesNotMatch(diff.diff, /secret/)
  assert.equal(diff.hidden, 1)
  // Narrowed to a path.
  const one = (await tools.git_diff!.execute!({ path: 'src/a.ts' }, opts)) as { diff: string }
  assert.match(one.diff, /a\/src\/a\.ts/)
  // The path guard: a denied file is refused by name.
  assert.match(JSON.stringify(await tools.git_diff!.execute!({ path: '.env' }, opts)), /deny list/)
  assert.match(JSON.stringify(await tools.git_blame!.execute!({ path: '.env' }, opts)), /deny list/)
  assert.match(JSON.stringify(await tools.git_log!.execute!({ path: '../x' }, opts)), /refused/)
})

test('log and blame', { skip: NO_GIT }, async () => {
  const { tools } = await repo()
  const log = (await tools.git_log!.execute!({}, opts)) as {
    commits: { message: string; author: string }[]
  }
  assert.deepEqual(
    log.commits.map((c) => c.message),
    ['first'],
  )
  assert.equal(JSON.stringify(log).includes('example.invalid'), false, 'no e-mail')
  const blame = (await tools.git_blame!.execute!(
    { path: 'src/a.ts', startLine: 1, endLine: 1 },
    opts,
  )) as {
    blame: string
  }
  assert.match(blame.blame, /one/)
})

test('stage, commit, branch, stash', { skip: NO_GIT }, async () => {
  const { tools, root } = await repo()
  assert.deepEqual(await tools.git_stage!.execute!({ paths: ['src/a.ts'] }, opts), {
    staged: ['src/a.ts'],
  })
  // guard: a denied file is never staged.
  assert.match(
    JSON.stringify(await tools.git_stage!.execute!({ paths: ['.env'] }, opts)),
    /deny list/,
  )
  assert.deepEqual(await tools.git_commit!.execute!({ message: 'two' }, opts), {
    committed: true,
    message: 'two',
  })
  assert.match(git(root, 'log', '--format=%s', '-n1'), /two/)
  assert.match(git(root, 'show', '--stat', 'HEAD'), /src\/a\.ts/)
  assert.doesNotMatch(git(root, 'show', '--stat', 'HEAD'), /\.env/)
  assert.deepEqual(await tools.git_branch!.execute!({ name: 'feature/x' }, opts), {
    branch: 'feature/x',
    checkedOut: true,
  })
  assert.match(
    JSON.stringify(await tools.git_branch!.execute!({ name: '--force' }, opts)),
    /not a branch name/,
  )
  assert.deepEqual(
    await tools.git_stash!.execute!({ message: 'wip', includeUntracked: true }, opts),
    {
      stashed: true,
    },
  )
  assert.match(git(root, 'stash', 'list'), /wip/)
  assert.match(
    JSON.stringify(await tools.git_stash!.execute!({ message: 'a\nb' }, opts)),
    /one short line/,
  )
})

test('guard: push only after the person confirms, once per call', { skip: NO_GIT }, async () => {
  const { tools, log, setConfirm } = await repo()
  setConfirm(false)
  assert.match(JSON.stringify(await tools.git_push!.execute!({}, opts)), /did not confirm/)
  assert.deepEqual(log, ['confirm'])
  setConfirm(true)
  assert.deepEqual(await tools.git_push!.execute!({}, opts), { pushed: true, branch: 'main' })
  assert.deepEqual(log, ['confirm', 'confirm', 'push'])
})

test('guard: filterPatch drops a section if ANY of its paths may not be shown', () => {
  const patch = [
    'diff --git a/src/a.ts b/src/a.ts',
    '--- a/src/a.ts',
    '+++ b/src/a.ts',
    '+x',
    'diff --git a/notes.txt b/.env',
    'rename from notes.txt',
    'rename to .env',
    'diff --git a/.env b/.env',
    '+TOKEN=1',
  ].join('\n')
  const accept = gitPathFilter({ name: 'r', path: '/r' }, '/r', DEFAULT_DENY)
  const out = filterPatch(patch, accept)
  assert.equal(out.hidden, 2)
  assert.match(out.text, /src\/a\.ts/)
  assert.doesNotMatch(out.text, /TOKEN|\.env/)
  // Text before the first section is never passed through.
  assert.equal(
    filterPatch('junk\ndiff --git a/x b/x\n+1', () => true).text,
    'diff --git a/x b/x\n+1',
  )
})

test('guard: a repository above the folder - files outside the folder are not shown', () => {
  const accept = gitPathFilter({ name: 'pkg', path: '/r/packages/pkg' }, '/r', [])
  assert.equal(accept('packages/pkg/src/a.ts'), true)
  assert.equal(accept('packages/other/a.ts'), false)
  assert.equal(accept('README.md'), false)
  assert.equal(accept('packages/pkg/../other/a.ts'), false)
})

test('guard: branch names', () => {
  for (const ok of ['main', 'feature/x', 'fix-1.2']) assert.equal(checkBranchName(ok), ok)
  for (const bad of ['-x', 'a..b', 'a//b', 'a@{1}', 'x.lock', 'a b', 'x/', '', 'a~1', 'a:b']) {
    assert.throws(() => checkBranchName(bad), /not a branch name/, bad)
  }
})
