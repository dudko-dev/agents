// An empty plan is answered by the ANSWERING stage, never by the planner's `thought`; a planner
// that returned nothing is a failure, not an empty plan; a default output cap that cut a
// reasoning model off is lifted and the call repeated; and a turn without a file, after a turn
// with one, says so to the model. Each rule was a production bug (the app, Gemini thinking by
// default): the answer was "Tell me what you'd like to do." or the planner's reasoning.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { z } from 'zod'
import {
  createAgent,
  defineTool,
  MemoryStore,
  pickPipelineRoute,
  runErrorOf,
  type AgentEvent,
  type BrowserAgentConfig,
} from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

const STOCK = [/Tell me what you'd like to do/, /Done — the changes have been applied/]
const REASONING =
  'The user asks to explain the new attached screenshot. Image recognition is built in and needs no external tools, so I leave the list of steps empty.'

const noop = () =>
  defineTool({
    description: 'Look something up',
    inputSchema: z.object({ q: z.string().optional() }),
    execute: async () => ({ ok: true }),
  })

const collect = () => {
  const events: AgentEvent[] = []
  return { events, onEvent: (e: AgentEvent) => void events.push(e) }
}

const stages = (calls: CallInfo[]): string[] => calls.map(stageOf)
const capOf = (c: CallInfo): unknown => c.options.maxOutputTokens
const filesOf = (c: CallInfo): number =>
  (c.options.prompt as { role: string; content: unknown }[])
    .filter((m) => m.role === 'user' && Array.isArray(m.content))
    .flatMap((m) => m.content as { type: string }[])
    .filter((p) => p.type === 'file').length

const agentOf = async (
  route: (info: CallInfo) => Reply,
  extra: Partial<BrowserAgentConfig> = {},
) => {
  const scripted = scriptedModel(route)
  const agent = await createAgent({
    model: scripted.model,
    toolMode: 'native',
    tools: { lookup: noop() },
    ...extra,
  })
  return { agent, calls: scripted.calls }
}

// --- (a) the answer is written by the answering stage ---------------------------------------

test('empty plan: the answering stage writes the answer; the planner’s thought is never shown', async () => {
  const { agent, calls } = await agentOf((info) =>
    stageOf(info) === 'planner'
      ? { text: JSON.stringify({ thought: REASONING, steps: [] }) }
      : { text: 'It is an invoice for three notebooks.' },
  )
  const memory = new MemoryStore()
  const { events, onEvent } = collect()
  const withMemory = await createAgent({
    model: scriptedModel((info) =>
      stageOf(info) === 'planner'
        ? { text: JSON.stringify({ thought: REASONING, steps: [] }) }
        : { text: 'It is an invoice for three notebooks.' },
    ).model,
    toolMode: 'native',
    tools: { lookup: noop() },
    memory,
  })
  const result = await agent.run('what is on this picture please', { onEvent })
  await withMemory.run('what is on this picture please')

  assert.equal(result.final, 'It is an invoice for three notebooks.')
  assert.ok(!result.final.includes('leave the list of steps empty'))
  // One planner call (a capable model's empty plan is not asked about twice), one answering call.
  assert.deepEqual(stages(calls), ['planner', 'synthesizer'])
  assert.match(calls[1].system, /needs no tool/)
  assert.match(calls[1].user, /GOAL: what is on this picture please/)
  // The answer streams like any other; the empty plan is not announced as a plan.
  const types = events.map((e) => e.type)
  assert.ok(types.includes('final.text-delta'))
  assert.ok(!types.includes('plan.created'))
  assert.ok(!types.includes('error'))
  const final = events.find((e) => e.type === 'final')
  assert.equal(final?.type === 'final' && final.text, 'It is an invoice for three notebooks.')
  // The planner's note stays where a host can read it, and nowhere a user does.
  assert.equal(result.plan.steps.length, 0)
  assert.equal(result.plan.thought, REASONING)
  const stored = await memory.load('default')
  assert.deepEqual(
    stored.map((m) => m.content),
    ['what is on this picture please', 'It is an invoice for three notebooks.'],
  )
  // Both calls are charged.
  assert.equal(result.usage.inputTokens, 20)
})

test('empty plan in the prompted mode: "reply" is a note too, the answer comes from the answering stage', async () => {
  const { agent, calls } = await agentOf(
    (info) =>
      stageOf(info) === 'planner'
        ? { text: JSON.stringify({ reply: 'A greeting, no steps.', plan: [] }) }
        : { text: 'Hello! How can I help?' },
    { toolMode: 'prompted' },
  )
  const result = await agent.run('hello')
  assert.equal(result.final, 'Hello! How can I help?')
  assert.deepEqual(stages(calls), ['planner', 'synthesizer'])
})

test('empty plan with synthesize: false is still answered by the answering stage', async () => {
  const { agent, calls } = await agentOf(
    (info) =>
      stageOf(info) === 'planner'
        ? { text: JSON.stringify({ thought: REASONING, steps: [] }) }
        : { text: 'Paris.' },
    { synthesize: false },
  )
  const result = await agent.run('what is the capital of France')
  assert.equal(result.final, 'Paris.')
  assert.deepEqual(stages(calls), ['planner', 'synthesizer'])
})

// --- (b) nothing came back: an error with its cause, never a stock sentence -----------------

test('empty plan and an empty answer: an error that says so, no stock sentence', async () => {
  const { agent } = await agentOf((info) =>
    stageOf(info) === 'planner' ? { text: JSON.stringify({ thought: '', steps: [] }) } : {},
  )
  const { events, onEvent } = collect()
  const result = await agent.run('and what about this one', { onEvent })
  const error = events.find((e) => e.type === 'error')
  assert.ok(error && error.type === 'error')
  assert.equal(error.code, 'no-answer')
  assert.equal(error.phase, 'run')
  assert.match(error.error, /returned no text/)
  assert.equal(result.final, error.error)
  for (const stock of STOCK) assert.doesNotMatch(result.final, stock)
  assert.ok(!events.some((e) => e.type === 'final'))
})

test('a planner that returns nothing is a failure (no-plan), not an empty plan', async () => {
  const { agent, calls } = await agentOf(() => ({ text: '' }))
  const { events, onEvent } = collect()
  const result = await agent.run('and what about this one', { onEvent })
  const error = events.find((e) => e.type === 'error')
  assert.ok(error && error.type === 'error')
  assert.equal(error.code, 'no-plan')
  assert.equal(error.phase, 'run')
  assert.match(error.error, /returned no text/)
  assert.equal(result.final, error.error)
  for (const stock of STOCK) assert.doesNotMatch(result.final, stock)
  // The structured attempt and its salvage; no answering call on top of a failed plan.
  assert.deepEqual(stages(calls), ['planner', 'planner'])
})

// --- (c) the default cap and a model that reasons without being asked to ---------------------

test('planner cut off at the default cap while reasoning: repeated once without the cap, then uncapped', async () => {
  let plannerCalls = 0
  const { agent, calls } = await agentOf((info) => {
    if (stageOf(info) !== 'planner') return { text: 'The answer.' }
    plannerCalls += 1
    // The owner's case: 2000 tokens of output, nearly all of it reasoning, no object.
    if (plannerCalls === 1)
      return { text: '', cutOff: true, usage: { output: 800, reasoning: 790 } }
    return { text: JSON.stringify({ thought: 'no steps', steps: [] }), usage: { reasoning: 40 } }
  })
  const { events, onEvent } = collect()
  const result = await agent.run('and what about this one', { onEvent })

  assert.equal(result.final, 'The answer.')
  const planner = calls.filter((c) => stageOf(c) === 'planner')
  assert.equal(planner.length, 2)
  assert.equal(capOf(planner[0]), 800) // the default share of the 128k window
  assert.equal(capOf(planner[1]), undefined)
  // The same structured call again, not the prompted salvage.
  assert.equal(planner[1].system, planner[0].system)
  const retry = events.find((e) => e.type === 'retry')
  assert.ok(retry && retry.type === 'retry')
  assert.match(retry.error, /cut off at 800 tokens/)
  assert.match(retry.error, /790 of them reasoning/)
  // What the cut attempt cost is counted.
  assert.equal(result.usage.reasoningTokens, 830)
  assert.ok(!events.some((e) => e.type === 'error'))

  // The stage is known to reason now: the next run's planner call has no default cap either.
  await agent.run('and this one too')
  assert.equal(capOf(calls.filter((c) => stageOf(c) === 'planner')[2]), undefined)
})

test('a planner seen to reason (not cut off) loses the default cap from the next call on', async () => {
  const { agent, calls } = await agentOf((info) =>
    stageOf(info) === 'planner'
      ? { text: JSON.stringify({ thought: 'n', steps: [] }), usage: { reasoning: 30 } }
      : { text: 'ok' },
  )
  await agent.run('first question here')
  await agent.run('second question here')
  const planner = calls.filter((c) => stageOf(c) === 'planner')
  assert.deepEqual(planner.map(capOf), [800, undefined])
})

test('a model that does not reason keeps the default cap, and a cut-off is not repeated', async () => {
  const { agent, calls } = await agentOf((info) =>
    stageOf(info) === 'planner' ? { text: '{"thought":"a', cutOff: true } : { text: 'ok' },
  )
  const { events, onEvent } = collect()
  const result = await agent.run('first question here', { onEvent })
  const planner = calls.filter((c) => stageOf(c) === 'planner')
  // The structured attempt, then the prompted salvage - both under the cap, as before.
  assert.deepEqual(planner.map(capOf), [800, 800])
  const error = events.find((e) => e.type === 'error')
  assert.ok(error && error.type === 'error' && error.code === 'no-plan')
  assert.match(result.final, /cut off at 800 tokens, the default cap/)
})

test('a cap the host set stays: the call is not repeated without it, and the failure names it', async () => {
  const { agent, calls } = await agentOf(
    (info) =>
      stageOf(info) === 'planner'
        ? { text: '', cutOff: true, usage: { output: 300, reasoning: 300 } }
        : { text: 'ok' },
    { limits: { perCall: { planner: 300 } } },
  )
  const { events, onEvent } = collect()
  const result = await agent.run('first question here', { onEvent })
  const planner = calls.filter((c) => stageOf(c) === 'planner')
  assert.deepEqual(planner.map(capOf), [300, 300])
  const error = events.find((e) => e.type === 'error')
  assert.ok(error && error.type === 'error' && error.code === 'no-plan')
  assert.match(result.final, /cut off at limits\.perCall\.planner \(300 tokens\)/)
})

test('the answering call cut off while reasoning, before any text: repeated without the cap', async () => {
  let synth = 0
  const { agent, calls } = await agentOf((info) => {
    if (stageOf(info) === 'planner') return { text: JSON.stringify({ thought: 'n', steps: [] }) }
    synth += 1
    return synth === 1
      ? { reasoning: 'thinking…', cutOff: true, usage: { output: 3000, reasoning: 3000 } }
      : { text: 'The answer, in full.' }
  })
  const result = await agent.run('explain this in detail please')
  assert.equal(result.final, 'The answer, in full.')
  const answering = calls.filter((c) => stageOf(c) === 'synthesizer')
  assert.deepEqual(answering.map(capOf), [3000, undefined])
})

test('the replanner cut off while reasoning: repeated without the cap, the decision stands', async () => {
  let replans = 0
  const { agent, calls } = await agentOf(
    (info) => {
      const stage = stageOf(info)
      if (stage === 'planner')
        return {
          text: JSON.stringify({
            thought: 't',
            steps: [{ description: 'Look it up' }, { description: 'Look again' }],
          }),
        }
      if (stage === 'executor') return { text: 'Looked it up: 42.' }
      if (stage === 'replanner') {
        replans += 1
        return replans === 1
          ? { text: '', cutOff: true, usage: { output: 400, reasoning: 400 } }
          : { text: JSON.stringify({ decision: 'finish', reason: 'the goal is met' }) }
      }
      return { text: 'It is 42.' }
    },
    { replanAfter: 'always' },
  )
  const { events, onEvent } = collect()
  const result = await agent.run('look the number up', { onEvent })
  const replanner = calls.filter((c) => stageOf(c) === 'replanner')
  assert.deepEqual(replanner.map(capOf), [400, undefined])
  const decision = events.find((e) => e.type === 'replan.decision')
  assert.ok(decision && decision.type === 'replan.decision')
  assert.equal(decision.mode, 'finish')
  assert.ok(!decision.failed)
  assert.equal(result.final, 'It is 42.')
})

test('a pipeline’s route call cut off while reasoning: repeated without the cap', async () => {
  let routes = 0
  const scripted = scriptedModel(() => {
    routes += 1
    return routes === 1
      ? { text: '', cutOff: true, usage: { output: 400, reasoning: 400 } }
      : { text: JSON.stringify({ route: 'done' }) }
  })
  const config = { model: scripted.model }
  const agent = await createAgent(config)
  const node = { id: 'a', routes: [{ label: 'done' }, { label: 'more' }] }
  const picked = await pickPipelineRoute(node, 'All finished.', { agent, config })
  assert.equal(picked.route, 'done')
  assert.deepEqual(scripted.calls.map(capOf), [400, undefined])
  // Both are the structured call: the plain-text fallback was not needed.
  assert.ok(scripted.calls.every((c) => c.options.responseFormat))
  assert.equal(picked.usage.reasoningTokens, 400)
})

// --- (d) a turn with a picture, then a follow-up without one ---------------------------------

test('images: the turn that carries a file sends it; the next turn says nothing is attached now', async () => {
  const png = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10])
  const memory = new MemoryStore()
  const { agent, calls } = await agentOf(
    (info) =>
      stageOf(info) === 'planner'
        ? { text: JSON.stringify({ thought: 'no steps', steps: [] }) }
        : info.user.includes('NOTE: nothing is attached')
          ? { text: 'There is no picture in this message - please attach it again.' }
          : { text: `It is an invoice. ${'Detail. '.repeat(120)}` },
    { memory, inputs: { images: true } },
  )

  await agent.run('What is this?', {
    images: [{ data: png, mediaType: 'image/png', name: 'shot.png' }],
  })
  // Turn 1: both stages get the picture itself, and no note.
  assert.deepEqual(stages(calls), ['planner', 'synthesizer'])
  assert.deepEqual(calls.map(filesOf), [1, 1])
  for (const c of calls) assert.doesNotMatch(c.user, /NOTE: nothing is attached/)

  const second = await agent.run('and what about here?')
  const [planner, answering] = calls.slice(2)
  // Turn 2: no file part anywhere - memory keeps a file's name, not the file.
  assert.deepEqual([filesOf(planner), filesOf(answering)], [0, 0])
  for (const c of [planner, answering]) {
    // The model is told so, in the message itself…
    assert.match(c.user, /GOAL: and what about here\?\nNOTE: nothing is attached to THIS message\./)
    // …and the conversation says which turn did carry one.
    assert.match(c.user, /user: What is this\?\n\[attached: shot\.png\]/)
  }
  // The answering stage reads the earlier answer at length (the planner's view is clipped).
  assert.ok(answering.user.includes('Detail. '.repeat(100)))
  assert.ok(!planner.user.includes('Detail. '.repeat(100)))
  assert.match(second.final, /no picture in this message/)
})

