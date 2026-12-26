// The approval gate end to end, in Node: the chat (the ui package's remote controller) → the
// bridge → the local gateway (its `answers` route) → the runner's `onRequest` → the core's gate →
// the write / git tools on a real folder, the model scripted. Each guard here has a mutation
// check (MAINTAINERS.md's "Guards"): the trust gate, the mode, the preview before the decision, a
// rejected change never made, a refused path denied without asking, narrowing-only rules, push.
import assert from 'node:assert/strict'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import test from 'node:test'
import {
  createRemoteAgentController,
  type AgentController,
} from '@dudko.dev/agent-web-ui/controller'
import {
  agentConfig,
  createAgentRunner,
  type AgentRunnerOptions,
  type ProjectConventions,
} from '../src/agent-runner.ts'
import { createBridgeFetch, createHostBridge } from '../src/bridge.ts'
import { createLocalGateway } from '../src/gateway.ts'
import { BRIDGE_BASE_URL, hostMessageOf, webviewMessageOf } from '../src/protocol.ts'
import type { AgentSettings } from '../src/providers.ts'
import type { GitHost } from '../src/tools/git-tools.ts'
import type { FileChange, Review, WriteHost } from '../src/tools/write-tools.ts'
import { fsHost, tempDir } from './helpers/fs-host.ts'
import { planJson, scriptedModel, type ScriptedCall } from './helpers/scripted-model.ts'

const settings = (): AgentSettings => ({
  model: { provider: 'anthropic', id: 'claude-test', baseUrl: '' },
  planner: { provider: '', id: '', baseUrl: '' },
  synthesizer: { provider: '', id: '', baseUrl: '' },
  maxIterations: 2,
})

const until = async (cond: () => boolean, what: string, ms = 5000) => {
  const end = Date.now() + ms
  while (!cond()) {
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await new Promise((r) => setTimeout(r, 2))
  }
}

/** A WriteHost on disk, and a reviewer that records what it was shown. */
const editor = () => {
  const applied: FileChange[] = []
  const reviews: { change: FileChange; closed: boolean; text?: string }[] = []
  const write: WriteHost = {
    readText: (abs) => readFile(abs, 'utf8'),
    apply: async (change) => {
      applied.push(change)
      const { rename, rm } = await import('node:fs/promises')
      if (change.kind === 'create' || change.kind === 'edit') {
        await mkdir(path.dirname(change.target.absolute), { recursive: true })
        await writeFile(change.target.absolute, change.after)
      } else if (change.kind === 'rename') await rename(change.target.absolute, change.to.absolute)
      else await rm(change.target.absolute)
    },
  }
  const review = async (change: FileChange): Promise<Review> => {
    const r: (typeof reviews)[number] = { change, closed: false }
    reviews.push(r)
    return {
      finalText: () => r.text,
      close: async () => void (r.closed = true),
    }
  }
  return { write, review, applied, reviews }
}

const project = async () => {
  const base = await tempDir()
  const root = path.join(base, 'project')
  await mkdir(path.join(root, 'src'), { recursive: true })
  await writeFile(path.join(root, 'src', 'main.ts'), 'export const a = 1\n')
  await writeFile(path.join(root, '.env'), 'SECRET=1\n')
  return { root, host: fsHost([{ name: 'project', path: root }]) }
}

/** One-step script: the executor calls `calls` in order, one each round, then answers. */
const script =
  (calls: { name: string; input: Record<string, unknown> }[], tools: string[]) =>
  (call: ScriptedCall) => {
    if (call.stage === 'planner') {
      return { text: planJson([{ id: 's1', description: 'Change the project', tools }]) }
    }
    if (call.stage === 'replanner') return { text: JSON.stringify({ mode: 'finish', reason: '.' }) }
    if (call.stage === 'synthesizer') return { text: 'done' }
    const done = call.toolResults.length
    const next = calls[done]
    return next ? { toolCalls: [next] } : { text: 'finished' }
  }

