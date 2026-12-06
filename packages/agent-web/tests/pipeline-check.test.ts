import { test } from 'node:test'
import assert from 'node:assert/strict'
import { MockLanguageModelV4 } from 'ai/test'
import {
  createFileTools,
  createPipeline,
  CUT_STEP_NOTE,
  nodeResolver,
  normalizePipelineProblems,
  PIPELINE_CHECK_LIMITS,
  renderPipelineCheckRequest,
  TIMED_OUT_STEP_NOTE,
  VirtualFileSystem,
  withPipelineCheckNote,
  type AgentEvent,
  type PipelineCheckNode,
  type PipelineDefinition,
} from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

// A node that CLAIMS files it did not write (Pipeline Studio's website generator: "both files
// written and verified", and fs_list shows neither) - and the guard: `checkNode` holds the claim
// against the workspace, asks the node again with what is missing, and puts what is still missing
// under its output, where the reviewer's route call reads it.

const site: PipelineDefinition = {
  version: 1,
  name: 'site',
  entry: 'product',
  nodes: [
    {
      id: 'product',
      name: 'Product',
      instructions: 'ROLE-PRODUCT: write /site/index.html.',
      tools: ['files'],
      settings: { outputs: ['/site/index.html'] },
    },
    {
      id: 'review',
      name: 'Review',
      instructions: 'ROLE-REVIEW: check the site.',
      routes: [{ label: 'approved' }, { label: 'fix-product' }],
    },
  ],
  edges: [
    { from: 'product', to: 'review' },
    { from: 'review', to: 'product', when: { kind: 'route', label: 'fix-product' } },
  ],
  limits: { maxNodeVisits: 2 },
}

const roleOf = (info: CallInfo): string =>
  /ROLE-(\w+)/.exec(info.system)?.[1].toLowerCase() ?? 'none'
const isRouter = (info: CallInfo): boolean => info.system.includes('You are the Router')
const PAGE = '<!doctype html><html lang="en"><title>Brasa</title><h1>Brasa</h1></html>'

// What every visit of the product node's executor answers, in order of its calls.
type Executor = (info: CallInfo, n: number) => Reply

const scripted = (executor: Executor) => {
  let n = 0
  return scriptedModel((info) => {
    if (isRouter(info)) {
      // The route of the reviewer's verdict.
      const back = /Verdict: fix-product/.test(info.user)
      return { text: JSON.stringify({ route: back ? 'fix-product' : 'approved' }) }
    }
    const role = roleOf(info)
    switch (stageOf(info)) {
      case 'planner':
        return {
          text: JSON.stringify({ thought: 'ok', steps: [{ description: `${role}: do the work` }] }),
        }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      case 'synthesizer':
        // The claim a small model makes from its own step log, whatever happened.
        if (role === 'product') return { text: 'Both files written and verified.' }
        // The reviewer reads the product's output: it approves unless the facts under it say no.
        return {
          text: /NOT done/.test(info.user)
            ? '- [critical] /site/index.html is missing.\nVerdict: fix-product'
            : 'Verdict: approved',
        }
      case 'executor':
        if (role === 'product') return executor(info, (n += 1))
        return { text: 'Read the site.' }
      default:
        return { text: 'ok' }
    }
  })
}

const workspace = () => new VirtualFileSystem({ memory: true })

// The check Pipeline Studio makes: every path of `settings.outputs` must be in the workspace.
const outputsCheck =
  (vfs: VirtualFileSystem): PipelineCheckNode =>
  async (node) => {
    const outputs = (node.settings?.outputs ?? []) as string[]
    const missing: string[] = []
    for (const path of outputs) if (!(await vfs.read(path))) missing.push(path)
    return missing.map((p) => `"${p}" is not in the workspace (fs_list does not list it)`)
  }

const run = async (
  executor: Executor,
  check: boolean,
  vfs = workspace(),
  checkRetries?: number,
) => {
  const m = scripted(executor)
  const events: AgentEvent[] = []
  const pipeline = createPipeline(site, {
    resolveNode: nodeResolver({
      base: { model: m.model, toolApproval: { mode: 'autopilot' } },
      tools: { files: createFileTools(vfs) },
    }),
    ...(check ? { checkNode: outputsCheck(vfs) } : {}),
    ...(checkRetries !== undefined ? { checkRetries } : {}),
  })
  const result = await pipeline.run({ input: 'A site', onEvent: (e) => events.push(e) })
  return { result, events, vfs, calls: m.calls }
}

// The executor of a model that says it wrote the page and never called fs_write.
const claims: Executor = () => ({ text: 'Wrote /site/index.html and verified it.' })

