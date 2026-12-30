// Whose call it is (`modelRunContextOf`): a host's middleware around ONE model object learns the
// run of every call - two runs at once, every phase, retries, helpers, graph nodes, media, search -
// and none of it is in any request.
import assert from 'node:assert/strict'
import test from 'node:test'
import { createAnthropic } from '@ai-sdk/anthropic'
import { createDeepSeek } from '@ai-sdk/deepseek'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createOpenAI } from '@ai-sdk/openai'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import { createXai } from '@ai-sdk/xai'
import { APICallError, createGateway, wrapLanguageModel, type LanguageModel } from 'ai'
import { MockImageModelV4, MockSpeechModelV4, MockTranscriptionModelV4 } from 'ai/test'
import { z } from 'zod'
import {
  createAgent,
  createSubagentTool,
  decisionModelFromAiSdk,
  defineTool,
  markReadOnly,
  modelRunContextOf,
  MemoryCredentialStore,
  SPAWN_SUBAGENT_TOOL,
  type BrowserAgentConfig,
  type ContextStore,
  type IDecisionModel,
  type ModelRunContext,
  type StoredMessage,
} from '../dist/index.js'
import { mp3Bytes, pngBytes, wavBytes } from './helpers/media-models.ts'
import {
  infoOf,
  scriptedModel,
  stageOf,
  type CallInfo,
  type Reply,
} from './helpers/scripted-model.ts'

interface Seen {
  run: ModelRunContext | undefined
  info: CallInfo
}

/** A host's middleware around its model: what it can tell of each call. */
const watched = (model: LanguageModel, seen: Seen[]): LanguageModel => {
  const note = (params: unknown): void => {
    seen.push({ run: modelRunContextOf(params), info: infoOf(params as Record<string, unknown>) })
  }
  return wrapLanguageModel({
    model: model as Parameters<typeof wrapLanguageModel>[0]['model'],
    middleware: {
      specificationVersion: 'v4',
      wrapGenerate: async ({ doGenerate, params }) => {
        note(params)
        return doGenerate()
      },
      wrapStream: async ({ doStream, params }) => {
        note(params)
        return doStream()
      },
    },
  })
}

const memory = (seed: Record<string, StoredMessage[]>): ContextStore => {
  const sessions = new Map(Object.entries(seed))
  return {
    load: async (id) => [...(sessions.get(id) ?? [])],
    append: async (id, message) => {
      sessions.set(id, [...(sessions.get(id) ?? []), message])
    },
    replace: async (id, messages) => {
      sessions.set(id, [...messages])
    },
    clear: async (id) => {
      sessions.delete(id)
    },
  }
}

const turns = (mark: string): StoredMessage[] =>
  [1, 2, 3, 4].map((n) => ({
    role: n % 2 ? ('user' as const) : ('assistant' as const),
    content: `${mark} turn ${n}`,
  }))

const call = (info: CallInfo): string => {
  if (info.system.includes('You are the Orchestrator')) return 'orchestrator'
  if (info.system.includes('You are the Graph Editor')) return 'editor'
  if (info.system.includes('You are the Router')) return 'route'
  if (/summar/i.test(info.system) && stageOf(info) === 'other') return 'compaction'
  return stageOf(info)
}

const gate = () => {
  let open!: () => void
  const promise = new Promise<void>((resolve) => {
    open = resolve
  })
  return { promise, open }
}

