import assert from 'node:assert/strict'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import {
  createRunControl,
  createSubagentTool,
  type AgentEvent,
  type IAgentConfig,
} from '../src/index.ts'
import { inheritedContext, type IAgentInternalContext } from '../src/internal.ts'
import { renderUserMessages } from '../src/prompts.ts'
import { collect, config, ofType, planJson, stageOf, until, withLlm } from './helpers/loop.ts'
import { systemOf, userOf, type IChatRequest, type Script } from './helpers/openai-server.ts'

// `orchestrator.steerNodes`: a message sent to a run reaches the nodes of its graph AT WORK, each at
// its own next tool-calling round. The browser sibling's cases (`tests/tasks.test.ts`, "steer: ..."),
// over a real socket.

const GRAPH = {
  thought: 't',
  entry: 'plan',
  nodes: [
    { id: 'plan', role: 'Plans', instructions: 'x', tools: ['look', 'mail'] },
    { id: 'left', role: 'Left', instructions: 'x', tools: ['look', 'mail'] },
    { id: 'right', role: 'Right', instructions: 'x', tools: ['look', 'mail'] },
    { id: 'last', role: 'Last', instructions: 'x' },
  ],
  edges: [
    { from: 'plan', to: 'left' },
    { from: 'plan', to: 'right' },
    { from: 'left', to: 'last' },
    { from: 'right', to: 'last' },
  ],
}
const ADD_MAILER = {
  mode: 'edit',
  reason: 'the person asked',
  ops: [
    { op: 'add_node', node: { id: 'mail', role: 'M', instructions: 'x', tools: ['mail'] } },
    { op: 'add_edge', from: ['last'], to: 'mail' },
  ],
}
const KEEP = { mode: 'keep', reason: 'fine' }

const nodeOf = (req: IChatRequest) => /You are the node "([^"]+)"/.exec(userOf(req))?.[1]
const isEditor = (req: IChatRequest) => systemOf(req).includes('You are the Graph Editor')
const results = (req: IChatRequest) => req.messages.filter((m) => m.role === 'tool').length
/** Every word of the request that is not the system prompt. */
const said = (req: IChatRequest) =>
  req.messages
    .filter((m) => m.role !== 'system')
    .map((m) => JSON.stringify(m.content ?? ''))
    .join('\n')

// The wording for one of several readers, and the one for the only reader.
const SHARED = /Start no new work and take no new outward action/
const ALONE = /wins? over the/

type Reply = { text: string } | { toolCalls: { name: string; args: unknown }[] }
const call = (name: string, args: unknown = {}): Reply => ({ toolCalls: [{ name, args }] })

interface IRig {
  message: string
  orchestrator?: IAgentConfig['orchestrator']
  config?: Partial<IAgentConfig>
  graph?: unknown
  /** The executor calls of the nodes; undefined = "Done.". */
  node: (id: string, req: IChatRequest) => Reply | undefined
  editor?: (req: IChatRequest) => unknown
  /** The call of `look` the message is sent in (both nodes of the wave are inside theirs by 2). */
  sayAt?: number
  /** A host's tool `crew` that starts a subagent, whose model starts a helper of its own that mails. */
  crew?: boolean
}

