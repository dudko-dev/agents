import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { test } from 'node:test'
import {
  createPipeline,
  nodeResolver,
  pickPipelineRoute,
  preparePipeline,
  runPipelineGraph,
  type AgentEvent,
  type IAgentConfig,
  type IDecisionModel,
  type PipelineDefinition,
} from '../src/index.ts'
import {
  startLocalOpenAI,
  systemOf,
  userOf,
  type IChatRequest,
  type IScriptedReply,
} from './helpers/openai-server.ts'

// The adapter: pipeline nodes run by the real createAgent against the scripted OpenAI-compatible
// endpoint (see integration.test.ts). The graph engine itself is covered in pipeline.test.ts.

const here = (path: string): URL => new URL(path, import.meta.url)

test('pipeline: the engine is the same file in both packages, and so are its tests', (t) => {
  const sibling = here('../../agent-web/src/pipeline/engine.ts')
  if (!existsSync(sibling)) return t.skip('the browser sibling is not in this checkout')
  assert.equal(
    readFileSync(here('../src/pipeline-engine.ts'), 'utf8'),
    readFileSync(sibling, 'utf8'),
    'src/pipeline-engine.ts and agent-web/src/pipeline/engine.ts are a deliberate copy: change both',
  )
  // The tests differ only in where they import the package from.
  const body = (source: string): string => source.slice(source.indexOf('// The graph engine'))
  assert.equal(
    body(readFileSync(here('./pipeline.test.ts'), 'utf8')),
    body(readFileSync(here('../../agent-web/tests/pipeline.test.ts'), 'utf8')),
    'tests/pipeline.test.ts is the same in both packages below its imports',
  )
})

test('pipeline: the determinism test is the same in both packages', (t) => {
  const sibling = here('../../agent-web/tests/pipeline-determinism.test.ts')
  if (!existsSync(sibling)) return t.skip('the browser sibling is not in this checkout')
  // They differ only in where they import the package from and where the engine is.
  const body = (source: string): string =>
    source.slice(source.indexOf('// The determinism contract'))
  assert.equal(
    body(readFileSync(here('./pipeline-determinism.test.ts'), 'utf8')),
    body(readFileSync(sibling, 'utf8')),
    'tests/pipeline-determinism.test.ts is the same in both packages below its engine path',
  )
})

const definition: PipelineDefinition = {
  version: 1,
  name: 'review',
  entry: 'reviewer',
  nodes: [
    {
      id: 'reviewer',
      name: 'Reviewer',
      instructions: 'ROLE-REVIEWER: judge the text.',
      routes: [{ label: 'approve', description: 'good to publish' }, { label: 'revise' }],
    },
    { id: 'publisher', instructions: 'ROLE-PUBLISHER: publish the text.' },
    { id: 'writer', instructions: 'ROLE-WRITER: rewrite the text.' },
  ],
  edges: [
    { id: 'ok', from: 'reviewer', to: 'publisher', when: { kind: 'route', label: 'approve' } },
    { id: 'redo', from: 'reviewer', to: 'writer', when: { kind: 'route', label: 'revise' } },
  ],
}

const roleOf = (req: IChatRequest): string =>
  /ROLE-(\w+)/.exec(systemOf(req))?.[1].toLowerCase() ?? 'none'

// One scripted answer per stage, per node (the node's instructions are in its system prompt).
const script =
  (route: string, delayMs = 0) =>
  (req: IChatRequest): IScriptedReply => {
    const system = systemOf(req)
    if (system.includes('You are the Router')) return { text: JSON.stringify({ route }) }
    const role = roleOf(req)
    if (system.includes('You are the Planner')) {
      return {
        delayMs,
        text: JSON.stringify({
          thought: 'One step.',
          steps: [{ id: 's1', description: `Do the ${role} work`, expectedOutcome: 'Done' }],
        }),
      }
    }
    if (system.includes('You are the Synthesizer')) return { text: `${role} says done` }
    return { text: `${role} worked` }
  }

const baseConfig = (baseURL: string): IAgentConfig => ({
  clientName: 'pipeline-test',
  providerType: 'openai-compatible',
  baseURL,
  apiKey: 'not-a-real-key',
  model: 'scripted',
  mcpServers: {},
  maxIterations: 3,
  maxStepsPerTask: 4,
  logLevel: 'none',
})