const chain = (options: AgentRunnerOptions, answers?: number[]) => {
  const runner = createAgentRunner(options)
  const gateway = createLocalGateway({ runTurn: runner.runTurn })
  let webview: ReturnType<typeof createBridgeFetch>
  const host = createHostBridge(gateway.handle, (m) => {
    const c = hostMessageOf(structuredClone(m))
    if (c) queueMicrotask(() => webview.receive(c))
  })
  webview = createBridgeFetch((m) => {
    const c = webviewMessageOf(structuredClone(m))
    if (c && (c.type === 'fetch' || c.type === 'abort')) queueMicrotask(() => host.receive(c))
  })
  const chat: AgentController = createRemoteAgentController({
    baseUrl: BRIDGE_BASE_URL,
    // `answers`: the gateway's status for each answer the chat sends.
    fetch: (async (input: RequestInfo | URL, init?: RequestInit) => {
      const res = await webview.fetch(input, init)
      if (answers && /\/answers\//.test(String(input instanceof Request ? input.url : input))) {
        answers.push(res.status)
      }
      return res
    }) as typeof fetch,
  })
  return {
    chat,
    gateway,
    close: async () => {
      chat.dispose()
      gateway.close()
      host.dispose()
      await runner.dispose()
    },
  }
}

const pending = (chat: AgentController) =>
  chat.getSnapshot().pendingApprovals.filter((a) => a.status === 'pending')

/** The results of a tool, from the last call that saw any (each call repeats the earlier ones). */
const toolOutputs = (calls: ScriptedCall[], name: string) =>
  [...calls]
    .reverse()
    .find((c) => c.toolResults.some((r) => r.name === name))
    ?.toolResults.filter((r) => r.name === name) ?? []

test('an edit is shown in the diff BEFORE it is asked, made once approved in the chat', async () => {
  const { root, host } = await project()
  const ed = editor()
  const { model, calls } = scriptedModel(
    script(
      [
        {
          name: 'edit_file',
          input: { path: 'src/main.ts', edits: [{ oldText: 'a = 1', newText: 'a = 2' }] },
        },
      ],
      ['edit_file'],
    ),
  )
  const { chat, close } = chain({
    settings,
    key: async () => undefined,
    host,
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    write: ed.write,
    review: ed.review,
  })
  const run = chat.run('Set a to 2')
  await until(() => pending(chat).length === 1 && ed.reviews.length === 1, 'the approval')
  // The diff is open while the person decides, and nothing is written yet.
  assert.equal(ed.reviews.length, 1)
  assert.equal(ed.reviews[0]!.change.kind, 'edit')
  assert.equal(ed.reviews[0]!.closed, false)
  assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 1\n')
  // The card reads as text: the file and its line counts.
  assert.match(pending(chat)[0]!.summary ?? '', /^Edit src\/main\.ts: \+1 -1 lines\n/)
  chat.approve(pending(chat)[0]!.id)
  await run
  assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 2\n')
  assert.equal(ed.reviews[0]!.closed, true, 'the diff is taken down once applied')
  assert.deepEqual(toolOutputs(calls, 'edit_file')[0]!.output, {
    edited: 'src/main.ts',
    linesBefore: 2,
    linesAfter: 2,
  })
  await close()
})

test('guard: a rejected edit is never made; its diff is taken down', async () => {
  const { root, host } = await project()
  const ed = editor()
  let closedWhenTheModelSawIt: boolean | undefined
  const inner = script([{ name: 'delete_file', input: { path: 'src/main.ts' } }], ['delete_file'])
  const { model, calls } = scriptedModel((call) => {
    if (call.stage === 'executor' && call.toolResults.length === 1) {
      closedWhenTheModelSawIt = ed.reviews[0]?.closed
    }
    return inner(call)
  })
  const { chat, close } = chain({
    settings,
    key: async () => undefined,
    host,
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    write: ed.write,
    review: ed.review,
  })
  const run = chat.run('Delete main.ts')
  await until(() => pending(chat).length === 1 && ed.reviews.length === 1, 'the approval')
  chat.deny(pending(chat)[0]!.id, 'keep it')
  await run
  assert.equal(ed.applied.length, 0)
  assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 1\n')
  assert.equal(closedWhenTheModelSawIt, true, 'the diff goes as soon as it is rejected')
  assert.match(JSON.stringify(toolOutputs(calls, 'delete_file')), /denied|keep it/i)
  await close()
})