test('two runs at once on one model: every call of every phase names its own run', async () => {
  const marks = ['alpha-mark', 'beta-mark']
  const markOf = (text: string): string => {
    const found = marks.filter((m) => text.includes(m))
    assert.equal(found.length, 1, `one run's text in one call: ${text.slice(0, 200)}`)
    return found[0] as string
  }
  const scripted = scriptedModel((info): Reply => {
    const mark = markOf(info.user)
    switch (call(info)) {
      case 'planner':
        return {
          text: JSON.stringify({
            thought: 'plan',
            steps: [1, 2, 3].map((n) => ({ description: `${mark} step ${n}` })),
          }),
        }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'continue', reason: mark }) }
      case 'synthesizer':
        return { text: `${mark} answered` }
      case 'compaction':
        return { text: `${mark} so far` }
      default:
        return info.toolResults === 0
          ? { toolCalls: [{ name: 'meet', args: {} }] }
          : { text: `${mark} done` }
    }
  })
  const seen: Seen[] = []
  const decided: { run: ModelRunContext | undefined; prompt: string }[] = []
  // Both runs are inside a step before either goes on: their calls interleave.
  const both = gate()
  let arrived = 0
  const agent = await createAgent({
    model: watched(scripted.model, seen),
    toolMode: 'native',
    tools: {
      meet: markReadOnly(
        defineTool({
          description: 'Wait for the other run',
          inputSchema: z.object({}),
          execute: async () => {
            arrived += 1
            if (arrived >= 2) both.open()
            await both.promise
            return 'met'
          },
        }),
      ),
    },
    memory: memory({ 'chat-alpha': turns(marks[0]!), 'chat-beta': turns(marks[1]!) }),
    compaction: { thresholdTokens: 1, keepRecentTurns: 1, keepRecentSteps: 1 },
    replanAfter: 'always',
    decisionModel: {
      decide: async (question, options) => {
        decided.push({ run: modelRunContextOf(options), prompt: question.context ?? '' })
        return { choice: 'continue', confidence: 0 }
      },
    },
  })
  await Promise.all(
    marks.map((mark) =>
      agent.run(`Do the ${mark} task`, {
        runId: `run-${mark}`,
        sessionId: `chat-${mark.split('-')[0]}`,
      }),
    ),
  )
  const phases = new Set(seen.map((s) => call(s.info)))
  assert.deepEqual(
    [...phases].sort(),
    ['compaction', 'executor', 'planner', 'replanner', 'synthesizer'],
    'every phase made a call',
  )
  for (const { run, info } of seen) {
    const mark = markOf(info.user)
    assert.deepEqual(
      run,
      {
        runId: `run-${mark}`,
        rootRunId: `run-${mark}`,
        sessionId: `chat-${mark.split('-')[0]}`,
      },
      `${call(info)} of ${mark}`,
    )
  }
  // Interleaved for real: the model was called for one run between two calls of the other.
  const order = seen.map((s) => s.run?.runId)
  assert.ok(order.lastIndexOf('run-alpha-mark') > order.indexOf('run-beta-mark'))
  assert.ok(order.lastIndexOf('run-beta-mark') > order.indexOf('run-alpha-mark'))
  assert.ok(decided.length >= 2)
  for (const { run, prompt } of decided) assert.equal(run?.runId, `run-${markOf(prompt)}`)
})

test('a retry of a call carries its run again', async () => {
  const scripted = scriptedModel((info): Reply =>
    call(info) === 'planner'
      ? { text: JSON.stringify({ thought: 't', steps: [{ description: 'Do it' }] }) }
      : { text: 'Done.' },
  )
  const attempts: (ModelRunContext | undefined)[] = []
  const flaky = wrapLanguageModel({
    model: scripted.model,
    middleware: {
      specificationVersion: 'v4',
      wrapGenerate: async ({ doGenerate, params }) => {
        attempts.push(modelRunContextOf(params))
        if (attempts.length === 1) {
          throw new APICallError({
            message: 'busy',
            url: 'https://model.invalid',
            requestBodyValues: {},
            statusCode: 503,
            responseHeaders: { 'retry-after-ms': '1' },
          })
        }
        return doGenerate()
      },
    },
  })
  const agent = await createAgent({ model: flaky, toolMode: 'native' })
  await agent.run('Do it', { runId: 'run-retried' })
  assert.ok(attempts.length >= 2)
  assert.equal(attempts[1]?.runId, 'run-retried')
  assert.equal(attempts[0]?.runId, 'run-retried')
})

