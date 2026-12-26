// planning: false - a run without a planner: no plan call, ONE step that is the whole goal, with
// every tool, whose reply is the answer. The proof of which stages ran is the scripted model's
// call log, not the final text.
import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import { startLocalMcpServer } from '@dudko.dev/test-servers'
import {
  createAgent,
  createRunControl,
  defineTool,
  MemoryRunStore,
  MemoryStore,
  type AgentEvent,
  type BrowserAgentConfig,
} from '../dist/index.js'
import { connectMcpHttp } from '../dist/mcp.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

const collect = () => {
  const events: AgentEvent[] = []
  return { events, onEvent: (e: AgentEvent) => void events.push(e) }
}
const stages = (calls: CallInfo[]): string[] => calls.map(stageOf)

const lookup = (onCall?: () => void) =>
  defineTool({
    description: 'Look something up',
    inputSchema: z.object({ q: z.string().optional() }),
    execute: async () => {
      onCall?.()
      return { ok: true }
    },
  })

/** The planner plans one step; the executor calls `lookup`, then answers. */
const answering =
  (answer = 'The answer [1].') =>
  (info: CallInfo): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'plan', steps: [{ description: 'Do it' }] }) }
      case 'executor':
        return info.toolResults === 0
          ? { toolCalls: [{ name: 'lookup', args: {} }] }
          : { text: answer }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'enough' }) }
      default:
        return { text: 'The synthesized answer.' }
    }
  }

const agentOf = async (
  route: (info: CallInfo) => Reply,
  extra: Partial<BrowserAgentConfig> = {},
) => {
  const scripted = scriptedModel(route)
  const agent = await createAgent({
    model: scripted.model,
    toolMode: 'native',
    tools: { lookup: lookup() },
    planning: false,
    synthesize: false,
    ...extra,
  })
  return { agent, calls: scripted.calls }
}

test('planning: false - the planner is never called: one executor step answers, with a tool', async () => {
  const { agent, calls } = await agentOf(answering())
  const { events, onEvent } = collect()
  const result = await agent.run('What is in the base?', { onEvent })
  assert.deepEqual(stages(calls), ['executor', 'executor'], 'two rounds of one step, nothing else')
  assert.equal(result.final, 'The answer [1].')
  assert.equal(result.trace.length, 1)
  assert.equal(result.applied, 1)
  assert.ok(
    !events.some((e) => e.type === 'usage' && e.phase === 'plan'),
    'no usage is charged to a stage that did not run',
  )
})

test('planning: false with the synthesizer on - the executor, then the synthesizer', async () => {
  const { agent, calls } = await agentOf(answering(), { synthesize: true })
  const result = await agent.run('What is in the base?')
  assert.deepEqual(stages(calls), ['executor', 'executor', 'synthesizer'])
  assert.equal(result.final, 'The synthesized answer.')
})

test('planning on (the default, and true) - the planner is called', async () => {
  for (const planning of [undefined, true]) {
    const { agent, calls } = await agentOf(answering(), { planning })
    const { events, onEvent } = collect()
    await agent.run('What is in the base?', { onEvent })
    assert.equal(stages(calls)[0], 'planner')
    const created = events.find((e) => e.type === 'plan.created')
    assert.ok(created?.type === 'plan.created')
    assert.equal(created.plan.steps[0].direct, undefined)
  }
})

test('run(goal, { planning }) overrides the config for one run, both ways', async () => {
  const off = await agentOf(answering(), { planning: false })
  await off.agent.run('plan this one', { planning: true })
  assert.equal(stages(off.calls)[0], 'planner')
  const on = await agentOf(answering(), { planning: true })
  await on.agent.run('answer this one', { planning: false })
  assert.ok(!stages(on.calls).includes('planner'))
})