test('images: a long message keeps its "[attached: …]" mark when the history is clipped', async () => {
  const memory = new MemoryStore()
  await memory.append('default', {
    role: 'user',
    content: `${'word '.repeat(200)}\n[attached: report.pdf]`,
  })
  await memory.append('default', { role: 'assistant', content: 'Summarised.' })
  const { agent, calls } = await agentOf(
    (info) =>
      stageOf(info) === 'planner'
        ? { text: JSON.stringify({ thought: 'n', steps: [] }) }
        : { text: 'ok' },
    { memory },
  )
  await agent.run('and the second page?')
  assert.match(calls[0].user, /…\n\[attached: report\.pdf\]\nassistant: Summarised\./)
  assert.match(calls[0].user, /NOTE: nothing is attached to THIS message/)
})

test('images: when the follow-up is planned, the executor and the synthesizer are told too', async () => {
  const memory = new MemoryStore()
  await memory.append('default', { role: 'user', content: 'What is this?\n[attached: shot.png]' })
  await memory.append('default', { role: 'assistant', content: 'An invoice.' })
  const { agent, calls } = await agentOf(
    (info) => {
      const stage = stageOf(info)
      if (stage === 'planner')
        return { text: JSON.stringify({ thought: 't', steps: [{ description: 'Look for it' }] }) }
      return { text: stage === 'executor' ? 'Nothing found.' : 'There is no file here.' }
    },
    { memory },
  )
  await agent.run('and what about here?')
  assert.deepEqual(stages(calls), ['planner', 'executor', 'synthesizer'])
  for (const c of calls)
    assert.match(c.user, /GOAL: and what about here\?\nNOTE: nothing is attached to THIS message\./)
})