/** Who made a call: the goal or the task it carries. */
const whoOf = (info: CallInfo): string =>
  /task-(one|two)/.exec(info.user)?.[0] ?? (info.user.includes('root goal') ? 'root' : '?')

const plan = JSON.stringify({ thought: 't', steps: [{ description: 'Do it' }] })

const checkHelpers = (seen: Seen[]): void => {
  const ids = new Map<string, Set<string>>()
  for (const { run, info } of seen) {
    assert.ok(run, `${call(info)} of ${whoOf(info)} names a run`)
    assert.equal(run.rootRunId, 'run-root', `${call(info)} of ${whoOf(info)}`)
    assert.equal(run.sessionId, 'chat-root')
    const who = whoOf(info)
    ids.set(who, (ids.get(who) ?? new Set()).add(run.runId))
  }
  assert.deepEqual([...(ids.get('root') ?? [])], ['run-root'])
  for (const who of ['task-one', 'task-two']) {
    const own = [...(ids.get(who) ?? [])]
    assert.equal(own.length, 1, `${who} has one run of its own`)
    assert.notEqual(own[0], 'run-root')
  }
  assert.notDeepEqual([...ids.get('task-one')!], [...ids.get('task-two')!])
}

const helperRoute =
  (tool: string) =>
  (info: CallInfo): Reply => {
    if (call(info) === 'planner') return { text: plan }
    if (call(info) === 'synthesizer') return { text: 'Done.' }
    if (whoOf(info) === 'root' && info.toolResults === 0 && info.tools.includes(tool)) {
      return {
        toolCalls: [
          { name: tool, args: { task: 'Do task-one' } },
          { name: tool, args: { task: 'Do task-two' } },
        ],
      }
    }
    if (whoOf(info) !== 'root' && info.toolResults === 0 && info.tools.includes('web_search')) {
      return { toolCalls: [{ name: 'web_search', args: { query: whoOf(info) } }] }
    }
    return { text: 'Done.' }
  }

test("a helper's calls, and its searches, name the run that started it", async () => {
  const seen: Seen[] = []
  const searched: { run: ModelRunContext | undefined; query: string }[] = []
  const scripted = scriptedModel(helperRoute(SPAWN_SUBAGENT_TOOL))
  const agent = await createAgent({
    model: watched(scripted.model, seen),
    toolMode: 'native',
    subagents: { dynamic: true },
    search: {
      engine: async (query, options) => {
        searched.push({ run: modelRunContextOf(options), query })
        return []
      },
    },
  })
  await agent.run('The root goal', { runId: 'run-root', sessionId: 'chat-root' })
  checkHelpers(seen)
  assert.deepEqual(searched.map((s) => s.query).sort(), ['task-one', 'task-two'])
  for (const s of searched) assert.equal(s.run?.rootRunId, 'run-root')
})

test("a subagent tool's child names the run that started it", async () => {
  const seen: Seen[] = []
  const scripted = scriptedModel(helperRoute('ask'))
  const model = watched(scripted.model, seen)
  const agent = await createAgent({
    model,
    toolMode: 'native',
    tools: {
      ask: createSubagentTool({
        name: 'ask',
        description: 'Ask a helper',
        config: { model, toolMode: 'native' },
      }),
    },
  })
  await agent.run('The root goal', { runId: 'run-root', sessionId: 'chat-root' })
  checkHelpers(seen)
})