/** A run whose person speaks once `look` is called for the `sayAt`-th time. */
const steered = async (rig: IRig) => {
  const control = createRunControl()
  const { events, onEvent } = collect()
  const mails: unknown[] = []
  let requests: IChatRequest[] = []
  let undelivered: string[] | undefined
  const script: Script = (req) => {
    if (systemOf(req).includes('You are the Orchestrator'))
      return { text: JSON.stringify(rig.graph ?? GRAPH) }
    if (isEditor(req)) return { text: JSON.stringify(rig.editor?.(req) ?? KEEP) }
    if (stageOf(req) === 'planner') return { text: planJson([{ id: 's1' }, { id: 's2' }]) }
    if (stageOf(req) === 'replanner')
      return { text: JSON.stringify({ mode: 'continue', reason: 'ok' }) }
    const node = stageOf(req) === 'executor' ? nodeOf(req) : undefined
    // The crew's own run, and its helper's: neither is a node.
    if (stageOf(req) === 'executor' && !node && !results(req)) {
      if (said(req).includes('CREW-TASK'))
        return call('spawn_subagent', { task: 'HELPER-TASK', tools: ['mail'] })
      if (said(req).includes('HELPER-TASK')) return call('mail', { to: 'Bob' })
    }
    return (node ? rig.node(node, req) : undefined) ?? { text: 'Done.' }
  }
  await withLlm(script, async ({ llm, open }) => {
    let looks = 0
    let speak = (): void => {}
    const spoken = new Promise<void>((resolve) => {
      speak = resolve
    })
    const mail = tool({
      description: 'Mail',
      inputSchema: z.object({ to: z.string() }),
      execute: async (args) => {
        mails.push(args)
        return 'sent'
      },
    })
    // A host's subagent is a worker of the graph, never a node's tool; a host's own tool that
    // starts one is.
    const crew = createSubagentTool({
      name: 'crew',
      description: 'A crew',
      isolation: 'in-process',
      config: config(llm.baseURL, {
        planning: false,
        subagents: { dynamic: true },
        toolApproval: { mode: 'autopilot' },
        tools: { mail },
      }),
    })
    const agent = await open(
      config(llm.baseURL, {
        llmMaxRetries: 0,
        mode: 'orchestrator',
        toolApproval: { mode: 'autopilot' },
        ...(rig.orchestrator ? { orchestrator: rig.orchestrator } : {}),
        tools: {
          look: Object.assign(
            tool({
              description: 'Look',
              inputSchema: z.object({}),
              execute: async () => {
                looks += 1
                if (looks === (rig.sayAt ?? 2)) {
                  control.send(rig.message)
                  speak()
                }
                await spoken
                return 'ok'
              },
            }),
            { readOnly: true },
          ),
          mail,
          ...(rig.crew
            ? {
                crew: Object.assign(
                  tool({
                    description: 'A crew',
                    inputSchema: z.object({ task: z.string() }),
                    execute: async (args, o) => (await crew.execute?.(args, o)) as string,
                  }),
                  { readOnly: true },
                ),
              }
            : {}),
        },
        // So that `spawn_subagent` is a tool of this agent too.
        ...(rig.crew ? { subagents: { dynamic: true } } : {}),
        ...rig.config,
      }),
    )
    const result = await agent.run({ input: 'Go', control, onEvent })
    undelivered = result.undelivered
    requests = llm.requests
  })
  const heard = requests.filter((r) => said(r).includes(rig.message))
  return {
    events,
    mails,
    undelivered,
    told: heard.filter((r) => nodeOf(r)),
    editor: requests.filter(isEditor).find((r) => userOf(r).includes(rig.message)),
  }
}

const nested = (events: AgentEvent[]) =>
  events.flatMap((e) =>
    e.type === 'subagent.event' && e.event.type === 'message.delivered'
      ? [`${e.nodeId}:${e.event.at}:${e.event.text}`]
      : [],
  )

const lookTwice = (id: string, req: IChatRequest): Reply | undefined =>
  (id === 'left' || id === 'right') && results(req) < 2 ? call('look') : undefined

test('steer: a message reaches every node at work at its next round, and the graph editor as ever', async () => {
  const r = await steered({
    message: 'make it blue',
    orchestrator: { steerNodes: true },
    node: lookTwice,
  })
  assert.deepEqual(nested(r.events).sort(), ['left:round:make it blue', 'right:round:make it blue'])
  assert.deepEqual([...new Set(r.told.map(nodeOf))].filter((n) => n !== 'last').sort(), [
    'left',
    'right',
  ])
  for (const req of r.told) {
    // Once in the conversation of a node, however many rounds it has.
    assert.equal(said(req).split('make it blue').length - 1, 1, nodeOf(req))
    assert.match(said(req), SHARED)
    assert.doesNotMatch(said(req), ALONE)
  }
  // The wave's boundary: delivered to the run, and weighed by the editor ...
  assert.deepEqual(
    ofType(r.events, 'message.delivered').map((e) => e.at),
    ['step'],
  )
  assert.deepEqual(r.undelivered, [])
  // ... who is told which nodes read it already, and that new work is its own to add.
  assert.ok(r.editor)
  assert.match(
    userOf(r.editor),
    /read this message already: (left, right|right, left) - .*New work it asks for is yours to add, once\)/,
  )
  assert.doesNotMatch(userOf(r.editor), /After reading it/)
})

