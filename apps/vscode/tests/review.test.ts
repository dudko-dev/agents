// The chat's prompt and `/review` (`src/review.ts`) - a SECURITY BOUNDARY, each guard with a
// mutation check: a `/review` turn runs on an agent of its own with only the review's tools (a
// subset of what the trust and the approval mode mounted - nothing that writes or runs), the core
// in 'read-only' whatever the approval mode, the same rules and no MCP server; it lasts one turn.
// Every other turn has everything mounted but the review comments, under the general preamble.
import assert from 'node:assert/strict'
import { mkdir, readFile, readdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { agentConfig, type ProjectConventions } from '../src/agent-runner.ts'
import {
  GENERAL_PREAMBLE,
  REVIEW_PREAMBLE,
  REVIEW_TOOLS,
  reviewGoal,
  reviewRequestOf,
} from '../src/review.ts'
import { CODE_LIMITS, type CodeHost } from '../src/tools/code-tools.ts'
import type { CommandHost } from '../src/tools/command-tools.ts'
import type { GitHost } from '../src/tools/git-tools.ts'
import { shellOf } from '../src/tools/process.ts'
import {
  WRITE_TOOL_NAMES,
  type FileChange,
  type Review,
  type WriteHost,
} from '../src/tools/write-tools.ts'
import { chain, pending, settings, until } from './helpers/chain.ts'
import { fsHost, tempDir } from './helpers/fs-host.ts'
import { planJson, scriptedModel, type ScriptedCall } from './helpers/scripted-model.ts'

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
  reviewTurn: boolean,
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
      ...(reviewTurn ? { reviewTurn: true } : {}),
      write,
      review,
      git,
      commands,
      commandSettings: () => ({ shell: shellOf(''), timeoutSeconds: 30, allowed: [] }),
      code,
      semantic,
      reviewComments: { add: async () => {} },
      conventions,
      mcpServers: { files: { command: 'npx', args: ['server'] } },
    },
  )
}
const toolsOf = async (...a: Parameters<typeof configFor>) =>
  Object.keys((await configFor(...a)).tools!).sort()

const REVIEW_SET = [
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
]