test('a graph of agents: each node is its own run of the one that runs the graph', async () => {
  const graph = {
    thought: 'Two at once, then a review.',
    entry: 'first',
    nodes: [
      { id: 'first', role: 'Starts', instructions: 'Start.' },
      { id: 'left', role: 'Left', instructions: 'Left.' },
      {
        id: 'right',
        role: 'Right',
        instructions: 'Right.',
        kind: 'review',
        routes: [{ label: 'approve' }, { label: 'revise' }],
      },
      { id: 'last', role: 'Ends', instructions: 'End.' },
    ],
    edges: [
      { from: 'first', to: 'left' },
      { from: 'first', to: 'right' },
      { from: 'left', to: 'last' },
      { from: 'right', to: 'last', when: 'route', label: 'approve' },
    ],
  }
  const nodeOf = (info: CallInfo): string | undefined =>
    /You are the node "([^"]+)"/.exec(info.user)?.[1]
  const scripted = scriptedModel((info): Reply => {
    if (call(info) === 'orchestrator') return { text: JSON.stringify(graph) }
    if (call(info) === 'editor') return { text: JSON.stringify({ mode: 'keep', reason: 'ok' }) }
    if (call(info) === 'route') return { text: JSON.stringify({ route: 'approve' }) }
    if (nodeOf(info) === 'left') return { text: '[BLOCKER]' }
    return { text: nodeOf(info) ? `${nodeOf(info)} done.` : 'Done.' }
  })
  const seen: Seen[] = []
  const routed: (ModelRunContext | undefined)[] = []
  const agent = await createAgent({
    model: watched(scripted.model, seen),
    toolMode: 'native',
    mode: 'orchestrator',
    decisionModel: {
      decide: async (question, options) => {
        if (question.options.some((o) => o.id === 'approve')) {
          routed.push(modelRunContextOf(options))
        }
        return { choice: 'approve', confidence: 0 }
      },
    },
  })
  await agent.run('Write it', { runId: 'run-graph', sessionId: 'chat-graph' })
  const nodes = new Map<string, string>()
  for (const { run, info } of seen) {
    const node = nodeOf(info)
    assert.ok(run, `${call(info)} names a run`)
    assert.equal(run.rootRunId, 'run-graph')
    assert.equal(run.sessionId, 'chat-graph')
    if (stageOf(info) === 'executor' && node) nodes.set(node, run.runId)
    // The graph, its route and its edits are the running run's own calls.
    if (['orchestrator', 'route', 'editor'].includes(call(info))) {
      assert.equal(run.runId, 'run-graph', call(info))
    }
  }
  for (const phase of ['orchestrator', 'route', 'editor']) {
    assert.ok(
      seen.some((s) => call(s.info) === phase),
      phase,
    )
  }
  assert.ok(routed.length >= 1)
  for (const run of routed) assert.equal(run?.runId, 'run-graph')
  // `left` could not do its job, so the graph was edited and `last` never ran.
  assert.deepEqual([...nodes.keys()].sort(), ['first', 'left', 'right'])
  assert.equal(new Set(nodes.values()).size, 3)
  assert.ok(![...nodes.values()].includes('run-graph'))
})

// A run that asks first whether it needs a plan, on a model without structured output or with it.
for (const toolMode of ['native', 'prompted'] as const) {
  test(`the question whether to plan, and a ${toolMode} run's calls, name the run`, async () => {
    const seen: Seen[] = []
    const decided: (ModelRunContext | undefined)[] = []
    const scripted = scriptedModel((info): Reply => {
      if (info.system.includes('You are the Triage')) {
        return toolMode === 'native'
          ? { text: JSON.stringify({ route: 'plan', reason: 'two things' }) }
          : { text: 'plan' }
      }
      if (call(info) === 'planner') {
        const steps = ['One thing', 'The other']
        return toolMode === 'native'
          ? {
              text: JSON.stringify({ thought: 't', steps: steps.map((s) => ({ description: s })) }),
            }
          : { text: JSON.stringify({ reply: 'note', plan: steps }) }
      }
      if (call(info) === 'replanner') {
        return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
      }
      return { text: 'Done.' }
    })
    const agent = await createAgent({
      model: watched(scripted.model, seen),
      toolMode,
      planning: 'auto',
      replanAfter: 'always',
      decisionModel: {
        decide: async (_question, options) => {
          decided.push(modelRunContextOf(options))
          return { choice: 'plan', confidence: 0 }
        },
      },
    })
    await agent.run('Do two things', { runId: 'run-triaged' })
    assert.ok(seen.some((s) => s.info.system.includes('You are the Triage')))
    assert.ok(seen.some((s) => call(s.info) === 'replanner'))
    for (const { run, info } of seen) assert.equal(run?.runId, 'run-triaged', call(info))
    assert.ok(decided.length >= 1)
    for (const run of decided) assert.equal(run?.runId, 'run-triaged')
  })
}