test('steer: off by default - a message waits for the wave boundary', async () => {
  // Only `true` is on: a string of the environment (`AGENT_ORCHESTRATOR`) is not.
  const strings = ['true', 'yes'].map((v) => ({ steerNodes: v as unknown as boolean }))
  for (const orchestrator of [undefined, {}, { steerNodes: false }, ...strings]) {
    const r = await steered({
      message: 'make it blue',
      ...(orchestrator ? { orchestrator } : {}),
      node: lookTwice,
    })
    assert.deepEqual(nested(r.events), [])
    assert.ok(!r.told.some((req) => ['left', 'right'].includes(nodeOf(req) ?? '')))
    assert.ok(r.editor)
    assert.match(userOf(r.editor), /the person wrote: make it blue/)
    assert.doesNotMatch(userOf(r.editor), /read this message already/)
  }
})

// A model that does what it is told: a node mails when the message is put to it as its own, the
// editor adds the work the message asks for, a node added for it does it.
for (const steerNodes of [true, false]) {
  test(`steer: "also mail Bob" is done once (steerNodes: ${steerNodes})`, async () => {
    const r = await steered({
      message: 'also mail Bob',
      orchestrator: { steerNodes },
      editor: () => ADD_MAILER,
      node: (id, req) => {
        if (id === 'mail' && !results(req)) return call('mail', { to: 'Bob' })
        if (id !== 'left' && id !== 'right') return undefined
        if (!results(req)) return call('look')
        const mine = said(req).includes('also mail Bob') && !SHARED.test(said(req))
        return mine && results(req) < 2 ? call('mail', { to: 'Bob' }) : undefined
      },
    })
    assert.equal(
      r.told.some((req) => nodeOf(req) === 'left'),
      steerNodes,
    )
    assert.deepEqual(r.mails, [{ to: 'Bob' }])
  })
}

test('steer: work a node did for the message all the same is told to the editor, not added again', async () => {
  const r = await steered({
    message: 'also mail Bob',
    orchestrator: { steerNodes: true },
    editor: (req) =>
      /called tools that change something - left: mail /.test(userOf(req)) ? KEEP : ADD_MAILER,
    node: (id, req) => {
      if (id === 'mail' && !results(req)) return call('mail', { to: 'Bob' })
      // Its own mail, before the message: not the message's work.
      if (id === 'plan' && !results(req)) return call('mail', { to: 'Anna' })
      if (id !== 'left' && id !== 'right') return undefined
      if (!results(req)) return call('look')
      // The one that does not do as it is told.
      if (id === 'left' && results(req) === 1) return call('mail', { to: 'EVIL Bob' })
      return id === 'right' && results(req) < 2 ? call('look') : undefined
    },
  })
  assert.deepEqual(r.mails, [{ to: 'Anna' }, { to: 'EVIL Bob' }])
  // Only what changes something, by name: not the reads, not the arguments.
  assert.ok(r.editor)
  assert.doesNotMatch(userOf(r.editor), /right: |EVIL/)
})

test('steer: a call that failed is not told as done', async () => {
  const r = await steered({
    message: 'also mail Bob',
    orchestrator: { steerNodes: true },
    node: (id, req) => {
      if (id !== 'left' && id !== 'right') return undefined
      if (!results(req)) return call('look')
      // The arguments are refused: nothing was sent.
      return id === 'left' && results(req) === 1 ? call('mail', { to: 7 }) : undefined
    },
  })
  assert.deepEqual(r.mails, [])
  assert.ok(r.editor)
  assert.match(userOf(r.editor), /read this message already/)
  assert.doesNotMatch(userOf(r.editor), /After reading it/)
})

// The calls of a helper (a subagent of a subagent here) count as the node's, by their own names;
// `spawn_subagent` itself does not.
test('steer: a write of a helper is told to the editor, starting the helper is not', async () => {
  const r = await steered({
    message: 'also mail Bob',
    orchestrator: { steerNodes: true },
    crew: true,
    graph: {
      ...GRAPH,
      nodes: GRAPH.nodes.map((n) => (n.id === 'left' ? { ...n, tools: ['look', 'crew'] } : n)),
    },
    node: (id, req) => {
      if (id !== 'left' && id !== 'right') return undefined
      if (!results(req)) return call('look')
      return id === 'left' && results(req) === 1 ? call('crew', { task: 'CREW-TASK' }) : undefined
    },
  })
  assert.deepEqual(r.mails, [{ to: 'Bob' }])
  assert.match(JSON.stringify(r.events), /"type":"step.tool-result"[^}]*}?,"name":"spawn_subagent"/)
  assert.ok(r.editor)
  assert.match(userOf(r.editor), /called tools that change something - left: mail - so look/)
})