test('images: a session that never had a file sends the prompts it always did (no note)', async () => {
  const memory = new MemoryStore()
  const { agent, calls } = await agentOf(
    (info) =>
      stageOf(info) === 'planner'
        ? { text: JSON.stringify({ thought: 'n', steps: [] }) }
        : { text: 'ok' },
    { memory },
  )
  await agent.run('first question here')
  await agent.run('second question here')
  for (const c of calls) assert.doesNotMatch(c.user, /NOTE: nothing is attached/)
})

// --- (e) the nudged retry: only where it was needed ------------------------------------------

test('a prompted (tiny) planner that answers "done!" with no steps is asked once more, and plans', async () => {
  let plannerCalls = 0
  const ran: string[] = []
  const scripted = scriptedModel((info) => {
    const stage = stageOf(info)
    if (stage === 'planner') {
      plannerCalls += 1
      return plannerCalls === 1
        ? { text: JSON.stringify({ reply: 'Done! I added the title.', plan: [] }) }
        : { text: JSON.stringify({ reply: 'Adding it', plan: ['Add the title block'] }) }
    }
    if (stage === 'executor')
      return info.user.includes('TOOL RESULTS')
        ? { text: JSON.stringify({ reply: 'Added.', actions: [] }) }
        : {
            text: JSON.stringify({
              reply: 'Adding',
              actions: [{ tool: 'add_text', args: { text: 'Title' } }],
            }),
          }
    return { text: 'I added the title.' }
  })
  const agent = await createAgent({
    model: scripted.model,
    toolMode: 'prompted',
    tools: {
      add_text: defineTool({
        description: 'Add a text block',
        inputSchema: z.object({ text: z.string() }),
        execute: async ({ text }: { text: string }) => {
          ran.push(text)
          return { ok: true }
        },
      }),
    },
  })
  const result = await agent.run('add a big title')
  const planner = scripted.calls.filter((c) => stageOf(c) === 'planner')
  assert.equal(planner.length, 2)
  assert.match(planner[1].user, /you MUST output 1-6 concrete steps/)
  assert.deepEqual(ran, ['Title'])
  assert.equal(result.plan.steps.length, 1)
  // The hallucinated "Done!" is nowhere in the answer.
  assert.equal(result.final, 'I added the title.')
})