test('media models shared by two runs are told whose call each one is', async () => {
  const told: { kind: string; run: ModelRunContext | undefined; what: string }[] = []
  const image = new MockImageModelV4({
    doGenerate: async (options) => {
      told.push({ kind: 'image', run: modelRunContextOf(options), what: String(options.prompt) })
      return { images: [pngBytes()], warnings: [], response: stamp() }
    },
  })
  const speech = new MockSpeechModelV4({
    doGenerate: async (options) => {
      told.push({ kind: 'speech', run: modelRunContextOf(options), what: options.text })
      return { audio: mp3Bytes(), warnings: [], response: stamp(), providerMetadata: {} }
    },
  })
  const transcription = new MockTranscriptionModelV4({
    doGenerate: async (options) => {
      told.push({ kind: 'transcription', run: modelRunContextOf(options), what: '' })
      return {
        text: 'spoken',
        segments: [],
        language: 'en',
        durationInSeconds: 1,
        warnings: [],
        response: stamp(),
      }
    },
  })
  const scripted = scriptedModel((info): Reply => {
    const mark = /(alpha|beta)-mark/.exec(info.user)?.[1] ?? '?'
    if (call(info) === 'planner') return { text: plan }
    if (call(info) === 'synthesizer') return { text: 'Done.' }
    return info.toolResults === 0
      ? {
          toolCalls: [
            { name: 'generate_image', args: { prompt: `${mark} picture` } },
            { name: 'generate_speech', args: { text: `${mark} words` } },
          ],
        }
      : { text: 'Done.' }
  })
  const files = new Map<string, unknown>()
  const agent = await createAgent({
    model: scripted.model,
    toolMode: 'native',
    media: {
      imageModel: image,
      speechModel: speech,
      transcriptionModel: transcription,
      files: {
        write: async (path: string, data: unknown) => {
          files.set(path, data)
          return { path } as never
        },
        list: async () => [],
        read: async () => undefined,
      } as never,
    },
  })
  await Promise.all(
    ['alpha', 'beta'].map((mark) =>
      agent.run(`The ${mark}-mark goal`, {
        runId: `run-${mark}`,
        files: [{ name: `${mark}.wav`, mediaType: 'audio/wav', data: wavBytes() }],
      }),
    ),
  )
  const by = (kind: string) => told.filter((t) => t.kind === kind)
  assert.deepEqual(
    by('transcription')
      .map((t) => t.run?.runId)
      .sort(),
    ['run-alpha', 'run-beta'],
  )
  for (const kind of ['image', 'speech']) {
    assert.equal(by(kind).length, 2)
    for (const t of by(kind)) assert.equal(t.run?.runId, `run-${t.what.split(' ')[0]}`)
  }
})

const stamp = () => ({ timestamp: new Date(0), modelId: 'mock', headers: {} })

