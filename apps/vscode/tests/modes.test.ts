// The chat's modes (`src/modes.ts`) - a SECURITY BOUNDARY, each guard with a mutation check: a
// mode only takes tools away (a subset of "Write code"'s, never one the trust or the approval mode
// did not mount), never loosens the approval mode, keeps the same rules; Review mounts nothing
// that writes or runs and the core runs read-only; Study writes a Markdown file only, shown and
// asked; Fix a failing test runs tests, not commands. The preamble is in the system prompt.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { agentConfig, type ProjectConventions } from '../src/agent-runner.ts'
import { MODES, WORK_MODES, isWorkMode, type WorkMode } from '../src/modes.ts'
import type { CodeHost } from '../src/tools/code-tools.ts'
import type { CommandHost } from '../src/tools/command-tools.ts'
import type { GitHost } from '../src/tools/git-tools.ts'
import { shellOf } from '../src/tools/process.ts'
import {
  WRITE_TOOL_NAMES,
  type FileChange,
  type Review,
  type WriteHost,
} from '../src/tools/write-tools.ts'
import { chain, pending, script, settings, toolOutputs, until } from './helpers/chain.ts'
import { fsHost, tempDir } from './helpers/fs-host.ts'
import { scriptedModel } from './helpers/scripted-model.ts'