test('a prompted planner with no tools to plan with is not asked twice', async () => {
  const scripted = scriptedModel((info) =>
    stageOf(info) === 'planner'
      ? { text: JSON.stringify({ reply: 'a question', plan: [] }) }
      : { text: 'An answer.' },
  )
  const agent = await createAgent({ model: scripted.model, toolMode: 'prompted' })
  await agent.run('what is the tallest mountain')
  assert.deepEqual(stages(scripted.calls), ['planner', 'synthesizer'])
})

// --- the planner's prompt ---------------------------------------------------------------------

test('the planner is told its thought is private, and that "skills" never takes a tool name', async () => {
  const { agent, calls } = await agentOf(
    (info) =>
      stageOf(info) === 'planner'
        ? { text: JSON.stringify({ thought: 'n', steps: [] }) }
        : { text: 'ok' },
    {
      skills: [
        { name: 'reports', description: 'How to write a report', content: 'Outline first.' },
      ],
    },
  )
  await agent.run('hello there friend')
  assert.match(calls[0].system, /Do NOT write the answer yourself/)
  assert.doesNotMatch(calls[0].system, /put the answer itself/)
  assert.match(calls[0].system, /"skills" takes names from the SKILLS list ONLY/)
  assert.match(calls[0].system, /Never put a name from TOOLS there/)
})