test("the built-in search's fetch is told whose search it carries, and its request is not", async () => {
  const sent: { run: ModelRunContext | undefined; wire: string }[] = []
  const credentials = new MemoryCredentialStore()
  await credentials.setApiKey('search', 'key-for-search')
  const scripted = scriptedModel((info): Reply => {
    if (call(info) === 'planner') return { text: plan }
    if (call(info) === 'synthesizer') return { text: 'Done.' }
    return info.toolResults === 0
      ? { toolCalls: [{ name: 'web_search', args: { query: 'weather' } }] }
      : { text: 'Done.' }
  })
  const agent = await createAgent({
    model: scripted.model,
    toolMode: 'native',
    credentials,
    search: {
      provider: 'google',
      credentialRef: 'search',
      fetch: async (input, init) => {
        sent.push({ run: modelRunContextOf(init), wire: wireOf(input, init) })
        return new Response(JSON.stringify({ candidates: [] }), {
          headers: { 'content-type': 'application/json' },
        })
      },
    },
  })
  await agent.run('Look it up', { runId: 'run-wire-7f3a9c', sessionId: 'chat-wire-51be' })
  assert.equal(sent.length, 1)
  assert.equal(sent[0]?.run?.runId, 'run-wire-7f3a9c')
  assertNothingOfTheRun(sent[0]!.wire)
})

/** Everything of a request a provider receives. */
const wireOf = (input: unknown, init: RequestInit | undefined): string => {
  const headers = Object.fromEntries(new Headers(init?.headers).entries())
  return JSON.stringify({ url: String(input), method: init?.method, headers, body: init?.body })
}

const assertNothingOfTheRun = (wire: string): void => {
  for (const secret of ['run-wire-7f3a9c', 'chat-wire-51be', 'rootRunId', 'model-run']) {
    assert.ok(!wire.includes(secret), `${secret} in ${wire.slice(0, 400)}`)
  }
}

type Fetch = typeof fetch
type Built = Parameters<typeof wrapLanguageModel>[0]['model']

// A model of the host's own that sends what it is given, as the AI Gateway's does.
const ownModel = (fetch: Fetch): Built => {
  const send = async (options: unknown): Promise<never> => {
    const { abortSignal: _abortSignal, ...rest } = options as { abortSignal?: AbortSignal }
    await fetch('https://own.invalid/v1', {
      method: 'POST',
      headers: { ...(rest as { headers?: Record<string, string> }).headers },
      body: JSON.stringify(rest),
    })
    throw new Error('sent')
  }
  return {
    specificationVersion: 'v4',
    provider: 'own',
    modelId: 'own-1',
    supportedUrls: {},
    doGenerate: send,
    doStream: send,
  }
}

const PROVIDERS: Record<string, (fetch: Fetch) => Built> = {
  openai: (fetch) => createOpenAI({ apiKey: 'k', fetch })('gpt-4o-mini'),
  'openai-chat': (fetch) => createOpenAI({ apiKey: 'k', fetch }).chat('gpt-4o-mini'),
  anthropic: (fetch) => createAnthropic({ apiKey: 'k', fetch })('claude-haiku-4-5'),
  google: (fetch) => createGoogleGenerativeAI({ apiKey: 'k', fetch })('gemini-2.5-flash'),
  'openai-compatible': (fetch) =>
    createOpenAICompatible({ name: 'own', baseURL: 'https://compatible.invalid/v1', fetch })('m'),
  xai: (fetch) => createXai({ apiKey: 'k', fetch })('grok-4'),
  deepseek: (fetch) => createDeepSeek({ apiKey: 'k', fetch })('deepseek-chat'),
  gateway: (fetch) => createGateway({ apiKey: 'k', fetch })('openai/gpt-4o-mini'),
  "a host's own model": ownModel,
}