test('planning: false - the step has the MCP tools and the host tools, under plan-narrowed too', async () => {
  const server = await startLocalMcpServer({})
  const mcp = await connectMcpHttp({ files: { url: server.url } })
  try {
    const mcpTool = Object.keys(mcp.tools).find((n) => n.endsWith('echo'))
    assert.ok(mcpTool, 'the test server offers its echo tool')
    for (const toolSelectionStrategy of ['all', 'plan-narrowed'] as const) {
      const { agent, calls } = await agentOf(answering(), {
        tools: { ...mcp.tools, lookup: lookup() },
        toolSelectionStrategy,
      })
      await agent.run('What is in the base?')
      assert.ok(calls[0].tools.includes(mcpTool), `${toolSelectionStrategy}: the MCP tool`)
      assert.ok(calls[0].tools.includes('lookup'), `${toolSelectionStrategy}: the host tool`)
    }
  } finally {
    await mcp.close()
    await server.close()
  }
})

test('planning: false - the prompt is the goal and the conversation, asked for as an answer', async () => {
  const memory = new MemoryStore()
  await memory.append('s1', { role: 'user', content: 'Tell me about the first document.' })
  await memory.append('s1', { role: 'assistant', content: 'It is the onboarding guide.' })
  const { agent, calls } = await agentOf(answering(), { memory, sessionId: 's1' })
  await agent.run('And the second one?')
  const prompt = calls[0].user
  assert.match(prompt, /GOAL: And the second one\?/)
  assert.match(prompt, /CONVERSATION SO FAR:[\s\S]*the onboarding guide/)
  assert.match(prompt, /Your reply is the answer the user reads/)
  // Nothing of a planned step: no "STEP 1/1" to stay inside.
  assert.doesNotMatch(prompt, /STEP \d+\/\d+/)

  // A planned step is shown what it always was: no conversation, its own line.
  const planned = await agentOf(answering(), { memory, sessionId: 's1', planning: true })
  await planned.agent.run('And the third one?')
  const step = planned.calls.find((c) => stageOf(c) === 'executor') as CallInfo
  assert.match(step.user, /STEP 1\/1: Do it/)
  assert.doesNotMatch(step.user, /CONVERSATION SO FAR|the answer the user reads/)
})

test('planning: false - plan.created carries the one direct step, and the events stay in order', async () => {
  const { agent } = await agentOf(answering())
  const { events, onEvent } = collect()
  const result = await agent.run('What is in the base?', { onEvent })
  const created = events.filter((e) => e.type === 'plan.created')
  assert.equal(created.length, 1)
  assert.ok(created[0].type === 'plan.created')
  assert.deepEqual(
    created[0].plan.steps.map((s) => [s.id, s.direct, s.description]),
    // The step's row reads as the goal, in the user's words.
    [['direct', true, 'What is in the base?']],
  )
  assert.deepEqual(result.plan.steps, created[0].plan.steps)
  assert.deepEqual(
    events.map((e) => e.seq),
    events.map((_, i) => i + 1),
    'consecutive, from 1',
  )
  const types = events.map((e) => e.type)
  assert.ok(types.indexOf('plan.created') < types.indexOf('step.start'))
  assert.ok(types.includes('final'))
})

test('planning: false - a message that needs no tool is answered by the step, not by a stock sentence', async () => {
  const { agent, calls } = await agentOf(() => ({ text: 'Hello! How can I help?' }))
  const result = await agent.run('hi')
  assert.deepEqual(stages(calls), ['executor'])
  assert.equal(result.final, 'Hello! How can I help?')
})