test('pipeline: two agents and a routed edge, through the real createAgent', async () => {
  const llm = await startLocalOpenAI(script('approve'))
  const pipeline = createPipeline(definition, {
    resolveNode: nodeResolver({ base: baseConfig(llm.baseURL) }),
  })
  try {
    const events: AgentEvent[] = []
    const result = await pipeline.run({ input: 'Check my text', onEvent: (e) => events.push(e) })

    assert.equal(result.text, 'publisher says done')
    assert.equal(result.runs, 2)
    assert.deepEqual(result.outputs.reviewer, [
      { visit: 1, text: 'reviewer says done', route: 'approve' },
    ])
    assert.equal(result.outputs.writer, undefined, 'the other route was not taken')

    // The route was picked by a call of its own, which saw the labels and the node's answer.
    const routerCalls = llm.requests.filter((r) => systemOf(r).includes('You are the Router'))
    assert.equal(routerCalls.length, 1, 'one route call: only the reviewer has routes')
    const routerPrompt = userOf(routerCalls[0])
    assert.match(routerPrompt, /- approve: good to publish/)
    assert.match(routerPrompt, /- revise/)
    assert.match(routerPrompt, /reviewer says done/)

    // The publisher was told the request and the reviewer's output, under its name.
    const publisherPlan = llm.requests.find(
      (r) => roleOf(r) === 'publisher' && systemOf(r).includes('You are the Planner'),
    )
    assert.ok(publisherPlan)
    assert.match(userOf(publisherPlan), /Check my text/)
    assert.match(userOf(publisherPlan), /Output of \\?"Reviewer\\?":\s*(\\n)?reviewer says done/)

    // Usage: every call of both agents, and the route call (10 in / 5 out each).
    assert.equal(result.usage.totalTokens, llm.requests.length * 15)

    // Events: the pipeline's own, and the agents' tagged with the node.
    const types = events.map((e) => e.type)
    assert.equal(types[0], 'pipeline.started')
    assert.equal(types.at(-1), 'pipeline.finished')
    assert.deepEqual(
      events.filter((e) => e.type === 'pipeline.edge'),
      [
        {
          type: 'pipeline.edge',
          from: 'reviewer',
          to: 'publisher',
          edgeId: 'ok',
          visit: 1,
          fired: true,
        },
        {
          type: 'pipeline.edge',
          from: 'reviewer',
          to: 'writer',
          edgeId: 'redo',
          visit: 1,
          fired: false,
        },
      ],
    )
    const inner = events.filter((e) => !e.type.startsWith('pipeline.'))
    assert.ok(inner.length > 0, 'the agents events were forwarded')
    assert.ok(
      inner.every((e) => (e.nodeId === 'reviewer' || e.nodeId === 'publisher') && e.visit === 1),
      'every forwarded event names its node and visit',
    )
    assert.ok(
      inner.every((e) => typeof e.runId === 'string'),
      'and keeps its runId',
    )
    const finals = events.filter((e) => e.type === 'final')
    assert.deepEqual(
      finals.map((e) => e.nodeId),
      ['reviewer', 'publisher'],
    )
    const finished = events.find((e) => e.type === 'pipeline.node.finished')
    assert.ok(finished?.type === 'pipeline.node.finished')
    assert.equal(finished.route, 'approve')
  } finally {
    await pipeline.close()
    await llm.close()
  }
})