// Says so the first time; writes it when asked again with what is missing.
const claimsThenWrites: Executor = (info) =>
  /CHECKED/.test(info.user) && info.toolResults === 0
    ? { toolCalls: [{ name: 'fs_write', args: { path: '/site/index.html', content: PAGE } }] }
    : /CHECKED/.test(info.user)
      ? { text: 'Wrote /site/index.html.' }
      : claims(info, 0)

test('pipeline check: without it, a node that only CLAIMS a file passes review (the report)', async () => {
  const { result, vfs } = await run(claims, false)
  assert.equal(await vfs.read('/site/index.html'), undefined, 'nothing was written')
  assert.equal(result.outputs.product[0].text, 'Both files written and verified.')
  assert.equal(result.outputs.review[0].route, 'approved', 'the claim was taken at its word')
})

test('pipeline check: a claimed file that is missing is asked for again, and then it is there', async () => {
  const { result, events, vfs, calls } = await run(claimsThenWrites, true)
  assert.equal((await vfs.read('/site/index.html'))?.content, PAGE)
  const checked = events.filter((e) => e.type === 'pipeline.node.checked')
  assert.deepEqual(
    checked.map((e) => ({ ...e })),
    [
      {
        type: 'pipeline.node.checked',
        nodeId: 'product',
        visit: 1,
        problems: ['"/site/index.html" is not in the workspace (fs_list does not list it)'],
        attempt: 1,
        retrying: true,
      },
    ],
  )
  // The second run of the same agent was told what is missing, under its own input.
  const retry = calls.find((c) => roleOf(c) === 'product' && /CHECKED/.test(c.user))
  assert.ok(retry)
  assert.match(retry.user, /- "\/site\/index\.html" is not in the workspace/)
  assert.doesNotMatch(result.outputs.product[0].text, /NOT done/, 'done now: no note')
  assert.equal(result.outputs.review[0].route, 'approved')
})