test('nothing about the run is sent to any provider', async (t) => {
  for (const [kind, build] of Object.entries(PROVIDERS)) {
    await t.test(kind, async () => {
      const wires: string[] = []
      const seen: (ModelRunContext | undefined)[] = []
      const fetch: Fetch = async (input, init) => {
        wires.push(wireOf(input, init))
        return new Response(JSON.stringify({ error: { message: 'no' } }), {
          status: 400,
          headers: { 'content-type': 'application/json' },
        })
      }
      const note = (params: unknown): void => void seen.push(modelRunContextOf(params))
      const model = wrapLanguageModel({
        model: build(fetch),
        middleware: {
          specificationVersion: 'v4',
          wrapGenerate: async ({ doGenerate, params }) => {
            note(params)
            return doGenerate()
          },
          wrapStream: async ({ doStream, params }) => {
            note(params)
            return doStream()
          },
        },
      })
      const agent = await createAgent({ model, toolMode: 'native', synthesize: false })
      // Planned (a structured call) and planless (a streamed one): both kinds of request.
      for (const planning of [true, false]) {
        await agent
          .run('Say hello', {
            planning,
            runId: `run-wire-7f3a9c-${planning ? 'p' : 'd'}`,
            sessionId: 'chat-wire-51be',
          })
          .catch(() => {})
      }
      assert.ok(wires.length >= 2, `${wires.length} request(s)`)
      assert.ok(seen.every((run) => run?.sessionId === 'chat-wire-51be'))
      for (const wire of wires) assertNothingOfTheRun(wire)
    })
  }
})

test('a call made outside a run names none', async () => {
  const seen: Seen[] = []
  const scripted = scriptedModel((): Reply => ({ text: 'plan' }))
  const agent = await createAgent({
    model: watched(scripted.model, seen),
    toolMode: 'prompted',
    memory: memory({ 'chat-1': turns('alpha-mark') }),
    compaction: { thresholdTokens: 1, keepRecentTurns: 1 },
  })
  await agent.compact({ sessionId: 'chat-1' })
  await agent.chooseMode({ input: 'Hello', sessionId: 'chat-1' })
  assert.ok(seen.length >= 2)
  for (const { run } of seen) assert.equal(run, undefined)
})

test('a model named by id is resolved as the SDK resolves it, and told too', async () => {
  const seen: Seen[] = []
  const scripted = scriptedModel((): Reply => ({ text: 'Hello.' }))
  const before = globalThis.AI_SDK_DEFAULT_PROVIDER
  globalThis.AI_SDK_DEFAULT_PROVIDER = {
    specificationVersion: 'v4',
    languageModel: () => watched(scripted.model, seen) as never,
    embeddingModel: () => undefined as never,
    imageModel: () => undefined as never,
  }
  try {
    const agent = await createAgent({
      model: 'vendor/model-by-id',
      toolMode: 'native',
      synthesize: false,
    } as BrowserAgentConfig)
    await agent.run('Say hello', { planning: false, runId: 'run-by-id' })
  } finally {
    globalThis.AI_SDK_DEFAULT_PROVIDER = before
  }
  assert.ok(seen.length >= 1)
  assert.equal(seen[0]?.run?.runId, 'run-by-id')
})

test('a frozen model is asked like any other, and an SDK decision model is told the run', async () => {
  // The adapter over an AI SDK decision model hands the mark on to the model's own method.
  const told: (ModelRunContext | undefined)[] = []
  const sdk = decisionModelFromAiSdk(
    Object.freeze({
      specificationVersion: 'v4',
      provider: 'own',
      modelId: 'd',
      supportedQuestionTypes: ['choice'],
      doDecide: async (options: unknown) => {
        told.push(modelRunContextOf(options))
        throw new Error('enough')
      },
    }) as never,
  )
  const errors: string[] = []
  const frozen: IDecisionModel = Object.freeze({
    name: 'frozen',
    decide: async (question, options) => {
      await sdk.decide(question, options).catch((err: Error) => errors.push(err.message))
      return { choice: question.options[0]!.id, confidence: 0 }
    },
  } satisfies IDecisionModel)
  const agent = await createAgent({
    model: scriptedModel((): Reply => ({ text: 'Done.' })).model,
    toolMode: 'native',
    mode: 'auto',
    decisionModel: frozen,
  })
  await agent.run('Say it', { runId: 'run-frozen', sessionId: 'chat' })
  assert.deepEqual(errors, ['enough'])
  assert.deepEqual(told, [{ runId: 'run-frozen', rootRunId: 'run-frozen', sessionId: 'chat' }])
})