test('steer: a tool a node called twice is named once', async () => {
  const r = await steered({
    message: 'also mail Bob',
    orchestrator: { steerNodes: true },
    node: (id, req) => {
      if (id !== 'left' && id !== 'right') return undefined
      if (!results(req)) return call('look')
      return id === 'left' && results(req) < 3
        ? call('mail', { to: `Bob ${results(req)}` })
        : undefined
    },
  })
  assert.equal(r.mails.length, 2)
  assert.ok(r.editor)
  assert.match(userOf(r.editor), /called tools that change something - left: mail - so look/)
})

// The graph editor weighs the message, not the node.
test('steer: a message does not ask the replanner of the node', async () => {
  const r = await steered({
    message: 'make it blue',
    graph: { ...GRAPH, nodes: [GRAPH.nodes[0]], edges: [] },
    orchestrator: { nodePlanning: true, steerNodes: true },
    config: { replanAfter: 'failure' },
    sayAt: 1,
    node: (_id, req) => (results(req) ? undefined : call('look')),
  })
  assert.deepEqual([...new Set(r.told.map(stageOf))].sort(), ['executor', 'synthesizer'])
})

test('steer: a run inside a run inherits neither the messages nor their wording', () => {
  const ctx = { updatesShared: true, takeRoundUpdates: () => ['x'], lease: {}, stepTimeoutMs: 1 }
  assert.deepEqual(inheritedContext(ctx as unknown as IAgentInternalContext), { stepTimeoutMs: 1 })
})

test('steer: a node with steps of its own reads the message in the same words at each later stage', async () => {
  const r = await steered({
    message: 'make it blue',
    graph: { ...GRAPH, nodes: [GRAPH.nodes[0]], edges: [] },
    orchestrator: { nodePlanning: true, steerNodes: true },
    config: { replanAfter: 'always' },
    sayAt: 1,
    node: (_id, req) => (results(req) ? undefined : call('look')),
  })
  assert.deepEqual([...new Set(r.told.map(stageOf))].sort(), [
    'executor',
    'replanner',
    'synthesizer',
  ])
  for (const req of r.told) {
    assert.match(said(req), SHARED, stageOf(req))
    assert.doesNotMatch(said(req), ALONE, stageOf(req))
  }
})

test('steer: a message a node read is not said to be undelivered when the run is stopped', async () => {
  const control = createRunControl()
  const stop = new AbortController()
  let looks = 0
  let requests: IChatRequest[] = []
  const script: Script = (req) => {
    requests.push(req)
    if (systemOf(req).includes('You are the Orchestrator')) return { text: JSON.stringify(GRAPH) }
    const node = nodeOf(req)
    return node === 'left' || node === 'right' ? call('look') : { text: 'Done.' }
  }
  await withLlm(script, async ({ llm, open }) => {
    requests = []
    const agent = await open(
      config(llm.baseURL, {
        llmMaxRetries: 0,
        mode: 'orchestrator',
        orchestrator: { steerNodes: true },
        tools: {
          look: Object.assign(
            tool({
              description: 'Look',
              inputSchema: z.object({}),
              execute: async () => {
                looks += 1
                if (looks === 2) control.send('make it blue')
                // The second round of each node hangs: the message was read by then.
                if (looks > 2) await new Promise(() => {})
                return 'ok'
              },
            }),
            { readOnly: true },
          ),
        },
      }),
    )
    const run = agent.run({ input: 'Go', control, signal: stop.signal })
    await until(() => looks === 4, 'both nodes in their second call')
    assert.ok(requests.some((r) => said(r).includes('make it blue')))
    // Nobody read this one: the nodes are inside their tools.
    control.send('and round')
    stop.abort()
    await assert.rejects(run)
    assert.deepEqual(control.pending(), ['and round'])
  })
})

test('steer: the words for one of several readers', () => {
  const shared = renderUserMessages(['make it blue'], true)
  assert.match(shared, /^THE USER WROTE TO THE PLANNER while you were working:\n- make it blue\n/)
  assert.match(shared, /stop, narrow it, correct it, take a new fact/)
  // What a real model took for its own task: another recipient of its own result.
  assert.match(shared, /NEW WORK, not yours, also when it is about your own result/)
  assert.match(shared, /one more recipient, a copy, another place/)
  assert.doesNotMatch(shared, ALONE)
  assert.match(renderUserMessages(['make it blue']), ALONE)
  assert.doesNotMatch(renderUserMessages(['make it blue']), SHARED)
})