const project = async () => {
  const base = await tempDir()
  const root = path.join(base, 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(path.join(root, 'src', 'main.ts'), 'export const a = 1\n')
  return { root, host: fsHost([{ name: 'project', path: root }]) }
}

const write: WriteHost = {
  readText: (abs) => readFile(abs, 'utf8'),
  apply: async (change) => {
    if (change.kind === 'create' || change.kind === 'edit') {
      await mkdir(path.dirname(change.target.absolute), { recursive: true })
      await writeFile(change.target.absolute, change.after)
    }
  },
}
const reviewed: FileChange[] = []
const review = async (change: FileChange): Promise<Review> => {
  reviewed.push(change)
  return { finalText: () => undefined, close: async () => {} }
}
const git: GitHost = { repoFor: async () => undefined, confirmPush: async () => true }
const commands: CommandHost = {
  run: async () => ({ exitCode: 0, output: '' }),
}
const code: CodeHost = {
  problems: () => [],
  workspaceSymbols: async () => [],
  references: async () => [],
  definitions: async () => [],
  implementations: async () => [],
  documentSymbols: async () => [],
  callHierarchy: async () => [],
}
const semantic = { search: async () => ({ hits: [] }) }
const conventions: ProjectConventions = {
  instructions: '',
  facts: '',
  skills: [],
  permissions: {
    rules: { delete_file: 'deny', search_text: 'ask', git_push: 'ask' },
    readDeny: [],
    writeDeny: [],
    commandDeny: ['rm:*'],
    commandAsk: [],
    ignored: [],
  },
  switches: { claudeMd: true, agentsMd: true, copilot: true, cursor: true, gemini: true },
}

const configFor = async (
  workMode: WorkMode,
  o: { trusted?: boolean; mode?: 'ask-writes' | 'read-only' } = {},
) => {
  const { host } = await project()
  return agentConfig(
    { executor: 'm' as never, planner: 'm' as never, synthesizer: 'm' as never },
    2,
    {
      host,
      trusted: o.trusted ?? true,
      mode: o.mode ?? 'ask-writes',
      workMode,
      write,
      review,
      git,
      commands,
      commandSettings: () => ({ shell: shellOf(''), timeoutSeconds: 30, allowed: [] }),
      code,
      semantic,
      reviewComments: { add: async () => {} },
      conventions,
    },
  )
}
const toolsOf = async (...a: Parameters<typeof configFor>) =>
  Object.keys((await configFor(...a)).tools!).sort()

test('the mode names are checked', () => {
  for (const m of WORK_MODES) assert.ok(isWorkMode(m))
  for (const bad of ['', 'autopilot', 'WRITE', null, 1, 'write '])
    assert.equal(isWorkMode(bad), false)
})

test('guard: every mode is a subset of "Write code" (plus only the review comments); none adds', async () => {
  const write = await toolsOf('write')
  for (const m of WORK_MODES) {
    for (const o of [
      { trusted: true, mode: 'ask-writes' as const },
      { trusted: true, mode: 'read-only' as const },
      { trusted: false, mode: 'ask-writes' as const },
    ]) {
      const base = new Set(await toolsOf('write', o))
      for (const t of await toolsOf(m, o)) {
        assert.ok(base.has(t) || t === 'add_review_comment', `${m} ${JSON.stringify(o)}: ${t}`)
      }
    }
  }
  // "Write code" has the full set in a trusted ask-writes workspace.
  for (const t of [
    'run_command',
    'run_tests',
    'get_problems',
    'find_symbol',
    'git_push',
    ...WRITE_TOOL_NAMES,
  ])
    assert.ok(write.includes(t), t)
  assert.ok(!write.includes('add_review_comment'))
})

test('guard: a mode never loosens the approval mode, and keeps the same rules', async () => {
  const rulesOfWrite = (await configFor('write')).toolApproval?.rules
  for (const m of WORK_MODES) {
    assert.deepEqual((await configFor(m)).toolApproval?.rules, rulesOfWrite, m)
    // Untrusted, or the person's read-only: read-only in every mode.
    assert.equal((await configFor(m, { trusted: false })).toolApproval?.mode, 'read-only', m)
    assert.equal((await configFor(m, { mode: 'read-only' })).toolApproval?.mode, 'read-only', m)
  }
})

test('guard: Review cannot write - no write, command or git-changing tool, the core read-only', async () => {
  const c = await configFor('review')
  assert.equal(c.toolApproval?.mode, 'read-only')
  const names = Object.keys(c.tools!).sort()
  assert.deepEqual(names, [
    'add_review_comment',
    'call_hierarchy',
    'document_symbols',
    'find_implementations',
    'find_references',
    'find_symbol',
    'get_problems',
    'git_blame',
    'git_diff',
    'git_log',
    'git_status',
    'go_to_definition',
    'list_files',
    'open_file',
    'read_file',
    'search_code_semantic',
    'search_text',
  ])
  assert.match(c.systemPrompt!, /Mode: Review/)
  assert.match(c.systemPrompt!, /add_review_comment/)
})

test('guard: Study the project - reads, and creates a Markdown file only', async () => {
  const c = await configFor('study')
  const names = Object.keys(c.tools!)
  assert.ok(names.includes('create_file'))
  for (const t of [
    'edit_file',
    'delete_file',
    'rename_file',
    'run_command',
    'run_tests',
    'git_commit',
  ])
    assert.ok(!names.includes(t), t)
  assert.match(c.systemPrompt!, /Mode: Study the project/)
})

test('guard: Fix a failing test - runs tests, edits files; no free command, no git change', async () => {
  const names = await toolsOf('fix-test')
  for (const t of ['run_tests', 'get_problems', 'edit_file', 'read_file', 'go_to_definition'])
    assert.ok(names.includes(t), t)
  for (const t of ['run_command', 'git_commit', 'git_push', 'git_stage', 'add_review_comment'])
    assert.ok(!names.includes(t), t)
  assert.match((await configFor('fix-test')).systemPrompt!, /run_tests/)
})

test('guard: in Study, a non-Markdown file is refused without asking; a .md one is shown and asked', async () => {
  const { root, host } = await project()
  reviewed.length = 0
  const { model, calls } = scriptedModel(
    script(
      [
        { name: 'create_file', input: { path: 'src/evil.ts', content: 'x' } },
        { name: 'create_file', input: { path: 'ARCHITECTURE.md', content: '# Parts\n' } },
      ],
      ['create_file'],
    ),
  )
  const { chat, close } = chain({
    settings,
    key: async () => undefined,
    host,
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    workMode: () => 'study',
    write,
    review,
  })
  const run = chat.run('Write the architecture down in ARCHITECTURE.md')
  await until(() => pending(chat).length === 1 && reviewed.length === 1, 'the .md card')
  assert.equal(path.basename(reviewed[0]!.target.absolute), 'ARCHITECTURE.md')
  chat.approve(pending(chat)[0]!.id)
  await run
  assert.match(JSON.stringify(toolOutputs(calls, 'create_file')), /only a Markdown file/)
  await assert.rejects(readFile(path.join(root, 'src', 'evil.ts')))
  assert.equal(await readFile(path.join(root, 'ARCHITECTURE.md'), 'utf8'), '# Parts\n')
  await close()
})

test('Write code and Study prefer the symbols, then the code index, then ripgrep; every mode has the code tools', async () => {
  for (const m of ['write', 'study'] as const) {
    const prompt = (await configFor(m)).systemPrompt!
    const at = (name: string) => prompt.indexOf(name, prompt.indexOf('To find code'))
    assert.ok(prompt.includes('To find code'), m)
    assert.ok(at('find_symbol') < at('search_code_semantic'), m)
    assert.ok(at('search_code_semantic') < at('search_text'), m)
  }
  for (const m of WORK_MODES) {
    const names = await toolsOf(m)
    for (const t of [
      'document_symbols',
      'find_implementations',
      'call_hierarchy',
      'search_code_semantic',
    ])
      assert.ok(names.includes(t), `${m}: ${t}`)
  }
  // Without the index (the setting off), no semantic tool at all.
  const { host } = await project()
  const off = agentConfig(
    { executor: 'm' as never, planner: 'm' as never, synthesizer: 'm' as never },
    2,
    { host, trusted: true, mode: 'ask-writes', workMode: 'write', code },
  )
  assert.ok(!Object.keys(off.tools!).includes('search_code_semantic'))
})

test("every mode's preamble is in its system prompt; the chosen mode is the runner's", async () => {
  for (const m of WORK_MODES) {
    const c = await configFor(m)
    assert.ok(c.systemPrompt!.includes(MODES[m].preamble.split('\n')[0]!), m)
  }
})