// A reviewer on its last visit, whose "revise" leads only to a writer with no visit left: the node
// and its route call are both told (a real run on Haiku stopped at the cap because neither was).
test('pipeline: the node and its route call are told the last visit and the closed routes', async () => {
  let routed = 0
  const llm = await startLocalOpenAI((req) =>
    systemOf(req).includes('You are the Router')
      ? { text: JSON.stringify({ route: routed++ === 0 ? 'revise' : 'approve' }) }
      : script('')(req),
  )
  const loop: PipelineDefinition = {
    ...definition,
    entry: 'writer',
    edges: [...definition.edges, { id: 'back', from: 'writer', to: 'reviewer' }],
    limits: { maxNodeVisits: 2 },
  }
  const pipeline = createPipeline(loop, {
    resolveNode: nodeResolver({ base: baseConfig(llm.baseURL) }),
  })
  try {
    const result = await pipeline.run({ input: 'Check my text' })
    assert.equal(result.text, 'publisher says done')
    const routes = llm.requests.filter((r) => systemOf(r).includes('You are the Router'))
    assert.equal(routes.length, 2)
    assert.doesNotMatch(userOf(routes[0]), /Closed routes|LAST visit/)
    assert.match(userOf(routes[1]), /visit 2 of this step, of at most 2: its LAST visit/)
    assert.match(userOf(routes[1]), /Closed routes - [^\n]*"revise" \(to writer\)/)
    const plans = llm.requests.filter(
      (r) => roleOf(r) === 'reviewer' && systemOf(r).includes('You are the Planner'),
    )
    assert.match(userOf(plans[1]), /"revise" \(to writer\)/)
  } finally {
    await pipeline.close()
    await llm.close()
  }
})

test('pipeline: an answer that is not a label is no route', async () => {
  const llm = await startLocalOpenAI(script('ship-it'))
  const pipeline = createPipeline(definition, {
    resolveNode: nodeResolver({ base: { ...baseConfig(llm.baseURL), llmMaxRetries: 0 } }),
  })
  try {
    const result = await pipeline.run({ input: 'Check my text' })
    assert.equal(result.runs, 1, 'no route edge fired')
    assert.deepEqual(result.outputs.reviewer, [{ visit: 1, text: 'reviewer says done' }])
    assert.equal(result.text, 'reviewer says done')
  } finally {
    await pipeline.close()
    await llm.close()
  }
})

test("pipeline: the router's reason for its route reaches the result and the event", async () => {
  const reasoned = (req: IChatRequest): IScriptedReply =>
    systemOf(req).includes('You are the Router')
      ? { text: JSON.stringify({ route: 'approve', reason: 'Every note was addressed.' }) }
      : script('approve')(req)
  const llm = await startLocalOpenAI(reasoned)
  const pipeline = createPipeline(definition, {
    resolveNode: nodeResolver({ base: baseConfig(llm.baseURL) }),
  })
  try {
    const events: AgentEvent[] = []
    const result = await pipeline.run({ input: 'Check my text', onEvent: (e) => events.push(e) })
    assert.deepEqual(result.outputs.reviewer, [
      {
        visit: 1,
        text: 'reviewer says done',
        route: 'approve',
        reason: 'Every note was addressed.',
      },
    ])
    const finished = events.find(
      (e) => e.type === 'pipeline.node.finished' && e.nodeId === 'reviewer',
    ) as { reason?: string } | undefined
    assert.equal(finished?.reason, 'Every note was addressed.')
    // The route call asked for one: the schema it sent has the field.
    const router = llm.requests.find((r) => systemOf(r).includes('You are the Router'))
    assert.match(JSON.stringify(router), /reason/)
  } finally {
    await pipeline.close()
    await llm.close()
  }
})

test('pipeline: an aborted signal rejects with an AbortError, as agent.run does', async () => {
  const llm = await startLocalOpenAI(script('approve', 300))
  const pipeline = createPipeline(definition, {
    resolveNode: nodeResolver({ base: baseConfig(llm.baseURL) }),
  })
  try {
    const events: AgentEvent[] = []
    const controller = new AbortController()
    setTimeout(() => controller.abort(), 50)
    await assert.rejects(
      pipeline.run({
        input: 'Check my text',
        signal: controller.signal,
        onEvent: (e) => events.push(e),
      }),
      { name: 'AbortError' },
    )
    assert.deepEqual(events.at(-1), { type: 'pipeline.finished', stoppedBy: 'aborted', runs: 1 })
    assert.ok(!events.some((e) => e.type === 'pipeline.node.failed'), 'an abort is not a failure')

    // Aborted before it starts: nothing runs.
    await assert.rejects(pipeline.run({ input: 'x', signal: AbortSignal.abort() }), {
      name: 'AbortError',
    })
  } finally {
    await pipeline.close()
    await llm.close()
  }
})