test('pipeline check: still missing after the retries, the facts go under the output and review sends it back', async () => {
  const { result, events } = await run(claims, true)
  const checked = events.filter((e) => e.type === 'pipeline.node.checked') as {
    attempt: number
    retrying: boolean
    visit: number
  }[]
  // Each visit: the first answer (retry), the retry's answer (no more retries: noted).
  assert.deepEqual(
    checked.map((e) => [e.visit, e.attempt, e.retrying]),
    [
      [1, 1, true],
      [1, 2, false],
      [2, 1, true],
      [2, 2, false],
    ],
  )
  const first = result.outputs.product[0].text
  assert.match(first, /^Both files written and verified\./)
  assert.match(first, /\[Checked after this step - NOT done, whatever is said above:/)
  assert.match(first, /- "\/site\/index\.html" is not in the workspace/)
  assert.equal(result.outputs.review[0].route, 'fix-product', 'the route call saw the fact')
})

test('pipeline check: checkRetries 0 only notes; no check, no event, no extra run', async () => {
  const noted = await run(claims, true, workspace(), 0)
  assert.equal(
    noted.calls.filter((c) => roleOf(c) === 'product' && /CHECKED/.test(c.user)).length,
    0,
  )
  assert.match(noted.result.outputs.product[0].text, /NOT done/)
  const plain = await run(claims, false)
  assert.equal(plain.events.filter((e) => e.type === 'pipeline.node.checked').length, 0)
})

test('pipeline check: a write cut off by the output cap is not done - the step says so, the check asks again', async () => {
  // The first answer streams a long page and the cap cuts it off: no tool call ran.
  let cut = false
  const cutThenParts: Executor = (info) => {
    if (!/CHECKED/.test(info.user)) {
      cut = true
      return { text: '<!doctype html><html lang="ru"><body><section>…', cutOff: true }
    }
    // Asked again: the page in two parts, the second with append.
    if (info.toolResults === 0) {
      return {
        toolCalls: [{ name: 'fs_write', args: { path: '/site/index.html', content: PAGE } }],
      }
    }
    if (info.toolResults === 1) {
      return {
        toolCalls: [
          {
            name: 'fs_write',
            args: { path: '/site/index.html', content: '\n<!-- part 2 -->', append: true },
          },
        ],
      }
    }
    return { text: 'Wrote /site/index.html in two parts.' }
  }
  const replans: string[] = []
  const m = scripted(cutThenParts)
  const vfs = workspace()
  const pipeline = createPipeline(site, {
    resolveNode: nodeResolver({
      base: { model: m.model, toolApproval: { mode: 'autopilot' } },
      tools: { files: createFileTools(vfs) },
    }),
    checkNode: outputsCheck(vfs),
  })
  const events: AgentEvent[] = []
  await pipeline.run({ input: 'A site', onEvent: (e) => events.push(e) })
  for (const c of m.calls) if (stageOf(c) === 'replanner') replans.push(c.user)
  assert.ok(cut)
  assert.ok(
    replans.some((u) => u.includes(CUT_STEP_NOTE)),
    'the replanner was told the step was cut off',
  )
  assert.equal((await vfs.read('/site/index.html'))?.content, `${PAGE}\n<!-- part 2 -->`)
  assert.equal(events.filter((e) => e.type === 'pipeline.node.checked').length, 1)
})

test('pipeline check: a step its time limit ends while it streams a write is not done, and says why', async () => {
  // A model that starts a long fs_write and is still streaming when the step's time is up.
  const slow = new MockLanguageModelV4({
    provider: 'scripted',
    modelId: 'slow',
    doGenerate: async (options: Record<string, unknown>) => {
      const system = JSON.stringify(options.prompt)
      const text = system.includes('PLANNER')
        ? JSON.stringify({ thought: 'ok', steps: [{ description: 'write the page' }] })
        : system.includes('REPLANNER')
          ? JSON.stringify({ decision: 'finish', reason: 'r' })
          : 'ok'
      return {
        content: [{ type: 'text', text }],
        finishReason: { unified: 'stop', raw: undefined },
        usage: {
          inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
          outputTokens: { total: 1, text: 1, reasoning: 0 },
        },
        warnings: [],
      }
    },
    doStream: async (options: { abortSignal?: AbortSignal; prompt: unknown }) => {
      const system = JSON.stringify(options.prompt)
      if (system.includes('SYNTHESIZER')) {
        return {
          stream: new ReadableStream({
            start(c) {
              c.enqueue({ type: 'stream-start', warnings: [] })
              c.enqueue({ type: 'text-start', id: 't' })
              c.enqueue({ type: 'text-delta', id: 't', delta: 'Wrote the page.' })
              c.enqueue({ type: 'text-end', id: 't' })
              c.enqueue({
                type: 'finish',
                finishReason: { unified: 'stop', raw: undefined },
                usage: {
                  inputTokens: { total: 1, noCache: 1, cacheRead: 0, cacheWrite: 0 },
                  outputTokens: { total: 1, text: 1, reasoning: 0 },
                },
              })
              c.close()
            },
          }),
        }
      }
      // The executor: a tool call's arguments start streaming and never finish in time.
      return {
        stream: new ReadableStream({
          start(c) {
            c.enqueue({ type: 'stream-start', warnings: [] })
            c.enqueue({ type: 'tool-input-start', id: 'w1', toolName: 'fs_write' })
            c.enqueue({ type: 'tool-input-delta', id: 'w1', delta: '{"path":"/site/index.html",' })
            options.abortSignal?.addEventListener('abort', () =>
              c.error(options.abortSignal?.reason),
            )
          },
        }),
      }
    },
  } as never)
  const vfs = workspace()
  const events: AgentEvent[] = []
  const summaries: string[] = []
  const pipeline = createPipeline(
    { ...site, nodes: [site.nodes[0]], edges: [] },
    {
      resolveNode: nodeResolver({
        base: { model: slow, toolApproval: { mode: 'autopilot' }, chatTimeoutMs: 200 },
        tools: { files: createFileTools(vfs) },
      }),
      checkNode: outputsCheck(vfs),
      checkRetries: 0,
    },
  )
  // The step's limit is an unref'd timer: keep the process alive while the stream hangs.
  const alive = setInterval(() => {}, 50)
  const result = await pipeline
    .run({
      input: 'A site',
      onEvent: (e) => {
        events.push(e)
        if (e.type === 'step.complete') summaries.push(e.result.summary)
      },
    })
    .finally(() => clearInterval(alive))
  assert.ok(
    summaries.some((s) => s.includes(TIMED_OUT_STEP_NOTE)),
    `the step says it timed out: ${summaries.join(' | ')}`,
  )
  assert.equal(await vfs.read('/site/index.html'), undefined)
  assert.match(result.outputs.product[0].text, /^Wrote the page\.[\s\S]*NOT done/)
})

test('pipeline check: problems are cleaned before they reach a prompt', () => {
  assert.deepEqual(normalizePipelineProblems(undefined), [])
  assert.deepEqual(normalizePipelineProblems(['  a\n  b ', '', 3, null, 'c']), ['a b', 'c'])
  const many = Array.from({ length: 50 }, (_, i) => `p${i}`)
  assert.equal(normalizePipelineProblems(many).length, PIPELINE_CHECK_LIMITS.maxProblems)
  const long = normalizePipelineProblems(['x'.repeat(5000)])[0]
  assert.equal(long.length, PIPELINE_CHECK_LIMITS.maxProblemChars)
  assert.equal(withPipelineCheckNote('done', []), 'done')
  assert.match(withPipelineCheckNote('done', ['a']), /^done\n\n\[Checked after this step/)
  assert.match(renderPipelineCheckRequest('R', ['a']), /^R\n\nYour previous answer[\s\S]*- a\n/)
})