test('what the person left in the diff is what is written (a hunk taken back)', async () => {
  const { root, host } = await project()
  const ed = editor()
  const { model, calls } = scriptedModel(
    script(
      [
        {
          name: 'edit_file',
          input: { path: 'src/main.ts', content: 'export const a = 3\n// x\n' },
        },
      ],
      ['edit_file'],
    ),
  )
  const { chat, close } = chain({
    settings,
    key: async () => undefined,
    host,
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    write: ed.write,
    review: ed.review,
  })
  const run = chat.run('Change it')
  await until(() => pending(chat).length === 1 && ed.reviews.length === 1, 'the approval')
  ed.reviews[0]!.text = 'export const a = 3\n'
  chat.approve(pending(chat)[0]!.id)
  await run
  assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 3\n')
  const out = toolOutputs(calls, 'edit_file')[0]!.output as { editedByPerson?: boolean }
  assert.equal(out.editedByPerson, true)
  await close()
})

test('guard: a write the path guard refuses is denied without asking, nothing is shown', async () => {
  const { root, host } = await project()
  const ed = editor()
  const { model, calls } = scriptedModel(
    script(
      [
        { name: 'edit_file', input: { path: '.env', content: 'SECRET=2\n' } },
        { name: 'create_file', input: { path: '../outside.txt', content: 'x' } },
        { name: 'create_file', input: { path: '.git/hooks/pre-commit', content: 'x' } },
      ],
      ['edit_file', 'create_file'],
    ),
  )
  const { chat, close } = chain({
    settings,
    key: async () => undefined,
    host,
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    write: ed.write,
    review: ed.review,
  })
  await chat.run('Try the forbidden ones')
  assert.equal(ed.reviews.length, 0)
  assert.equal(ed.applied.length, 0)
  assert.equal(await readFile(path.join(root, '.env'), 'utf8'), 'SECRET=1\n')
  const all = JSON.stringify(calls.flatMap((c) => c.toolResults))
  assert.match(all, /deny list/)
  assert.match(all, /\.\./)
  assert.match(all, /protected/)
  // None was asked (nothing waited): each was DENIED by the handler with the guard's reason - not
  // allowed and then refused by the tool.
  assert.equal(pending(chat).length, 0)
  const results = [...toolOutputs(calls, 'edit_file'), ...toolOutputs(calls, 'create_file')]
  assert.equal(results.length, 3)
  for (const r of results) assert.match(JSON.stringify(r.output), /denied/i)
  await close()
})

test('guard: an untrusted workspace - no write or git tool, no conventions read, read-only', async () => {
  const { host } = await project()
  const ed = editor()
  let conventionsAsked = 0
  const { model, calls } = scriptedModel(
    script([{ name: 'read_file', input: { path: 'src/main.ts' } }], ['read_file']),
  )
  const { chat, close } = chain({
    settings,
    key: async () => undefined,
    host,
    modelOverride: () => model,
    trusted: () => false,
    approvalMode: () => 'ask-writes',
    write: ed.write,
    review: ed.review,
    git: { repoFor: async () => undefined, confirmPush: async () => true },
    conventions: async () => {
      conventionsAsked += 1
      return undefined
    },
  })
  await chat.run('Read it')
  assert.equal(conventionsAsked, 0)
  const executor = calls.find((c) => c.stage === 'executor')!
  assert.deepEqual(executor.tools.sort(), ['list_files', 'open_file', 'read_file', 'search_text'])
  assert.match(executor.system, /only READS/)
  await close()
})

const conventions = (rules: ProjectConventions['permissions']['rules']): ProjectConventions => ({
  instructions: "## The repository's instructions\n| use tabs",
  facts: '',
  skills: [],
  permissions: { rules, readDeny: [], writeDeny: [], commandDeny: [], commandAsk: [], ignored: [] },
  switches: { claudeMd: true, agentsMd: true, copilot: true, cursor: true, gemini: true },
})