test('pipeline: a signal aborts a runNode pipeline too', async () => {
  const pipeline = createPipeline(
    { version: 1, entry: 'a', nodes: [{ id: 'a' }, { id: 'b' }], edges: [{ from: 'a', to: 'b' }] },
    // The node answers only when the test lets it - after the run has ended.
    {
      runNode: () => {
        controller.abort()
        return held.then(() => {
          answered = true
          return { text: 'late' }
        })
      },
    },
  )
  const controller = new AbortController()
  let answered = false
  let release!: () => void
  const held = new Promise<void>((resolve) => (release = resolve))
  // A run that waited for the node would get its answer only from this, long after - and fail
  // the check below rather than hang the suite.
  const fallback = setTimeout(() => release(), 30_000)
  await assert.rejects(pipeline.run({ input: 'x', signal: controller.signal }), {
    name: 'AbortError',
  })
  assert.equal(answered, false, 'the run did not wait for the node')
  clearTimeout(fallback)
  release()
})

test('nodeResolver: names become config, an unknown name fails the node clearly', async () => {
  const base = { ...baseConfig('http://127.0.0.1:1/v1'), planner: { model: 'base-planner' } }
  const skill = { name: 'tone', description: 'House tone', content: 'Be brief.' }
  const tool = { description: 'noop', inputSchema: { type: 'object' } }
  const resolve = nodeResolver({
    base,
    models: { fast: { model: 'small', baseURL: 'http://127.0.0.1:2/v1' } },
    skills: { tone: skill },
    tools: { files: { read_file: tool as never } },
    mcpServers: { docs: { url: 'http://127.0.0.1:3/mcp' } },
    configure: (config, node) => ({
      ...config,
      maxIterations: typeof node.settings?.maxIterations === 'number' ? 1 : config.maxIterations,
    }),
  })

  const plain = await resolve({ id: 'plain', settings: { toolApproval: { mode: 'autopilot' } } })
  assert.equal(plain.model, 'scripted')
  assert.deepEqual(plain.planner, { model: 'base-planner' })
  assert.equal(plain.toolApproval, undefined, 'settings are never applied by themselves')

  const full = await resolve({
    id: 'full',
    model: 'fast',
    skills: ['tone'],
    tools: ['files'],
    mcpServers: ['docs'],
    settings: { maxIterations: 1 },
  })
  assert.equal(full.model, 'small')
  assert.equal(full.baseURL, 'http://127.0.0.1:2/v1')
  assert.equal(full.planner, undefined, "the base's planner override belonged to the base model")
  assert.deepEqual(full.skills, [skill])
  assert.deepEqual(Object.keys(full.tools ?? {}), ['read_file'])
  assert.deepEqual(full.mcpServers, { docs: { url: 'http://127.0.0.1:3/mcp' } })
  assert.equal(full.maxIterations, 1, 'configure read node.settings')
  assert.deepEqual(base.mcpServers, {}, 'the base is not mutated')

  await assert.rejects(
    async () => resolve({ id: 'n1', model: 'huge' }),
    /node "n1": unknown model "huge" \(registered: fast\)/,
  )
  await assert.rejects(async () => resolve({ id: 'n2', skills: ['nope'] }), /unknown skill "nope"/)
  await assert.rejects(async () => resolve({ id: 'n3', tools: ['shell'] }), /unknown tool group/)
  await assert.rejects(
    async () => resolve({ id: 'n4', mcpServers: ['constructor'] }),
    /unknown MCP server "constructor"/,
  )
  await assert.rejects(
    async () => nodeResolver({ base })({ id: 'n5', model: 'x' }),
    /registered: none/,
  )
})

test('pipeline: a node whose name is not registered fails the run', async () => {
  const pipeline = createPipeline(
    { version: 1, entry: 'a', nodes: [{ id: 'a', model: 'secret-model' }], edges: [] },
    { resolveNode: nodeResolver({ base: baseConfig('http://127.0.0.1:1/v1') }) },
  )
  await assert.rejects(pipeline.run({ input: 'x' }), /node "a" failed.*unknown model/)
})

// ── the route call on its own (a host that runs the graph itself) ────────────

const reviewer = definition.nodes[0]