test('planning: false - a message from the user during the step still reaches the replanner', async () => {
  const control = createRunControl()
  let spoke = false
  const scripted = scriptedModel((info) => {
    switch (stageOf(info)) {
      case 'executor':
        if (/STEP \d+\/\d+: Say it in Russian/.test(info.user)) return { text: 'In Russian.' }
        return info.toolResults === 0
          ? { toolCalls: [{ name: 'lookup', args: {} }] }
          : { text: 'The answer [1].' }
      case 'replanner':
        return {
          text: JSON.stringify({
            decision: 'revise',
            reason: 'the user asked for more',
            plan: ['Say it in Russian'],
          }),
        }
      default:
        return { text: 'unexpected' }
    }
  })
  const agent = await createAgent({
    model: scripted.model,
    toolMode: 'native',
    planning: false,
    synthesize: false,
    tools: {
      lookup: lookup(() => {
        if (!spoke) {
          spoke = true
          control.send('answer in Russian')
        }
      }),
    },
  })
  const { events, onEvent } = collect()
  const result = await agent.run('What is in the base?', { control, onEvent })
  assert.deepEqual(stages(scripted.calls), ['executor', 'executor', 'replanner', 'executor'])
  const decision = events.find((e) => e.type === 'replan.decision')
  assert.ok(decision?.type === 'replan.decision' && decision.byUser)
  // The step the replanner added is an ordinary planned step.
  assert.deepEqual(
    result.trace.map((r) => r.step.direct),
    [true, undefined],
  )
  assert.equal(result.final, 'The answer [1].\n\nIn Russian.')
})

test('planning: false - a run stopped inside the step is resumed at that step, without a planner', async () => {
  const store = new MemoryRunStore()
  const controller = new AbortController()
  let stop = true
  const scripted = scriptedModel(answering())
  const config: BrowserAgentConfig = {
    model: scripted.model,
    toolMode: 'native',
    synthesize: false,
    persistence: store,
    tools: {
      lookup: lookup(() => {
        if (stop) controller.abort()
      }),
    },
  }
  const first = await createAgent({ ...config, planning: false })
  const r1 = await first.run('What is in the base?', { signal: controller.signal })
  assert.equal(r1.stopped, true)
  const saved = store.loadRun(r1.runId)
  assert.equal(saved?.plan.steps[0].direct, true, 'the checkpoint keeps the direct plan')
  assert.equal(saved?.remaining.length, 1, 'the step in flight is still to run')

  stop = false
  const from = scripted.calls.length
  // Resumed by an agent that plans: the plan is the checkpoint's, the planner is not called.
  const second = await createAgent({ ...config, planning: true })
  const r2 = await second.run('', { resumeFromRunId: r1.runId })
  assert.deepEqual(stages(scripted.calls.slice(from)), ['executor', 'executor'])
  assert.match(scripted.calls[from].user, /Your reply is the answer the user reads/)
  assert.equal(r2.final, 'The answer [1].')
})

test('a step whose call failed is the run’s error, never an answer that quotes it', async () => {
  const boom = (stages: string[]) => (info: CallInfo) => {
    if (stages.includes(stageOf(info))) throw new Error('[refused 400]')
    return answering()(info)
  }
  for (const extra of [
    // One direct step, its own words the answer.
    { synthesize: 'auto' as const },
    { synthesize: false as const },
    // A plan whose steps all failed, and the answering call too.
    { planning: true, synthesize: true as const },
  ]) {
    const memory = new MemoryStore()
    const { agent } = await agentOf(boom(['executor', 'synthesizer']), {
      ...extra,
      memory,
      maxRetries: 0,
    } as Partial<BrowserAgentConfig>)
    const { events, onEvent } = collect()
    const result = await agent.run('Hello', { onEvent })
    assert.match(result.final, /\[refused 400\]/)
    assert.ok(!events.some((e) => e.type === 'final'), JSON.stringify(extra))
    const run = events.filter((e) => e.type === 'error' && e.phase === 'run')
    assert.equal(run.length, 1, JSON.stringify(extra))
    const kept = JSON.stringify(await memory.load('default'))
    assert.ok(!kept.includes('refused 400'), 'the error is not kept as something the agent said')
  }
  // The answering call works: it says what happened, as before.
  const { agent } = await agentOf(boom(['executor']), { planning: true, synthesize: true })
  const { events, onEvent } = collect()
  assert.equal((await agent.run('Hello', { onEvent })).final, 'The synthesized answer.')
  assert.ok(events.some((e) => e.type === 'final'))
})