test('`/review` is read off the start of the message; anything else is the normal chat', () => {
  assert.deepEqual(reviewRequestOf('/review'), { args: '' })
  assert.deepEqual(reviewRequestOf('  /Review  the staged changes \n'), {
    args: 'the staged changes',
  })
  assert.deepEqual(reviewRequestOf('/review src/a.ts\nand src/b.ts'), {
    args: 'src/a.ts\nand src/b.ts',
  })
  for (const other of ['review', 'please /review', '/reviewer', '/review-it', '', '/mode review'])
    assert.equal(reviewRequestOf(other), undefined, other)
  assert.match(reviewGoal(''), /current branch's changes against its base/)
  assert.equal(reviewGoal('the staged changes'), 'Review: the staged changes')
})

test('guard: a `/review` turn - only its tools, the core read-only whatever the approval mode', async () => {
  for (const o of [
    { trusted: true, mode: 'ask-writes' as const },
    { trusted: true, mode: 'read-only' as const },
  ]) {
    const c = await configFor(true, o)
    assert.equal(c.toolApproval?.mode, 'read-only', JSON.stringify(o))
    assert.equal(c.toolApproval?.onRequest, undefined)
    assert.deepEqual(Object.keys(c.tools!).sort(), REVIEW_SET, JSON.stringify(o))
    // No MCP server in a review.
    assert.deepEqual(c.mcpServers, {})
    assert.match(c.systemPrompt!, /^Review: you review changes/m)
    assert.ok(c.systemPrompt!.includes(REVIEW_PREAMBLE))
    assert.ok(!c.systemPrompt!.includes(GENERAL_PREAMBLE))
  }
  // Untrusted: what a review keeps of the read-only set (no git at all).
  const untrusted = await toolsOf(true, { trusted: false })
  for (const t of untrusted) assert.ok(REVIEW_TOOLS.has(t), t)
  assert.ok(!untrusted.includes('git_diff'))
})

test('guard: a review only takes tools away and keeps the same rules', async () => {
  for (const o of [
    { trusted: true, mode: 'ask-writes' as const },
    { trusted: true, mode: 'read-only' as const },
    { trusted: false, mode: 'ask-writes' as const },
  ]) {
    const chat = new Set(await toolsOf(false, o))
    for (const t of await toolsOf(true, o))
      assert.ok(chat.has(t) || t === 'add_review_comment', `${JSON.stringify(o)}: ${t}`)
  }
  const rulesOf = async (r: boolean) => (await configFor(r)).toolApproval?.rules
  const { files__: _, ...chatRules } = Object.fromEntries(
    Object.entries((await rulesOf(false)) ?? {}).map(([k, v]) => [k.replace('*', ''), v]),
  )
  const reviewRules = Object.fromEntries(
    Object.entries((await rulesOf(true)) ?? {}).map(([k, v]) => [k.replace('*', ''), v]),
  )
  // The same rules (but the MCP server's, which a review does not mount).
  assert.deepEqual(reviewRules, chatRules)
})

test('the chat: everything the trust and the approval mode mount but the review comments; the general prompt', async () => {
  const names = await toolsOf(false)
  for (const t of [
    'run_command',
    'run_tests',
    'get_problems',
    'find_symbol',
    'git_push',
    ...WRITE_TOOL_NAMES,
  ])
    assert.ok(names.includes(t), t)
  assert.ok(!names.includes('add_review_comment'))
  const c = await configFor(false)
  assert.equal(c.toolApproval?.mode, 'ask-writes')
  assert.deepEqual(Object.keys(c.mcpServers), ['files'])
  // Untrusted, or the person's read-only: read-only.
  assert.equal((await configFor(false, { trusted: false })).toolApproval?.mode, 'read-only')
  assert.equal((await configFor(false, { mode: 'read-only' })).toolApproval?.mode, 'read-only')
  // How to fix a failing test and how to study the project are in the general prompt.
  const prompt = c.systemPrompt!
  assert.ok(prompt.includes(GENERAL_PREAMBLE))
  assert.match(prompt, /run_tests/)
  assert.match(prompt, /Never weaken, skip or delete a test/)
  assert.match(prompt, /Write a \.md file only when the person asks/)
  assert.ok(!prompt.includes(REVIEW_PREAMBLE))
  // Finding code: the symbols, then the code index, then ripgrep.
  const at = (name: string) => prompt.indexOf(name, prompt.indexOf('To find code'))
  assert.ok(prompt.includes('To find code'))
  assert.ok(at('find_symbol') < at('search_code_semantic'))
  assert.ok(at('search_code_semantic') < at('search_text'))
  // Without the index (the setting off), no semantic tool at all.
  const { host } = await project()
  const off = agentConfig(
    { executor: 'm' as never, planner: 'm' as never, synthesizer: 'm' as never },
    2,
    { host, trusted: true, mode: 'ask-writes', code },
  )
  assert.ok(!Object.keys(off.tools!).includes('search_code_semantic'))
})

test('guard: `/review` through the whole chat - read-only, only its tools, nothing written; one turn only', async () => {
  const { root, host } = await project()
  reviewed.length = 0
  const executor: ScriptedCall[] = []
  const { model } = scriptedModel((call) => {
    if (call.stage === 'planner')
      return { text: planJson([{ id: 's1', description: 'Do it', tools: ['edit_file'] }]) }
    if (call.stage === 'replanner') return { text: JSON.stringify({ mode: 'finish', reason: '.' }) }
    if (call.stage === 'synthesizer') return { text: 'done' }
    executor.push(call)
    // The model tries to write, whatever it was offered.
    return call.toolResults.length === 0
      ? {
          toolCalls: [
            { name: 'edit_file', input: { path: 'src/main.ts', content: 'export const a = 2\n' } },
          ],
        }
      : { text: 'finished' }
  })
  const { chat, close } = chain({
    settings,
    key: async () => undefined,
    host,
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    write,
    review,
    code,
    git,
    reviewComments: { add: async () => {} },
  })
  try {
    await chat.run('/review the staged changes')
    const inReview = executor.splice(0)
    assert.ok(inReview.length > 0)
    for (const call of inReview) {
      for (const t of call.tools) assert.ok(REVIEW_TOOLS.has(t), `offered in a review: ${t}`)
      assert.ok(call.tools.includes('add_review_comment'))
      assert.ok(!call.tools.includes('edit_file'))
      assert.match(call.system, /Review: you review changes/)
    }
    assert.match(inReview[0]!.user, /Review: the staged changes/)
    // Nothing shown, asked or written.
    assert.equal(reviewed.length, 0)
    assert.equal(pending(chat).length, 0)
    assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 1\n')

    // The next message is the normal chat again: the write is offered, shown and asked.
    const run = chat.run('Set a to 2')
    await until(() => pending(chat).length === 1 && reviewed.length === 1, 'the card and its diff')
    const next = executor.splice(0)
    assert.ok(next[0]!.tools.includes('edit_file'))
    assert.ok(!next[0]!.tools.includes('add_review_comment'))
    assert.ok(!/Review: you review changes/.test(next[0]!.system))
    chat.approve(pending(chat)[0]!.id)
    await run
    assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 2\n')
  } finally {
    await close()
  }
})

test('the cap on review comments is per review: a second `/review` has its own', async () => {
  const { host } = await project()
  let shown = 0
  let wanted = CODE_LIMITS.comments + 1
  const results: unknown[] = []
  const { model } = scriptedModel((call) => {
    if (call.stage === 'planner') {
      return {
        text: planJson([{ id: 's1', description: 'Review', tools: ['add_review_comment'] }]),
      }
    }
    if (call.stage === 'replanner') return { text: '{"mode":"finish","reason":"done"}' }
    if (call.stage === 'synthesizer') return { text: 'Reviewed.' }
    if (call.toolResults.length) {
      results.push(...call.toolResults.map((r) => r.output))
      return { text: 'done' }
    }
    const comment = {
      name: 'add_review_comment',
      input: { path: 'src/main.ts', line: 1, severity: 'nit', message: 'n' },
    }
    return { toolCalls: Array.from({ length: wanted }, () => comment) }
  })
  const { chat, close } = chain({
    settings,
    key: async () => undefined,
    host,
    code,
    reviewComments: { add: async () => void (shown += 1) },
    modelOverride: () => model,
  })
  await chat.run('/review')
  // All side by side in one step, and still no more than the cap.
  assert.equal(shown, CODE_LIMITS.comments)
  assert.match(JSON.stringify(results), /at most/)
  wanted = 1
  await chat.run('/review')
  assert.equal(shown, CODE_LIMITS.comments + 1)
  await close()
})

test('the old modes are gone: nothing reads a stored mode, no picker, no `/mode`, no command', async () => {
  const here = path.dirname(fileURLToPath(import.meta.url))
  const src = path.join(here, '..', 'src')
  const files = (await readdir(src, { recursive: true })).filter((f) => f.endsWith('.ts'))
  for (const f of files) {
    const text = await readFile(path.join(src, f), 'utf8')
    for (const gone of ["'dudkoAgent.mode'", 'chooseMode', "name: 'mode'", 'WorkMode'])
      assert.ok(!text.includes(gone), `${f}: ${gone}`)
  }
  const pkg = await readFile(path.join(here, '..', 'package.json'), 'utf8')
  assert.ok(!pkg.includes('chooseMode'))
  assert.ok(!/"dudkoAgent\.mode"/.test(pkg))
  assert.match(pkg, /"command": "dudkoAgent\.reviewChanges",\s*"title": "Review Changes"/)
})