test('pickPipelineRoute: picks a label with the node planner model, as createPipeline does', async () => {
  const llm = await startLocalOpenAI(script('revise'))
  try {
    const picked = await pickPipelineRoute(reviewer, 'The draft needs a second pass.', {
      config: baseConfig(llm.baseURL),
    })
    assert.equal(picked.route, 'revise')
    assert.equal(picked.usage.totalTokens, 15, 'one call, 10 in / 5 out')
    assert.equal(llm.requests.length, 1)
    assert.match(systemOf(llm.requests[0]), /You are the Router/)
    assert.match(userOf(llm.requests[0]), /- approve: good to publish/)
    assert.match(userOf(llm.requests[0]), /The draft needs a second pass/)
  } finally {
    await llm.close()
  }
})

test('pickPipelineRoute: an answer that is not a label is no route; no routes, no call', async () => {
  const llm = await startLocalOpenAI(script('ship-it'))
  try {
    const config = { ...baseConfig(llm.baseURL), llmMaxRetries: 0 }
    const none = await pickPipelineRoute(reviewer, 'x', { config })
    assert.equal(none.route, undefined)
    assert.equal(none.usage.totalTokens, 15, 'the failed attempt still counts')

    const free = await pickPipelineRoute({ id: 'plain' }, 'x', { config })
    assert.equal(free.route, undefined)
    assert.equal(free.usage.totalTokens, 0)
    assert.equal(llm.requests.length, 1, 'a node without routes made no call')

    await assert.rejects(
      pickPipelineRoute(reviewer, 'x', { config, signal: AbortSignal.abort() }),
      {
        name: 'AbortError',
      },
    )
  } finally {
    await llm.close()
  }
})

test('pickPipelineRoute: a route call cut off at the default cap while the model reasoned is repeated without it', async () => {
  let calls = 0
  const llm = await startLocalOpenAI((): IScriptedReply => {
    calls += 1
    return calls === 1
      ? { text: '', cutOff: true, usage: { completion: 1000, reasoning: 1000 } }
      : { text: JSON.stringify({ route: 'revise' }) }
  })
  try {
    // llmMaxRetries: 0 - the repeat is the cap rule's own (call-options.ts), not a retry.
    const config = { ...baseConfig(llm.baseURL), llmMaxRetries: 0 }
    const picked = await pickPipelineRoute(reviewer, 'Needs work.', { config })
    assert.equal(picked.route, 'revise')
    assert.deepEqual(
      llm.requests.map((r) => r.max_tokens ?? r.max_completion_tokens),
      [1000, undefined],
    )
    assert.equal(picked.usage.reasoningTokens, 1000, 'the cut attempt is counted')
  } finally {
    await llm.close()
  }
})

test('pickPipelineRoute: a confident decision model answers first; an unsure one hands over', async () => {
  const llm = await startLocalOpenAI(script('revise'))
  try {
    const events: AgentEvent[] = []
    const sure: IDecisionModel = { decide: async () => ({ choice: 'approve', confidence: 0.95 }) }
    const quick = await pickPipelineRoute(reviewer, 'Ready.', {
      config: { ...baseConfig(llm.baseURL), decisionModel: sure },
      onEvent: (e) => events.push(e),
    })
    assert.equal(quick.route, 'approve')
    assert.equal(llm.requests.length, 0, 'no route call')
    assert.deepEqual(
      events.map((e) => e.type),
      ['usage', 'decision'],
    )

    const unsure: IDecisionModel = { decide: async () => ({ choice: 'approve', confidence: 0.3 }) }
    const slow = await pickPipelineRoute(reviewer, 'Ready?', {
      config: { ...baseConfig(llm.baseURL), decisionModel: unsure },
      onEvent: () => {
        throw new Error('a handler that throws changes nothing')
      },
    })
    assert.equal(slow.route, 'revise', "the route call's answer")
    assert.equal(llm.requests.length, 1)
    assert.equal(slow.usage.decisionCalls, 1, 'both are counted')
    assert.equal(slow.usage.totalTokens, 15)
  } finally {
    await llm.close()
  }
})

