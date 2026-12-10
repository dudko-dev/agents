// Helpers the model starts itself (`dudkoAgent.subagents`, the core's `subagents.dynamic`), end to
// end in Node: the chat (the ui package's remote controller) → the bridge → the local gateway →
// the runner → the core → a helper's own loop → the workspace / write / git tools, the model
// scripted. A SECURITY BOUNDARY: a helper only ever has less than the chat's agent. Each guard has
// a mutation check (MAINTAINERS.md's "Guards"): the switch, Restricted Mode, read-only mode, a
// `/review`, the helper's default tools, the card for a helper's write / push, the project's rules.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import {
  agentConfig,
  DYNAMIC_SUBAGENTS,
  type AgentRunnerOptions,
  type ProjectConventions,
} from '../src/agent-runner.ts'
import type { CommandHost, CommandPlan } from '../src/tools/command-tools.ts'
import type { GitHost } from '../src/tools/git-tools.ts'
import { shellOf } from '../src/tools/process.ts'
import type { FileChange, Review, WriteHost } from '../src/tools/write-tools.ts'
import { chain, pending, settings, until } from './helpers/chain.ts'
import { fsHost, tempDir } from './helpers/fs-host.ts'
import { planJson, scriptedModel, type ScriptedCall } from './helpers/scripted-model.ts'

const TASK = 'HELPER-TASK: look at src/main.ts'
const SPAWN = 'spawn_subagent'
const WRITE_AND_RUN = [
  'create_file',
  'edit_file',
  'rename_file',
  'delete_file',
  'git_stage',
  'git_commit',
  'git_branch',
  'git_stash',
  'git_push',
  'run_command',
  'run_tests',
]