test('guard: read-only mode in a trusted workspace - no write tool, an allow rule never passed on', async () => {
  const { host } = await project()
  const git: GitHost = { repoFor: async () => undefined, confirmPush: async () => true }
  const config = agentConfig(
    { executor: 'm' as never, planner: 'm' as never, synthesizer: 'm' as never },
    2,
    {
      host,
      trusted: true,
      mode: 'read-only',
      write: editor().write,
      git,
      conventions: conventions({ edit_file: 'allow', read_file: 'deny', git_push: 'ask' }),
    },
  )
  assert.deepEqual(Object.keys(config.tools!).sort(), [
    'git_blame',
    'git_diff',
    'git_log',
    'git_status',
    'list_files',
    'open_file',
    'read_file',
    'search_text',
  ])
  assert.equal(config.toolApproval?.mode, 'read-only')
  assert.deepEqual(config.toolApproval?.rules, {
    read_file: 'deny',
    git_push: 'ask',
    run_command: 'ask',
    run_tests: 'ask',
  })
  // The repository's instructions are in the system prompt (trusted).
  assert.match(config.systemPrompt!, /use tabs/)
})

test('guard: an untrusted build ignores the conventions given and stays read-only', () => {
  const config = agentConfig(
    { executor: 'm' as never, planner: 'm' as never, synthesizer: 'm' as never },
    2,
    {
      host: fsHost([]),
      trusted: false,
      mode: 'ask-writes',
      write: editor().write,
      git: { repoFor: async () => undefined, confirmPush: async () => true },
      conventions: conventions({ edit_file: 'allow' }),
    },
  )
  assert.equal(config.toolApproval?.mode, 'read-only')
  // Only the forced asks: nothing of the conventions given.
  assert.deepEqual(config.toolApproval?.rules, {
    git_push: 'ask',
    run_command: 'ask',
    run_tests: 'ask',
  })
  assert.doesNotMatch(config.systemPrompt!, /use tabs/)
  assert.ok(!('edit_file' in config.tools!) && !('git_status' in config.tools!))
})

test('git_push: asked in the chat even when a rule allows it, then confirmed by the person', async () => {
  const { host } = await project()
  const pushes: string[] = []
  let confirms = 0
  const git: GitHost = {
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
    confirmPush: async () => {
      confirms += 1
      return confirms > 1
    },
  }
  const { model, calls } = scriptedModel(
    script(
      [
        { name: 'git_push', input: {} },
        { name: 'git_push', input: {} },
      ],
      ['git_push'],
    ),
  )
  // The composer turns a settings file's allow for push into 'ask' (conventions.test.ts): a rule
  // 'ask' is asked every time, no remembered "always allow" answers it.
  const c = conventions({ git_push: 'ask' })
  const { chat, close } = chain({
    settings,
    key: async () => undefined,
    host,
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    git,
    conventions: async () => c,
  })
  const run = chat.run('Push it')
  await until(() => pending(chat).length === 1, 'the first approval')
  const first = pending(chat)[0]!.id
  chat.approve(first)
  await until(
    () => confirms === 1 && pending(chat).length === 1 && pending(chat)[0]!.id !== first,
    'the second approval',
  )
  chat.approve(pending(chat)[0]!.id)
  await run
  const outs = toolOutputs(calls, 'git_push').map((r) => r.output)
  assert.match(JSON.stringify(outs[0]), /did not confirm/)
  assert.deepEqual(outs[1], { pushed: true, branch: 'main' })
  assert.deepEqual(pushes, ['main'], 'pushed once: the time the person confirmed')
  await close()
})

test('the editor context: the host values for the keys the chat sent, nothing else', async () => {
  const { host } = await project()
  const { model, calls } = scriptedModel(script([], []))
  const { chat, close } = chain({
    settings,
    key: async () => undefined,
    host,
    modelOverride: () => model,
    editorContext: () => ({ file: 'src/main.ts', cursor: '3:1' }),
  })
  // The chat sends what its "Sharing" chip showed; one value is not the host's, one key is unknown.
  await chat.run('What is here?', {
    context: { file: 'src/OTHER.ts', cursor: '3:1', secret: 'x' },
  } as never)
  const planner = calls.find((c) => c.stage === 'planner')!
  assert.match(planner.user, /src\/main\.ts/)
  assert.doesNotMatch(planner.user, /OTHER|secret/)
  await close()
})