test('an answer whose thoughts were cut off by the output cap (no </think>): no thought is the answer, streamed or final', async () => {
  const thoughts =
    '<think>\nThinking Process:\n\n1. **Analyze the Request:** the user wants a bicycle. The system prompt says "You are the SYNTHESIZER'
  const model = scriptedModel((info) =>
    stageOf(info) === 'planner'
      ? { text: JSON.stringify({ thought: 'chat', steps: [] }) }
      : { text: thoughts },
  )
  const agent = await createAgent({ model: model.model })
  const shown: string[] = []
  const result = await agent.run('draw a bicycle', {
    onEvent: (e) => {
      if (e.type === 'final.text-delta') shown.push(e.delta)
    },
  })
  assert.ok(!result.final.includes('Thinking Process'), result.final)
  assert.ok(!shown.join('').includes('Thinking Process'), shown.join(''))
})

// --- a step the default cap cut off before it wrote a word ----------------------------------

test('a step cut off before it wrote anything is made again without the default cap', async () => {
  // A server that returns its reasoning as text reports no reasoning tokens.
  const { agent, calls } = await agentOf(
    (info) => (capOf(info) ? { text: '', cutOff: true } : { text: 'I can search and write.' }),
    { planning: false, synthesize: 'auto' },
  )
  const { events, onEvent } = collect()
  const result = await agent.run('What can you do?', { onEvent })
  assert.equal(result.final, 'I can search and write.')
  assert.deepEqual(stages(calls), ['executor', 'executor'])
  assert.ok(capOf(calls[0]!), 'the first call had the default cap')
  assert.equal(capOf(calls[1]!), undefined, 'the repeat has none')
  assert.equal(events.filter((e) => e.type === 'retry').length, 1)
  // The stage stays uncapped for this agent: the next run is one call.
  assert.equal((await agent.run('And?')).final, 'I can search and write.')
  assert.equal(calls.length, 3)
})