test('runPipelineGraph + pickPipelineRoute: a host runs the nodes itself and routes like createPipeline', async () => {
  const llm = await startLocalOpenAI(script('approve'))
  try {
    const config = baseConfig(llm.baseURL)
    const ran: string[] = []
    const result = await runPipelineGraph<AgentEvent>(
      preparePipeline(definition),
      async (node, input, ctx) => {
        // The node "runs elsewhere" (a job, a worker): here, a fixed answer.
        ran.push(`${node.id}#${input.visit}`)
        const text = `${node.id} answered`
        if (!node.routes?.length) return { text }
        const { route, usage } = await pickPipelineRoute(node, text, {
          config,
          signal: ctx.signal,
          onEvent: ctx.emit,
        })
        return { text, usage, ...(route ? { route } : {}) }
      },
      { input: 'Check my text' },
    )
    assert.deepEqual(ran, ['reviewer#1', 'publisher#1'])
    assert.deepEqual(result.outputs.reviewer, [
      { visit: 1, text: 'reviewer answered', route: 'approve' },
    ])
    assert.equal(result.text, 'publisher answered')
    assert.equal(result.usage.totalTokens, 15, 'the route call is the only model call')
  } finally {
    await llm.close()
  }
})

// The check after a node answered (`checkNode`, the browser sibling's names and rules): the claim
// held against what the host can see, the node asked again with what is missing, and - still not
// done - the facts under its output, where the route call reads them.
test('pipeline: checkNode asks a node again with what is missing, then notes what is still missing', async () => {
  const llm = await startLocalOpenAI((req) => {
    const system = systemOf(req)
    if (system.includes('You are the Router')) {
      return {
        text: JSON.stringify({ route: userOf(req).includes('NOT done') ? 'revise' : 'approve' }),
      }
    }
    if (system.includes('You are the Planner')) {
      return {
        text: JSON.stringify({
          thought: 'One step.',
          steps: [{ id: 's1', description: 'Do the work', expectedOutcome: 'Done' }],
        }),
      }
    }
    if (system.includes('You are the Synthesizer'))
      return { text: 'Both files written and verified.' }
    return { text: 'Wrote the page.' }
  })
  const reviewerOnly: PipelineDefinition = {
    version: 1,
    entry: 'reviewer',
    nodes: [definition.nodes[0]],
    edges: [],
  }
  try {
    for (const [doneAt, expectNote] of [
      [2, false],
      [Infinity, true],
    ] as const) {
      const seen: { attempt: number; text: string }[] = []
      const pipeline = createPipeline(reviewerOnly, {
        resolveNode: nodeResolver({ base: baseConfig(llm.baseURL) }),
        checkNode: (_node, answer) => {
          seen.push({ attempt: answer.attempt, text: answer.text })
          return answer.attempt >= doneAt ? [] : ['"/site/index.html" is not in the workspace']
        },
      })
      const events: AgentEvent[] = []
      const before = llm.requests.length
      const result = await pipeline.run({ input: 'Build it', onEvent: (e) => events.push(e) })
      await pipeline.close()
      const checked = events.filter((e) => e.type === 'pipeline.node.checked')
      assert.deepEqual(
        checked.map((e) => (e.type === 'pipeline.node.checked' ? [e.attempt, e.retrying] : [])),
        expectNote
          ? [
              [1, true],
              [2, false],
            ]
          : [[1, true]],
      )
      assert.deepEqual(
        seen.map((s) => s.attempt),
        expectNote ? [1, 2] : [1, 2],
      )
      // The second run of the agent was told what is missing.
      const asked = llm.requests
        .slice(before)
        .filter((r) => systemOf(r).includes('You are the Planner') && /CHECKED/.test(userOf(r)))
      assert.equal(asked.length, 1)
      assert.match(userOf(asked[0]), /site\/index\.html\\?" is not in the workspace/)
      const out = result.outputs.reviewer[0]
      if (expectNote) {
        assert.match(
          out.text,
          /^Both files written and verified\.\n\n\[Checked after this step - NOT done/,
        )
        assert.equal(out.route, 'revise', 'the route call read the facts')
      } else {
        assert.equal(out.text, 'Both files written and verified.')
        assert.equal(out.route, 'approve')
      }
    }
  } finally {
    await llm.close()
  }
})