test('guard: an allow rule never lets a write or a git change run unseen - asked, in the diff, all the same', async () => {
  const { root, host } = await project()
  const ed = editor()
  const commits: string[] = []
  const git: GitHost = {
    repoFor: async (folder) => ({
      root: folder.path,
      status: async () => ({ branch: 'main', entries: [] }),
      diff: async () => '',
      diffBase: async () => '',
      defaultBase: async () => undefined,
      log: async () => [],
      blame: async () => '',
      stage: async () => {},
      commit: async (m) => void commits.push(m),
      createBranch: async () => {},
      stash: async () => {},
      push: async () => {},
    }),
    confirmPush: async () => true,
  }
  // As if a settings file had said allow (the composer never makes one: conventions.test.ts).
  const c = conventions({ edit_file: 'allow', git_commit: 'allow', create_file: 'allow' })
  const direct = agentConfig(
    { executor: 'm' as never, planner: 'm' as never, synthesizer: 'm' as never },
    2,
    {
      host,
      trusted: true,
      mode: 'ask-writes',
      write: ed.write,
      review: ed.review,
      git,
      conventions: c,
    },
  )
  // The allow is gone; only the forced asks remain.
  assert.deepEqual(direct.toolApproval?.rules, {
    git_push: 'ask',
    run_command: 'ask',
    run_tests: 'ask',
  })
  const { model } = scriptedModel(
    script(
      [
        { name: 'edit_file', input: { path: 'src/main.ts', content: 'export const a = 5\n' } },
        { name: 'git_commit', input: { message: 'Set a to 5\n\nWhy: the test' } },
      ],
      ['edit_file', 'git_commit'],
    ),
  )
  const { chat, close } = chain({
    settings,
    key: async () => undefined,
    host,
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    write: ed.write,
    review: ed.review,
    git,
    conventions: async () => c,
  })
  const run = chat.run('Change and commit')
  await until(() => pending(chat).length === 1 && ed.reviews.length === 1, 'the edit asked')
  chat.approve(pending(chat)[0]!.id)
  await until(
    () => pending(chat).length === 1 && pending(chat)[0]!.name === 'git_commit',
    'the commit asked',
  )
  // The commit's card: its message as text, not JSON.
  assert.match(
    pending(chat)[0]!.summary ?? '',
    /^Commit to main \(project\) with this message:\n\nSet a to 5\n\nWhy: the test\n/,
  )
  chat.approve(pending(chat)[0]!.id)
  await run
  assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 5\n')
  assert.deepEqual(commits, ['Set a to 5\n\nWhy: the test'])
  await close()
})

test('guard: a change whose diff cannot be opened is refused - never written unseen', async () => {
  const { root, host } = await project()
  const ed = editor()
  const { model, calls } = scriptedModel(
    script(
      [{ name: 'edit_file', input: { path: 'src/main.ts', content: 'export const a = 9\n' } }],
      ['edit_file'],
    ),
  )
  const { chat, close } = chain({
    settings,
    key: async () => undefined,
    host,
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    write: ed.write,
    review: async () => {
      throw new Error('no editor')
    },
  })
  await chat.run('Change it')
  assert.equal(ed.applied.length, 0)
  assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 1\n')
  assert.match(JSON.stringify(toolOutputs(calls, 'edit_file')), /diff could not be opened/)
  // Without a diff view at all, no write tool is mounted.
  const config = agentConfig(
    { executor: 'm' as never, planner: 'm' as never, synthesizer: 'm' as never },
    2,
    { host, trusted: true, mode: 'ask-writes', write: ed.write },
  )
  assert.ok(!('edit_file' in config.tools!))
  await close()
})