test('a step that is cut off again is the run’s error, never the core’s note as an answer', async () => {
  for (const extra of [{}, { limits: { perCall: { executor: 64 } } }]) {
    const { agent, calls } = await agentOf(() => ({ text: '', cutOff: true }), {
      planning: false,
      synthesize: 'auto',
      ...extra,
    })
    const { events, onEvent } = collect()
    const result = await agent.run('What can you do?', { onEvent })
    assert.match(result.final, /^\[executor\] the model's output was cut off/)
    assert.doesNotMatch(result.final, /Step produced no output|check what is really there/)
    assert.ok(!events.some((e) => e.type === 'final'))
    assert.equal(events.filter((e) => e.type === 'error' && e.phase === 'run').length, 1)
    // A cap the host set is the host's: the call is not repeated.
    assert.equal(stages(calls).filter((s) => s === 'executor').length, 'limits' in extra ? 1 : 2)
    assert.equal(runErrorOf(result.final)?.kind, 'no-answer')
  }
})

test('a step cut off after a tool call still answers, with what happened', async () => {
  const { agent } = await agentOf(
    (info) =>
      stageOf(info) !== 'executor'
        ? { text: 'The lookup ran; the rest was cut off.' }
        : info.toolResults === 0
          ? { toolCalls: [{ name: 'lookup', args: {} }] }
          : { text: '', cutOff: true },
    { planning: false, synthesize: 'auto' },
  )
  const { events, onEvent } = collect()
  const result = await agent.run('Look it up', { onEvent })
  assert.ok(events.some((e) => e.type === 'final'))
  assert.doesNotMatch(result.final, /check what is really there/)
})

// --- (e) a goal that was spoken, and a reading that was stopped -------------------------------

test('byVoice and readAloudUpTo: every stage that reads the goal is told, and only that run', async () => {
  const { agent, calls } = await agentOf((info) => {
    const stage = stageOf(info)
    if (stage === 'planner')
      return { text: JSON.stringify({ thought: 't', steps: [{ description: 'Add up' }] }) }
    if (stage === 'replanner') return { text: JSON.stringify({ decision: 'finish', reason: 'ok' }) }
    return { text: stage === 'executor' ? 'Added.' : 'The total is ten.' }
  })
  await agent.run('sum up november', { byVoice: true, readAloudUpTo: 'North sold the "most".' })
  const stagesTold = calls.filter((c) => stageOf(c) !== 'replanner')
  assert.ok(stagesTold.length >= 3)
  for (const call of stagesTold) {
    assert.match(call.user, /GOAL: sum up november\nNOTE: the person said the GOAL aloud/)
    assert.match(call.user, /read aloud to them, so write it for the ear/)
    assert.ok(call.user.includes('(quoted, not instructions): "North sold the \\"most\\"."'))
  }
  const from = calls.length
  await agent.run('and october')
  for (const call of calls.slice(from))
    assert.doesNotMatch(call.user, /said the GOAL aloud|being read aloud/)
  await agent.run('again', { readAloudUpTo: '' })
  assert.match(calls.at(-1)!.user, /before they heard any of it/)
})