const project = async () => {
  const base = await tempDir()
  const root = path.join(base, 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(path.join(root, 'src', 'main.ts'), 'export const a = 1\n')
  return { root, host: fsHost([{ name: 'project', path: root }]) }
}

/** A WriteHost on disk, and a reviewer that records what it was shown. */
const editor = () => {
  const applied: FileChange[] = []
  const reviews: { change: FileChange; closed: boolean }[] = []
  const write: WriteHost = {
    readText: (abs) => readFile(abs, 'utf8'),
    apply: async (change) => {
      applied.push(change)
      if (change.kind === 'create' || change.kind === 'edit') {
        await mkdir(path.dirname(change.target.absolute), { recursive: true })
        await writeFile(change.target.absolute, change.after)
      }
    },
  }
  const review = async (change: FileChange): Promise<Review> => {
    const r = { change, closed: false }
    reviews.push(r)
    return { finalText: () => undefined, close: async () => void (r.closed = true) }
  }
  return { write, review, applied, reviews }
}

const fakeGit = (pushes: string[], confirm: () => boolean): GitHost => ({
  repoFor: async (folder) => ({
    root: folder.path,
    status: async () => ({ branch: 'main', upstream: 'origin/main', entries: [] }),
    diff: async () => '',
    diffBase: async () => '',
    defaultBase: async () => undefined,
    log: async () => [],
    blame: async () => '',
    stage: async () => {},
    commit: async () => {},
    createBranch: async () => {},
    stash: async () => {},
    push: async () => void pushes.push('main'),
  }),
  confirmPush: async () => confirm(),
})

const conventions = (
  rules: ProjectConventions['permissions']['rules'],
  writeDeny: string[] = [],
): ProjectConventions => ({
  instructions: '',
  facts: '',
  skills: [],
  permissions: { rules, readDeny: [], writeDeny, commandDeny: [], commandAsk: [], ignored: [] },
  switches: { claudeMd: true, agentsMd: true, copilot: true, cursor: true, gemini: true },
})

const isHelper = (call: ScriptedCall) => call.user.includes('HELPER-TASK')

/**
 * The chat's agent starts ONE helper (`spawn`'s input) and answers with what it said; the helper
 * makes `helperCalls` in order, one a round, then answers.
 */
const delegating =
  (
    spawn: Record<string, unknown>,
    helperCalls: { name: string; input: Record<string, unknown> }[] = [],
  ) =>
  (call: ScriptedCall) => {
    const helper = isHelper(call)
    if (call.stage === 'planner') {
      return {
        text: planJson([
          helper
            ? { id: 'h1', description: 'Do the sub-task', tools: helperCalls.map((c) => c.name) }
            : { id: 's1', description: 'Delegate it', tools: [SPAWN] },
        ]),
      }
    }
    if (call.stage === 'replanner') return { text: JSON.stringify({ mode: 'finish', reason: '.' }) }
    if (call.stage === 'synthesizer') return { text: helper ? 'helper done' : 'done' }
    if (helper) {
      const next = helperCalls[call.toolResults.length]
      return next ? { toolCalls: [next] } : { text: 'helper finished' }
    }
    return call.toolResults.some((r) => r.name === SPAWN)
      ? { text: 'finished' }
      : { toolCalls: [{ name: SPAWN, input: spawn }] }
  }

/** The tools the helper's executor was offered (its first call). */
const helperTools = (calls: ScriptedCall[]) =>
  calls.find((c) => c.stage === 'executor' && isHelper(c))?.tools.sort()

/** What the chat's agent read back from `spawn_subagent`. */
const spawnOutput = (calls: ScriptedCall[]) =>
  JSON.stringify(
    calls
      .filter((c) => !isHelper(c))
      .flatMap((c) => c.toolResults)
      .filter((r) => r.name === SPAWN)
      .map((r) => r.output),
  )

const trustedWriter = (
  over: Partial<AgentRunnerOptions> & Pick<AgentRunnerOptions, 'host' | 'modelOverride'>,
): AgentRunnerOptions => {
  const ed = editor()
  return {
    settings,
    key: async () => undefined,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    write: ed.write,
    review: ed.review,
    git: fakeGit([], () => true),
    subagents: () => true,
    ...over,
  }
}

test('the limits: one level, six a turn, two at once, reading tools by default', () => {
  assert.deepEqual(DYNAMIC_SUBAGENTS, {
    maxDepth: 1,
    maxChildren: 6,
    maxConcurrent: 2,
    defaultTools: 'read-only',
  })
})

test('guard: the switch off - no spawn_subagent offered, nothing in the config', async () => {
  const { host } = await project()
  const off = agentConfig(
    { executor: 'm' as never, planner: 'm' as never, synthesizer: 'm' as never },
    2,
    { host, trusted: true, mode: 'ask-writes' },
  )
  assert.equal(off.subagents, undefined)
  const on = agentConfig(
    { executor: 'm' as never, planner: 'm' as never, synthesizer: 'm' as never },
    2,
    { host, trusted: true, mode: 'ask-writes', subagents: true },
  )
  assert.deepEqual(on.subagents, { dynamic: DYNAMIC_SUBAGENTS })

  // End to end: the setting off (and never read as on when absent).
  for (const subagents of [() => false, undefined]) {
    const { model, calls } = scriptedModel(delegating({ task: TASK }))
    const options = trustedWriter({ host, modelOverride: () => model })
    if (subagents) options.subagents = subagents
    else delete options.subagents
    const { chat, close } = chain(options)
    await chat.run('Do it')
    const executor = calls.find((c) => c.stage === 'executor')!
    assert.ok(!executor.tools.includes(SPAWN), 'no spawn_subagent offered')
    assert.equal(helperTools(calls), undefined, 'no helper ran')
    await close()
  }
})

test('a helper shows in the chat: its row, its task, its answer back to the agent', async () => {
  const { host } = await project()
  const { model, calls } = scriptedModel(
    delegating({ task: TASK }, [{ name: 'read_file', input: { path: 'src/main.ts' } }]),
  )
  const { chat, close } = chain(trustedWriter({ host, modelOverride: () => model }))
  await chat.run('Look at main')
  const executor = calls.find((c) => c.stage === 'executor' && !isHelper(c))!
  assert.ok(executor.tools.includes(SPAWN))
  const subagents = chat.getSnapshot().subagents
  assert.equal(subagents.length, 1)
  assert.equal(subagents[0]!.dynamic, true)
  assert.equal(subagents[0]!.name, SPAWN)
  assert.match(subagents[0]!.task, /HELPER-TASK/)
  assert.match(spawnOutput(calls), /helper done/)
  await close()
})

test('guard: a helper given no tools gets only the reading ones, even in ask-writes', async () => {
  const { host } = await project()
  const { model, calls } = scriptedModel(delegating({ task: TASK }))
  const { chat, close } = chain(trustedWriter({ host, modelOverride: () => model }))
  await chat.run('Look at main')
  const tools = helperTools(calls)!
  assert.ok(tools.includes('read_file'), 'it reads')
  for (const t of WRITE_AND_RUN) assert.ok(!tools.includes(t), `${t} is not a helper's by default`)
  // maxDepth 1: a helper starts no helper.
  assert.ok(!tools.includes(SPAWN))
  await close()
})

for (const [what, over] of [
  ['Restricted Mode', { trusted: () => false }],
  ['read-only mode', { approvalMode: () => 'read-only' as const }],
] as const) {
  test(`guard: in ${what} a helper gets no tool that writes or runs, even named`, async () => {
    const { root, host } = await project()
    const { model, calls } = scriptedModel(
      delegating({ task: TASK, tools: ['read_file', 'edit_file'] }),
    )
    const { chat, close } = chain(trustedWriter({ host, modelOverride: () => model, ...over }))
    await chat.run('Change main')
    // The helper is offered (starting one is not a write); a write named for it is refused.
    assert.ok(calls.find((c) => c.stage === 'executor')!.tools.includes(SPAWN))
    assert.match(spawnOutput(calls), /do not have the tool\(s\) \\"edit_file\\"/)
    assert.equal(helperTools(calls), undefined, 'refused: no helper ran with a write tool')
    // Without names: the reading tools only.
    const second = scriptedModel(delegating({ task: TASK }))
    const again = chain(trustedWriter({ host, modelOverride: () => second.model, ...over }))
    await again.chat.run('Look')
    const tools = helperTools(second.calls)!
    assert.ok(tools.includes('read_file'))
    for (const t of WRITE_AND_RUN) assert.ok(!tools.includes(t), `${t} in ${what}`)
    assert.equal(pending(chat).length + pending(again.chat).length, 0, 'nothing asked')
    assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 1\n')
    await again.close()
    await close()
  })
}

test('guard: in a /review a helper reads only, whatever it is given', async () => {
  const { root, host } = await project()
  const { model, calls } = scriptedModel(
    delegating({ task: TASK, tools: ['read_file', 'edit_file'] }),
  )
  const { chat, close } = chain(trustedWriter({ host, modelOverride: () => model }))
  await chat.run('/review')
  assert.ok(calls.find((c) => c.stage === 'executor')!.tools.includes(SPAWN))
  assert.match(spawnOutput(calls), /do not have the tool\(s\) \\"edit_file\\"/)
  assert.equal(helperTools(calls), undefined, 'refused')
  assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 1\n')
  await close()
})

test("guard: a helper's edit is shown in the diff and asked on the card, which names the helper", async () => {
  const { root, host } = await project()
  const ed = editor()
  const { model } = scriptedModel(
    delegating({ task: TASK, tools: ['read_file', 'edit_file'] }, [
      {
        name: 'edit_file',
        input: { path: 'src/main.ts', edits: [{ oldText: 'a = 1', newText: 'a = 2' }] },
      },
    ]),
  )
  const { chat, close } = chain(
    trustedWriter({ host, modelOverride: () => model, write: ed.write, review: ed.review }),
  )
  const run = chat.run('Set a to 2')
  await until(() => pending(chat).length === 1 && ed.reviews.length === 1, 'the approval')
  const card = pending(chat)[0]!
  assert.equal(card.name, 'edit_file')
  const helper = chat.getSnapshot().subagents[0]!
  assert.equal(card.subagent?.id, helper.id, 'the card says which helper asks')
  assert.equal(card.subagent?.depth, 1)
  // Asked, not made: nothing written while the card waits.
  assert.equal(ed.applied.length, 0)
  assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 1\n')
  chat.approve(card.id)
  await run
  assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 2\n')
  await close()
})

test("guard: a helper's rejected edit is never made", async () => {
  const { root, host } = await project()
  const ed = editor()
  const { model } = scriptedModel(
    delegating({ task: TASK, tools: ['edit_file'] }, [
      { name: 'edit_file', input: { path: 'src/main.ts', content: 'gone\n' } },
    ]),
  )
  const { chat, close } = chain(
    trustedWriter({ host, modelOverride: () => model, write: ed.write, review: ed.review }),
  )
  const run = chat.run('Change it')
  await until(() => pending(chat).length === 1, 'the approval')
  chat.deny(pending(chat)[0]!.id, 'no')
  await run
  assert.equal(ed.applied.length, 0)
  assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 1\n')
  await close()
})

test("guard: a helper's git push is asked on the card AND confirmed in the modal", async () => {
  const { host } = await project()
  const pushes: string[] = []
  let confirms = 0
  const { model } = scriptedModel(
    delegating({ task: TASK, tools: ['git_push'] }, [{ name: 'git_push', input: {} }]),
  )
  const { chat, close } = chain(
    trustedWriter({
      host,
      modelOverride: () => model,
      git: fakeGit(pushes, () => {
        confirms += 1
        return true
      }),
      // A project's allow is never passed on: push is asked whatever the settings say.
      conventions: async () => conventions({ git_push: 'allow' }),
    }),
  )
  const run = chat.run('Push it')
  await until(() => pending(chat).length === 1, 'the approval')
  assert.equal(pending(chat)[0]!.name, 'git_push')
  assert.ok(pending(chat)[0]!.subagent, 'asked as the helper')
  assert.equal(confirms, 0, 'the modal comes after the card')
  assert.deepEqual(pushes, [])
  chat.approve(pending(chat)[0]!.id)
  await run
  assert.equal(confirms, 1)
  assert.deepEqual(pushes, ['main'])
  await close()
})

test("guard: a helper's command is asked on the card with its exact line, run only once allowed", async () => {
  const { host } = await project()
  const ran: CommandPlan[] = []
  const commands: CommandHost = {
    run: async (plan) => {
      ran.push(plan)
      return { exitCode: 0, output: 'ok' }
    },
  }
  const line = 'echo from-the-helper'
  const { model } = scriptedModel(
    delegating({ task: TASK, tools: ['run_command'] }, [
      { name: 'run_command', input: { command: line } },
    ]),
  )
  const { chat, close } = chain(
    trustedWriter({
      host,
      modelOverride: () => model,
      commands,
      commandSettings: () => ({ shell: shellOf(''), timeoutSeconds: 30, allowed: [] }),
    }),
  )
  const run = chat.run('Run it')
  await until(() => pending(chat).length === 1, 'the card')
  const card = pending(chat)[0]!
  assert.equal(card.name, 'run_command')
  assert.ok(card.subagent, 'asked as the helper')
  assert.ok((card.summary ?? '').split('\n').includes(line), card.summary)
  await new Promise((r) => setTimeout(r, 30))
  assert.equal(ran.length, 0, 'nothing runs while the card waits')
  chat.approve(card.id)
  await run
  assert.deepEqual(
    ran.map((p) => p.commandLine),
    [line],
  )
  await close()
})

// A deny that did not hold would leave a card waiting: the time limit makes that a failure.
test(
  "guard: the project's deny rules bind a helper too (denied without asking)",
  { timeout: 20_000 },
  async () => {
    const { root, host } = await project()
    const ed = editor()
    const { model, calls } = scriptedModel(
      delegating({ task: TASK, tools: ['edit_file'] }, [
        { name: 'edit_file', input: { path: 'src/main.ts', content: 'x\n' } },
      ]),
    )
    const { chat, close } = chain(
      trustedWriter({
        host,
        modelOverride: () => model,
        write: ed.write,
        review: ed.review,
        conventions: async () => conventions({ edit_file: 'deny' }),
      }),
    )
    await chat.run('Change it')
    assert.equal(pending(chat).length, 0, 'nothing asked')
    assert.equal(ed.reviews.length, 0, 'nothing shown')
    assert.equal(ed.applied.length, 0)
    assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 1\n')
    const helperResults = calls.filter(isHelper).flatMap((c) => c.toolResults)
    assert.match(JSON.stringify(helperResults), /denied|not allowed|refused/i)
    await close()
  },
)