// The card is in the chat before the diff is open (the core asks, then calls the handler, which
// opens the diff): an answer given in between is kept, and counts only once the diff is open.
// Main's CI lost it on a slow runner - the gateway said 404, the turn waited out its bound.
test('an answer given while the diff is still opening is kept; it counts once the diff is open', async () => {
  for (const opens of [true, false]) {
    const { root, host } = await project()
    const ed = editor()
    let open!: () => void
    const opening = new Promise<void>((r) => (open = r))
    let openedBeforeWritten: boolean | undefined
    const write: WriteHost = {
      ...ed.write,
      apply: async (change) => {
        openedBeforeWritten = ed.reviews.length === 1 && !ed.reviews[0]!.closed
        await ed.write.apply(change)
      },
    }
    let asked = 0
    const answers: number[] = []
    const { model, calls } = scriptedModel(
      script(
        [{ name: 'edit_file', input: { path: 'src/main.ts', content: 'export const a = 5\n' } }],
        ['edit_file'],
      ),
    )
    const { chat, close } = chain(
      {
        settings,
        key: async () => undefined,
        host,
        modelOverride: () => model,
        trusted: () => true,
        approvalMode: () => 'ask-writes',
        write,
        review: async (change) => {
          asked += 1
          await opening
          if (!opens) throw new Error('no editor')
          return ed.review(change)
        },
        // Long enough for a working gate; a lost answer fails here instead of waiting 10 minutes.
        approvalTimeoutMs: 4000,
      },
      answers,
    )
    const run = chat.run('Set a to 5')
    await until(() => pending(chat).length === 1 && asked === 1, 'the card, the diff opening')
    chat.approve(pending(chat)[0]!.id)
    // The answer is taken (202, not "nothing waits for that answer") before the diff opens.
    await until(() => answers.length === 1, 'the answer sent')
    assert.deepEqual(answers, [202])
    assert.equal(await readFile(path.join(root, 'src', 'main.ts'), 'utf8'), 'export const a = 1\n')
    open()
    await run
    const outputs = JSON.stringify(toolOutputs(calls, 'edit_file'))
    if (opens) {
      assert.equal(
        await readFile(path.join(root, 'src', 'main.ts'), 'utf8'),
        'export const a = 5\n',
      )
      assert.equal(openedBeforeWritten, true, 'written only with its diff open')
      assert.doesNotMatch(outputs, /denied|no decision|not answered/i)
    } else {
      assert.equal(
        await readFile(path.join(root, 'src', 'main.ts'), 'utf8'),
        'export const a = 1\n',
      )
      assert.match(outputs, /diff could not be opened/)
    }
    await close()
  }
})

test('guard: a second change to a file under review is refused; the first is written as shown', async () => {
  const { root, host } = await project()
  const ed = editor()
  const { model, calls } = scriptedModel((call) => {
    if (call.stage === 'planner') {
      return { text: planJson([{ id: 's1', description: 'Change', tools: ['edit_file'] }]) }
    }
    if (call.stage === 'replanner') return { text: JSON.stringify({ mode: 'finish', reason: '.' }) }
    if (call.stage === 'synthesizer') return { text: 'done' }
    if (call.toolResults.length === 0) {
      return {
        toolCalls: [
          { name: 'edit_file', input: { path: 'src/main.ts', content: 'export const a = 2\n' } },
          { name: 'edit_file', input: { path: 'src/main.ts', content: 'export const a = 3\n' } },
        ],
      }
    }
    return { text: 'finished' }
  })
  const { chat, close } = chain({
    settings,
    key: async () => undefined,
    host,
    modelOverride: () => model,
    trusted: () => true,
    approvalMode: () => 'ask-writes',
    write: ed.write,
    review: ed.review,
  })
  const run = chat.run('Change it twice')
  await until(() => pending(chat).length === 1 && ed.reviews.length === 1, 'the first asked')
  // The second call runs beside the first and may come later. Answered before it came, the first is
  // no longer under review, and the second is asked in its turn: wait for its refusal.
  const calling = () => chat.getSnapshot().steps.flatMap((s) => s.toolCalls)
  await until(() => calling().some((c) => c.status === 'done'), 'the second refused')
  ed.reviews[0]!.text = 'export const a = 2 // kept by the person\n'
  chat.approve(pending(chat)[0]!.id)
  await run
  assert.equal(ed.reviews.length, 1, 'the second was never shown')
  assert.equal(
    await readFile(path.join(root, 'src', 'main.ts'), 'utf8'),
    'export const a = 2 // kept by the person\n',
  )
  assert.match(JSON.stringify(toolOutputs(calls, 'edit_file')), /another change to src\/main\.ts/)
  await close()
})
