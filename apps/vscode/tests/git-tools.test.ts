// The git tools (`src/tools/git-tools.ts`) on a real repository (the git CLI stands in for VS
// Code's git extension: `helpers/git-cli.ts`). Each guard here has a mutation check.
import assert from 'node:assert/strict'
import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { isReadOnlyTool } from '@dudko.dev/agent'
import {
  checkBranchName,
  checkRef,
  createGitTools,
  filterPatch,
  gitPathFilter,
  pickRepository,
} from '../src/tools/git-tools.ts'
import { approvalSummaryOf } from '@dudko.dev/agent'
import { DEFAULT_DENY } from '../src/tools/paths.ts'
import { DATA_NOTE } from '../src/tools/workspace-tools.ts'
import { fsHost, tempDir } from './helpers/fs-host.ts'
import { NO_GIT, cliGitHost, git } from './helpers/git-cli.ts'
import { stubVscode } from './helpers/vscode-stub.ts'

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

/** The consent card's words for a call (what the person reads before the call runs). */
const card = (tools: Record<string, unknown>, name: string, input: unknown) =>
  approvalSummaryOf(tools[name])!(input) as Promise<string>

test('stage, commit, branch, stash', { skip: NO_GIT }, async () => {
  const { tools, root } = await repo()
  assert.equal(await card(tools, 'git_stage', { paths: ['src/a.ts'] }), 'Stage 1 file:\n- src/a.ts')
  assert.deepEqual(await tools.git_stage!.execute!({ paths: ['src/a.ts'] }, opts), {
    staged: ['src/a.ts'],
  })
  // guard: a denied file is never staged.
  assert.match(
    JSON.stringify(await tools.git_stage!.execute!({ paths: ['.env'] }, opts)),
    /deny list/,
  )
  assert.equal(
    await card(tools, 'git_commit', { message: 'two\n\nthe body' }),
    'Commit to main (repo) with this message:\n\ntwo\n\nthe body\n\nStaged (1):\n- src/a.ts',
  )
  assert.deepEqual(await tools.git_commit!.execute!({ message: 'two' }, opts), {
    committed: true,
    message: 'two',
  })
  assert.match(git(root, 'log', '--format=%s', '-n1'), /two/)
  assert.match(git(root, 'show', '--stat', 'HEAD'), /src\/a\.ts/)
  assert.doesNotMatch(git(root, 'show', '--stat', 'HEAD'), /\.env/)
  assert.match(
    await card(tools, 'git_branch', { name: 'feature/x' }),
    /^Create the branch "feature\/x" from main \(repo\) and switch to it$/,
  )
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

test(
  'guard: git_stage of a folder - its changed files, listed; refused whole if one is on the deny list',
  { skip: NO_GIT },
  async () => {
    const { tools, root } = await repo()
    await mkdir(path.join(root, 'src', 'deep'), { recursive: true })
    await writeFile(path.join(root, 'src', 'deep', 'b.ts'), 'b\n')
    await writeFile(path.join(root, 'src', 'ignored.log'), 'x\n')
    await writeFile(path.join(root, '.gitignore'), '*.log\n')
    // The folder's changed files: listed on the card, staged exactly; the ignored one is not.
    assert.equal(
      await card(tools, 'git_stage', { paths: ['src'] }),
      'Stage 3 files:\n- src/a.ts\n- src/deep/b.ts\n- src/new.ts',
    )
    assert.deepEqual(await tools.git_stage!.execute!({ paths: ['src'] }, opts), {
      staged: ['src/a.ts', 'src/deep/b.ts', 'src/new.ts'],
    })
    assert.doesNotMatch(git(root, 'diff', '--cached', '--name-only'), /ignored\.log/)
    // An untracked .env in the folder: the whole call is refused, nothing staged.
    git(root, 'reset', '-q')
    await writeFile(path.join(root, 'src', '.env'), 'TOKEN=untracked-secret\n')
    assert.match(
      await card(tools, 'git_stage', { paths: ['src'] }),
      /^Cannot be staged: "src" holds a file the agent never touches/,
    )
    assert.match(
      JSON.stringify(await tools.git_stage!.execute!({ paths: ['src'] }, opts)),
      /never touches.*nothing was staged/,
    )
    assert.equal(git(root, 'diff', '--cached', '--name-only'), '')
    // An unchanged or ignored file: nothing to stage.
    assert.match(
      JSON.stringify(await tools.git_stage!.execute!({ paths: ['src/ignored.log'] }, opts)),
      /no change to stage/,
    )
  },
)

test(
  'guard: git_stage stages exactly what its card listed - nothing that appeared since',
  { skip: NO_GIT },
  async () => {
    const { tools, root } = await repo()
    // Never shown: not staged.
    assert.match(
      JSON.stringify(await tools.git_stage!.execute!({ paths: ['src'] }, opts)),
      /not the ones the person was shown/,
    )
    assert.equal(
      await card(tools, 'git_stage', { paths: ['src'] }),
      'Stage 2 files:\n- src/a.ts\n- src/new.ts',
    )
    await writeFile(path.join(root, 'src', 'late.ts'), 'late\n')
    assert.match(
      JSON.stringify(await tools.git_stage!.execute!({ paths: ['src'] }, opts)),
      /not the ones the person was shown/,
    )
    assert.equal(git(root, 'diff', '--cached', '--name-only'), '')
  },
)

test(
  'a workspace folder inside a repository: the repository above it is found, paths filtered to the folder',
  { skip: NO_GIT },
  async () => {
    assert.equal(pickRepository(['/r'], '/r/packages/pkg'), '/r')
    assert.equal(pickRepository(['/r', '/r/packages/pkg/sub'], '/r/packages/pkg'), '/r')
    assert.equal(
      pickRepository(['/r', '/r/packages/pkg/sub'], '/r/packages/pkg', '/r/packages/pkg/sub/x.ts'),
      '/r/packages/pkg/sub',
    )
    assert.equal(pickRepository(['/a/x', '/a/y'], '/a'), '/a/x')
    assert.equal(pickRepository(['/other'], '/r/pkg'), undefined)
    const base = await tempDir()
    const root = path.join(base, 'mono')
    const pkg = path.join(root, 'packages', 'pkg')
    await mkdir(path.join(pkg, 'src'), { recursive: true })
    await mkdir(path.join(root, 'packages', 'other'), { recursive: true })
    git(base, 'init', '-q', '-b', 'main', root)
    await writeFile(path.join(pkg, 'src', 'a.ts'), 'a\n')
    await writeFile(path.join(root, 'packages', 'other', 'b.ts'), 'b\n')
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'first')
    await writeFile(path.join(pkg, 'src', 'a.ts'), 'a2\n')
    await writeFile(path.join(root, 'packages', 'other', 'b.ts'), 'b2\n')
    const tools = createGitTools({
      host: fsHost([{ name: 'pkg', path: pkg }]),
      git: cliGitHost([root]),
    })
    const status = (await tools.git_status!.execute!({}, opts)) as {
      branch: string
      changes: { path: string }[]
      hidden?: number
    }
    assert.equal(status.branch, 'main')
    assert.deepEqual(
      status.changes.map((c) => c.path),
      ['src/a.ts'],
    )
    assert.equal(status.hidden, 1)
    const diff = (await tools.git_diff!.execute!({}, opts)) as { diff: string }
    assert.match(diff.diff, /packages\/pkg\/src\/a\.ts/)
    assert.doesNotMatch(diff.diff, /other/)
    assert.equal(await card(tools, 'git_stage', { paths: ['src'] }), 'Stage 1 file:\n- src/a.ts')
    assert.deepEqual(await tools.git_stage!.execute!({ paths: ['src'] }, opts), {
      staged: ['src/a.ts'],
    })
  },
)

test('guard: a diff base is a plain ref - no option, no range, no reflog', () => {
  for (const ok of ['main', 'origin/main', 'HEAD~3', 'v1.2.0', 'feature/x-y', 'abc123^'])
    assert.equal(checkRef(ok), ok)
  for (const bad of [
    '--output=/tmp/x',
    '-p',
    'a..b',
    'main...HEAD',
    'x@{1}',
    'a b',
    'a;rm',
    '.hidden',
    'x.lock',
    '',
    'a//b',
  ]) {
    assert.throws(() => checkRef(bad), /not a branch or commit/, bad)
  }
})

test(
  'git_diff of the branch: its changes since it left the base, the deny list left out',
  { skip: NO_GIT },
  async () => {
    const { root, tools } = await repo()
    git(root, 'checkout', '-q', '-b', 'feature')
    git(root, 'add', '-A')
    git(root, 'commit', '-q', '-m', 'feature work')
    const out = (await tools.git_diff!.execute!({ branch: true }, opts)) as {
      base: string
      diff: string
      hidden?: number
    }
    assert.equal(out.base, 'main')
    assert.match(out.diff, /\+two/)
    assert.match(out.diff, /src\/new\.ts/)
    assert.doesNotMatch(out.diff, /secret/)
    assert.equal(out.hidden, 1)
    const named = (await tools.git_diff!.execute!({ base: 'main' }, opts)) as { diff: string }
    assert.match(named.diff, /\+two/)
    assert.match(
      JSON.stringify(await tools.git_diff!.execute!({ base: '--output=/tmp/x' }, opts)),
      /not a branch or commit/,
    )
  },
)

test('guard: filterPatch reads names as git writes them; what cannot be read stays hidden', () => {
  const section = (head: string, ...rest: string[]) =>
    [`diff --git ${head}`, ...rest, '@@ -1 +1 @@', '-old', '+new'].join('\n')
  const seen: string[] = []
  const all = (p: string) => (seen.push(p), true)
  const readable = [
    // C-quoted: octal bytes (UTF-8) and escapes.
    section(
      '"a/\\321\\204 \\"x\\"\\t.ts" "b/\\321\\204 \\"x\\"\\t.ts"',
      '--- "a/\\321\\204 \\"x\\"\\t.ts"\t',
      '+++ "b/\\321\\204 \\"x\\"\\t.ts"\t',
    ),
    // Names with spaces and no `---` lines (a mode change).
    ['diff --git a/x b/y z b/x b/y z', 'old mode 100644', 'new mode 100755'].join('\n'),
    ['diff --git a/old n b/new n', 'rename from old n', 'rename to new n'].join('\n'),
  ]
  const kept = filterPatch(readable.join('\n'), all)
  assert.deepEqual(
    { hidden: kept.hidden, text: kept.text },
    { hidden: 0, text: readable.join('\n') },
  )
  assert.deepEqual([...new Set(seen)], ['ф "x"\t.ts', 'x b/y z', 'old n', 'new n'])
  for (const head of [
    '.env .env', // diff.noprefix
    'i/.env w/.env', // diff.mnemonicPrefix
    '"a/\\z" "b/\\z"', // no such escape
    '"a/\\377" "b/\\377"', // not UTF-8
    '"a/x b/x',
  ]) {
    const out = filterPatch(section(head), () => true)
    assert.deepEqual(
      { text: out.text, hidden: out.hidden, unreadable: out.unreadable },
      { text: '', hidden: 1, unreadable: 1 },
      head,
    )
  }
  // A file in conflict has a section of its own, judged by its own name.
  const conflict = [
    section('a/ok b/ok', '--- a/ok', '+++ b/ok'),
    '* Unmerged path .env',
    'diff --cc .env',
    'index 1,2..0',
    '--- a/.env',
    '+++ b/.env',
    '@@@ -1,1 -1,1 +1,3 @@@',
    '++TOKEN=in-conflict',
  ].join('\n')
  const out = filterPatch(conflict, (p) => p !== '.env')
  assert.equal(out.hidden, 2)
  assert.match(out.text, /^diff --git a\/ok/)
  assert.doesNotMatch(out.text, /env|in-conflict/)
})

// The extension's own `GitHost`, over a stand-in for VS Code's git extension.
let gitApi: unknown
stubVscode({
  extensions: {
    getExtension: () => ({ isActive: true, exports: { enabled: true, getAPI: () => gitApi } }),
  },
  Uri: { file: (fsPath: string) => ({ fsPath }) },
  window: {},
})

test(
  'guard: the diff does not follow the person\'s git config; hidden files are never "no changes"',
  { skip: NO_GIT },
  async () => {
    const { createVscodeGitHost } = await import('../src/vscode-git.ts')
    const { root } = await repo()
    for (const [name, value] of [
      ['diff.noprefix', 'true'],
      ['diff.mnemonicPrefix', 'true'],
      ['core.quotepath', 'true'],
      ['diff.external', 'false'],
      ['color.diff', 'always'],
    ] as const) {
      git(root, 'config', name, value)
    }
    gitApi = { git: { path: 'git' }, repositories: [{ rootUri: { fsPath: root } }] }
    const tools = createGitTools({
      host: fsHost([{ name: 'repo', path: root }]),
      git: createVscodeGitHost(),
    })
    const diff = async (input: Record<string, unknown> = {}) =>
      (await tools.git_diff!.execute!(input, opts)) as {
        diff: string
        hidden?: number
        hiddenBecause?: string
      }
    const names = ['src/наме файл.ts', 'src/q"uote.ts', 'ключ.pem']
    for (const n of names) await writeFile(path.join(root, n), `content of ${n}\n`)
    git(root, 'add', '--', ...names)
    const staged = await diff({ staged: true })
    assert.match(staged.diff, /content of src\/наме файл\.ts/)
    assert.match(staged.diff, /content of src\/q"uote\.ts/)
    assert.doesNotMatch(staged.diff, /ключ/)
    assert.equal(staged.hidden, 1)
    const tree = await diff()
    assert.match(tree.diff, /\+two/)
    assert.doesNotMatch(tree.diff, /secret/)
    git(root, 'checkout', '-q', '-b', 'topic')
    git(root, 'commit', '-q', '-m', 'second')
    const branch = await diff({ base: 'main' })
    assert.match(branch.diff, /content of src\/наме файл\.ts/)
    assert.doesNotMatch(branch.diff, /ключ/)
    // Only a hidden file changed: said, with how many and why.
    git(root, 'checkout', '-q', '--', 'src/a.ts')
    assert.deepEqual(await diff(), {
      diff: '(nothing to show: 1 changed file is hidden - 1 on the deny list)',
      hidden: 1,
      hiddenBecause: '1 on the deny list',
      note: DATA_NOTE,
    })
  },
)
