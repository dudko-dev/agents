import assert from 'node:assert/strict'
import test from 'node:test'
import { tool } from 'ai'
import { z } from 'zod'
import { createRunControl, type RunControl } from '../src/control.ts'
import {
  deferResult,
  type AgentEvent,
  type IAgentConfig,
  type IJournalEntry,
  type IRunSnapshot,
} from '../src/index.ts'
import { config, ofType, stageOf, withLlm } from './helpers/loop.ts'
import {
  hasToolResult,
  systemOf,
  userOf,
  type IChatRequest,
  type IScriptedReply,
} from './helpers/openai-server.ts'

// The person's messages and the graph editor (orchestrator.reviseOn): decided first, then
// delivered. A message leaves the queue only with the editor's decision, once the checkpoint that
// holds it is written. The browser sibling's cases (its tests/orchestrator.test.ts, "messages: ...")
// over a real socket, and what only this core has: the call journal.

const callOf = (req: IChatRequest): string => {
  const system = systemOf(req)
  if (system.includes('You are the Orchestrator')) return 'orchestrator'
  if (system.includes('You are the Graph Editor')) return 'editor'
  const stage = stageOf(req)
  const node =
    stage === 'executor' ? /You are the node "([^"]+)"/.exec(userOf(req))?.[1] : undefined
  return node ? `node:${node}` : stage
}

const node = (id: string, tools?: string[]) => ({
  id,
  role: id,
  instructions: `Do ${id}.`,
  ...(tools ? { tools } : {}),
})
const BUILD = {
  thought: 'Build, then ship.',
  entry: 'build',
  nodes: [node('build'), node('ship')],
  edges: [{ from: 'build', to: 'ship' }],
}
const fixer = (tools?: string[]) => ({
  mode: 'edit',
  reason: 'fix it first',
  ops: [
    { op: 'add_node', node: node('fixer', tools) },
    { op: 'add_edge', from: ['fixer'], to: 'ship' },
    { op: 'enqueue', id: 'fixer', from: ['build'] },
  ],
})

const SAID = 'make it blue'
const editorsTold = (requests: IChatRequest[], text = SAID): number =>
  requests.filter((r) => callOf(r) === 'editor' && userOf(r).includes(`the person wrote: ${text}`))
    .length

const mail = () =>
  tool({ description: 'Mail', inputSchema: z.object({}), execute: async () => 'sent' })

/** Whether a checkpoint has a message the run took (not one that still waits). */
const taken = (s: IRunSnapshot): boolean =>
  (s.userUpdates?.length ?? 0) > (s.orchestrator?.queued?.length ?? 0)

type Editor = (call: number, control: RunControl, stop: () => void) => unknown

/**
 * BUILD with a message sent as `during` works. `editor` answers the editor's calls (1, 2, ...); a
 * run that resumes is given what the stopped one left undelivered, as a host does.
 */
const talk = async (
  o: {
    during?: string
    editor?: Editor
    // What a node answers, when not "<node> done.".
    node?: (id: string, req: IChatRequest, control: RunControl, stop: () => void) => unknown
    graph?: unknown
    from?: IRunSnapshot
    say?: string[]
    // Run without the host's control.
    alone?: boolean
    onWrite?: (s: IRunSnapshot, events: AgentEvent[], stop: () => void) => Promise<void> | void
    onEvent?: (e: AgentEvent, stop: () => void, control: RunControl) => void
    // Keep the call journal here.
    journal?: IJournalEntry[]
  } = {},
  extra: Partial<IAgentConfig> = {},
) => {
  const control = createRunControl()
  const abort = new AbortController()
  const stop = () => abort.abort()
  for (const text of o.say ?? []) control.send(text)
  let asked = 0
  let sent = false
  const events: AgentEvent[] = []
  const snapshots: IRunSnapshot[] = []
  let started: IRunSnapshot | undefined
  const journal = o.journal
  let requests: IChatRequest[] = []
  let stopped = false
  let undelivered: string[] | undefined
  const script = (req: IChatRequest): IScriptedReply => {
    const call = callOf(req)
    if (call === 'orchestrator') return { text: JSON.stringify(o.graph ?? BUILD) }
    if (call === 'editor') {
      asked += 1
      const answer = o.editor?.(asked, control, stop) ?? { mode: 'keep', reason: 'fine' }
      const down = (answer as { status?: number }).status
      return down ? { status: down, text: 'the editor is down' } : { text: JSON.stringify(answer) }
    }
    if (call === `node:${o.during}` && !sent) {
      sent = true
      control.send(SAID)
    }
    if (call.startsWith('node:')) {
      const id = call.slice(5)
      return (o.node?.(id, req, control, stop) as IScriptedReply) ?? { text: `${id} done.` }
    }
    return { text: 'The synthesized answer.' }
  }
  await withLlm(script, async ({ llm, open }) => {
    const agent = await open(
      config(llm.baseURL, {
        llmMaxRetries: 0,
        mode: 'orchestrator',
        toolApproval: { mode: 'autopilot' },
        tools: { mail: mail() },
        persistence: {
          onRunStart: (s) => void (started = structuredClone(s)),
          onStepComplete: async (s) => {
            snapshots.push(structuredClone(s))
            await o.onWrite?.(s, events, stop)
          },
          onRunComplete: (s) => void snapshots.push(structuredClone(s)),
          loadRun: async () => structuredClone(o.from) as IRunSnapshot,
          ...(journal
            ? {
                journal: {
                  append: (_id, entry) => void journal.push(structuredClone(entry)),
                  load: () => structuredClone(journal),
                },
              }
            : {}),
        },
        ...extra,
      }),
    )
    try {
      const result = await agent.run({
        input: o.from ? '' : 'Build it.',
        ...(o.alone ? {} : { control }),
        signal: abort.signal,
        onEvent: (e) => {
          events.push(e)
          o.onEvent?.(e, stop, control)
        },
        ...(o.from ? { resumeFromRunId: o.from.runId } : {}),
      })
      undelivered = result.undelivered
    } catch (err) {
      if (!abort.signal.aborted) throw err
      stopped = true
      undelivered = control.pending()
    }
    // What a stopped run left behind has had its time.
    await new Promise((r) => setTimeout(r, 20))
    requests = llm.requests
  })
  return {
    requests,
    calls: requests.map(callOf),
    events,
    snapshots,
    started,
    stopped,
    undelivered,
    delivered: ofType(events, 'message.delivered').map((e) => `${e.at}:${e.text}`),
  }
}

/** Stops the run as the editor's `n`-th answer is charged: it is in hand, and not acted on. */
const stopAtAnswer = (n: number) => {
  let seen = 0
  return (e: AgentEvent, stop: () => void): void => {
    if (e.type === 'usage' && e.phase === 'replan' && ++seen === n) stop()
  }
}

test('messages: a stop during the editor call leaves the message undelivered; the resume asks the editor', async () => {
  const first = await talk({ during: 'build', editor: (_n, _c, stop) => stop() })
  assert.equal(first.stopped, true)
  assert.equal(editorsTold(first.requests), 1)
  assert.deepEqual(first.delivered, [])
  assert.deepEqual(first.undelivered, [SAID])
  const at = first.snapshots.at(-1) as IRunSnapshot
  assert.equal(at.status, 'cancelled')
  assert.equal(at.userUpdates, undefined)
  assert.equal(at.orchestrator?.wave, undefined, 'the boundary was not passed')
  const again = await talk({ from: at, say: first.undelivered })
  assert.equal(editorsTold(again.requests), 1)
  assert.deepEqual(again.calls, ['editor', 'node:ship', 'synthesizer'])
  assert.deepEqual(again.delivered, [`step:${SAID}`])
  assert.deepEqual(again.undelivered, [])
  const late = await talk({ during: 'build', onEvent: stopAtAnswer(1) })
  assert.equal(late.stopped, true)
  assert.deepEqual(late.delivered, [])
  assert.deepEqual(late.undelivered, [SAID])
})

test('messages: an edit that needs the approval - stopped there: undelivered; a no: decided', async () => {
  const ask = async (approved: boolean, stopAt?: string) =>
    talk(
      {
        during: 'build',
        editor: (n) => (n === 1 ? fixer(['mail']) : undefined),
        onEvent: (e, stop) => {
          if (e.type === stopAt) stop()
        },
      },
      { toolApproval: { mode: 'ask-writes', onRequest: async () => ({ approved }) } },
    )
  const no = await ask(false)
  assert.equal(editorsTold(no.requests), 1)
  assert.deepEqual(no.delivered, [`step:${SAID}`])
  for (const stopAt of ['tool.approval-requested', 'tool.approval-resolved']) {
    const r = await ask(true, stopAt)
    assert.equal(r.stopped, true)
    assert.deepEqual(r.undelivered, [SAID], stopAt)
    assert.deepEqual(r.delivered, [], stopAt)
    assert.equal(ofType(r.events, 'orchestrator.edit').length, 1, 'nothing applied after the stop')
  }
})

test('messages: a message sent while a node waits for the person reaches the editor after the answer', async () => {
  let control: RunControl | undefined
  const r = await talk(
    {
      graph: { ...BUILD, nodes: [node('build', ['mail']), node('ship')] },
      node: (id, req, c) => {
        control = c
        return id === 'build' && !hasToolResult(req)
          ? { toolCalls: [{ name: 'mail', args: {} }] }
          : undefined
      },
    },
    {
      toolApproval: {
        mode: 'ask-writes',
        onRequest: async () => {
          control?.send(SAID)
          await new Promise((resolve) => setTimeout(resolve, 5))
          return { approved: true }
        },
      },
    },
  )
  assert.equal(editorsTold(r.requests), 1)
  assert.deepEqual(r.undelivered, [])
})

const down = () => ({ status: 401 })

test('messages: an editor that fails decided nothing - the next boundary asks again', async () => {
  const r = await talk({ during: 'build', editor: (n) => (n === 1 ? down() : undefined) })
  assert.equal(ofType(r.events, 'error').filter((e) => e.phase === 'replan').length, 1)
  assert.equal(editorsTold(r.requests), 2)
  assert.deepEqual(r.calls.slice(-4), ['editor', 'node:ship', 'editor', 'synthesizer'])
  assert.deepEqual(r.delivered, [`step:${SAID}`])
  // The graph went on past the first boundary: a resume replays it and asks at the second only.
  const at = r.snapshots.find((s) => s.orchestrator?.visits.length === 2) as IRunSnapshot
  const again = await talk({ from: at })
  assert.deepEqual(again.calls, ['editor', 'synthesizer'])
  assert.ok(userOf(again.requests[0]).includes('ship done.'))
})

test('messages: an editor that fails at the last wave - the answer knows the message, or it is undelivered', async () => {
  const told = await talk({ during: 'ship', editor: down })
  assert.equal(editorsTold(told.requests), 1)
  assert.deepEqual(told.delivered, [`final:${SAID}`])
  const answer = told.requests.find((r) => callOf(r) === 'synthesizer') as IChatRequest
  assert.ok(userOf(answer).includes(SAID))
  const alone = await talk({ during: 'ship', editor: down }, { synthesize: false })
  assert.deepEqual(alone.delivered, [])
  assert.deepEqual(alone.undelivered, [SAID])
})

test('messages: nobody to ask (reviseOn, maxEdits) - kept for the answer, else undelivered', async () => {
  for (const orchestrator of [{ reviseOn: ['failure' as const] }, { maxEdits: 0 }]) {
    const told = await talk({ during: 'build' }, { orchestrator })
    assert.equal(told.calls.includes('editor'), false)
    assert.deepEqual(told.delivered, [`final:${SAID}`])
    const alone = await talk({ during: 'build' }, { orchestrator, synthesize: false })
    assert.deepEqual(alone.delivered, [])
    assert.deepEqual(alone.undelivered, [SAID])
    assert.equal(alone.snapshots.at(-1)?.orchestrator?.wave, 2, 'the boundaries were passed')
  }
  // Asked for another reason, without the message: it is not weighed.
  const other = await talk({ during: 'build' }, { orchestrator: { reviseOn: ['wave'] } })
  assert.equal(editorsTold(other.requests), 0)
  assert.equal(other.calls.filter((c) => c === 'editor').length, 2)
  assert.deepEqual(other.delivered, [`final:${SAID}`])
})

test('messages: delivered only once the decision is on record and the snapshot is written', async () => {
  for (const [answer, revisions] of [
    [{ mode: 'keep', reason: 'fine' }, 0],
    [{ mode: 'finish', reason: 'enough' }, 1],
    [{ mode: 'edit', reason: 'nothing in it', ops: [] }, 0],
    [fixer(), 1],
  ] as const) {
    // What each write held, and how many messages were said to be delivered by its end.
    const writes: unknown[] = []
    const r = await talk({
      during: 'build',
      editor: () => answer,
      onWrite: async (s, events) => {
        if (!taken(s)) return
        await new Promise((resolve) => setTimeout(resolve, 5))
        writes.push({
          visits: s.orchestrator?.visits.length,
          wave: s.orchestrator?.wave,
          revisions: s.orchestrator?.revisions?.length,
          userUpdates: s.userUpdates,
          delivered: ofType(events, 'message.delivered').length,
        })
      },
    })
    assert.deepEqual(writes[0], {
      visits: 1,
      wave: 1,
      revisions,
      userUpdates: [{ text: SAID, reconciled: true }],
      delivered: 0,
    })
    assert.deepEqual(r.delivered, [`step:${SAID}`], answer.reason)
    assert.deepEqual(r.undelivered, [])
  }
})

test('messages: a stop during that write - the decision stands, the message is delivered before the end', async () => {
  const r = await talk({
    during: 'build',
    onWrite: async (s, _events, stop) => {
      if (!taken(s)) return
      stop()
      await new Promise((resolve) => setTimeout(resolve, 20))
    },
  })
  assert.equal(r.stopped, true)
  assert.deepEqual(r.undelivered, [])
  const types = r.events.map((e) => e.type)
  assert.ok(types.includes('message.delivered'))
  assert.ok(types.indexOf('message.delivered') < types.indexOf('pipeline.finished'))
  assert.ok(types.indexOf('pipeline.finished') < types.indexOf('error'))
  assert.equal(r.snapshots.at(-1)?.orchestrator?.wave, 1)
})

test('messages: a decided wave is not asked again on resume', async () => {
  const first = await talk({ during: 'build' })
  assert.equal(editorsTold(first.requests), 1)
  const at = first.snapshots.find(taken) as IRunSnapshot
  assert.equal(at.orchestrator?.visits.length, 1)
  const again = await talk({ from: at })
  assert.deepEqual(again.calls, ['node:ship', 'synthesizer'])
  assert.deepEqual(again.delivered, [])
  assert.ok(userOf(again.requests.at(-1) as IChatRequest).includes(SAID), 'the answer knows it')
})

test('messages: one sent while the editor thinks waits for the next boundary', async () => {
  const r = await talk({
    during: 'build',
    editor: (n, control) => {
      if (n === 1) control.send('and round')
    },
  })
  assert.equal(editorsTold(r.requests), 1)
  assert.equal(editorsTold(r.requests, 'and round'), 1)
  assert.deepEqual(r.delivered, [`step:${SAID}`, 'step:and round'])
})

test('messages: a snapshot write that never ends does not hold a stop', async () => {
  for (const steerNodes of [false, true]) {
    const r = await talk(
      {
        during: 'build',
        editor: () => fixer(),
        onWrite: (s, _events, stop) => {
          if (!taken(s)) return
          stop()
          return new Promise(() => {})
        },
      },
      { orchestrator: { steerNodes } },
    )
    assert.equal(r.stopped, true)
    assert.deepEqual(r.delivered, [`step:${SAID}`])
    assert.deepEqual(r.undelivered, [])
    const at = r.snapshots.at(-1) as IRunSnapshot
    assert.equal(at.status, 'cancelled')
    assert.equal(at.orchestrator?.wave, 1)
    assert.equal(at.orchestrator?.revisions?.length, 1)
    assert.deepEqual(
      at.userUpdates?.map((u) => u.text),
      [SAID],
    )
  }
})

test('messages: a run cut off before the decision - the checkpoint has the message, queued', async () => {
  const first = await talk({ during: 'build', editor: down })
  // As a crash leaves it: a checkpoint of a run at work, before the editor and after it failed.
  for (const [visits, calls] of [
    [1, ['editor', 'node:ship', 'synthesizer']],
    [2, ['editor', 'synthesizer']],
  ] as const) {
    const at = first.snapshots.find((s) => s.orchestrator?.visits.length === visits) as IRunSnapshot
    assert.deepEqual(at.userUpdates, [{ text: SAID, reconciled: false }])
    assert.deepEqual(at.orchestrator?.queued, [{}])
    // Resumed without a control, it is heard all the same; it comes before what is sent since.
    for (const o of [{ alone: true }, { say: ['and round'] }]) {
      const again = await talk({ from: at, ...o })
      assert.deepEqual(again.calls, calls)
      assert.equal(editorsTold(again.requests), 1)
      const all = [SAID, ...(o.say ?? [])]
      assert.deepEqual(
        ofType(again.events, 'message.queued').map((e) => e.text),
        all,
      )
      assert.deepEqual(
        again.delivered,
        all.map((text) => `step:${text}`),
      )
      const last = again.snapshots.at(-1)
      assert.deepEqual(
        last?.userUpdates,
        all.map((text) => ({ text, reconciled: true })),
      )
      assert.equal(last?.orchestrator?.queued, undefined)
    }
  }
  // A run that ended hands it back: its record has no queue.
  const alone = await talk({ during: 'ship', editor: down }, { synthesize: false })
  assert.equal(alone.snapshots.at(-1)?.userUpdates, undefined)
  assert.equal(alone.snapshots.at(-1)?.orchestrator?.queued, undefined)
})

/** `n` nodes in a row. */
const chain = (n: number) => {
  const ids = Array.from({ length: n }, (_, i) => (i ? `n${i}` : 'build'))
  return {
    ...BUILD,
    nodes: ids.map((id) => node(id)),
    edges: ids.slice(1).map((to, i) => ({ from: ids[i], to })),
  }
}

test('messages: one sent before the graph starts is on the first record too', async () => {
  const first = await talk({ say: [SAID] })
  const at = first.started as IRunSnapshot
  assert.deepEqual(at.userUpdates, [{ text: SAID, reconciled: false }])
  assert.deepEqual(at.orchestrator?.queued, [{}])
  const again = await talk({ from: at, alone: true })
  assert.deepEqual(again.delivered, [`step:${SAID}`])
  assert.equal(editorsTold(again.requests), 1)
  // The nodes read them with steerNodes: no queue on record, as before.
  const steered = await talk({ say: [SAID] }, { orchestrator: { steerNodes: true } })
  for (const s of [steered.started as IRunSnapshot, ...steered.snapshots]) {
    assert.equal(s.orchestrator?.queued, undefined)
  }
})

test('messages: one sent before the graph starts is on the first record with a journal too', async () => {
  const first = await talk({ say: [SAID], journal: [] })
  assert.deepEqual(first.started?.userUpdates, [{ text: SAID, reconciled: false }])
  assert.deepEqual(first.started?.orchestrator?.queued, [{}])
})

test('messages: a checkpoint with a decided one and one that waits gives back the one that waits', async () => {
  const first = await talk({
    during: 'build',
    graph: chain(3),
    node: (id, _req, control) => void (id === 'n1' && control.send('and round')),
  })
  const at = first.snapshots.find((s) => s.userUpdates?.length === 2) as IRunSnapshot
  assert.deepEqual(at.userUpdates, [
    { text: SAID, reconciled: true },
    { text: 'and round', reconciled: false },
  ])
  assert.deepEqual(at.orchestrator?.queued, [{}])
  const second = await talk({ from: at, alone: true })
  assert.deepEqual(second.delivered, ['step:and round'])
  assert.equal(editorsTold(second.requests), 0)
  assert.equal(editorsTold(second.requests, 'and round'), 1)
  assert.deepEqual(second.snapshots.at(-1)?.userUpdates, [
    { text: SAID, reconciled: true },
    { text: 'and round', reconciled: true },
  ])
})

test('messages: one beside a failed node is decided when the editor keeps the graph', async () => {
  const r = await talk({
    during: 'build',
    node: (id) => (id === 'build' ? down() : undefined),
  })
  assert.equal(editorsTold(r.requests), 1)
  assert.deepEqual(r.delivered, [`step:${SAID}`])
  assert.deepEqual(r.undelivered, [])
})

test('messages: a queued one is on record without the keys the config keeps out', async () => {
  const r = await talk(
    {
      node: (id, _req, control) =>
        void (
          id === 'build' && control.send(SAID, { context: { page: 'the shop', token: 'hush' } })
        ),
    },
    { pageContext: { exclude: ['token'] } },
  )
  const queued = r.snapshots.find((s) => s.orchestrator?.queued) as IRunSnapshot
  assert.deepEqual(queued.orchestrator?.queued, [{ context: { page: 'the shop' } }])
  assert.equal(JSON.stringify(r.snapshots).includes('hush'), false)
})

test('messages: an editor that failed twice in a row is not asked about them again', async () => {
  const off = await talk({ during: 'build', graph: chain(5), editor: down })
  assert.equal(editorsTold(off.requests), 2)
  assert.deepEqual(off.delivered, [`final:${SAID}`])
  // An answer in between starts the count again.
  const r = await talk({
    during: 'build',
    graph: chain(5),
    editor: (n, control) => {
      if (n === 2) control.send('and round')
      return n === 2 ? undefined : down()
    },
  })
  assert.equal(editorsTold(r.requests), 2)
  assert.equal(editorsTold(r.requests, 'and round'), 2)
  assert.deepEqual(r.delivered, [`step:${SAID}`, 'final:and round'])
})

test('messages: a call made for another reason takes the message with it after two failures', async () => {
  const r = await talk(
    { during: 'build', graph: chain(5), editor: (n) => (n === 3 ? undefined : down()) },
    { orchestrator: { reviseOn: ['message', 'wave'] } },
  )
  assert.equal(editorsTold(r.requests), 3)
  assert.deepEqual(r.delivered, [`step:${SAID}`])
})

test('messages: "no edits left" is said once a run', async () => {
  const r = await talk({ during: 'build', graph: chain(4) }, { orchestrator: { maxEdits: 0 } })
  const said = ofType(r.events, 'log').filter((e) => e.message.includes('no edits left'))
  assert.equal(said.length, 1)
})

test('messages: several of them, and a failed node, are weighed in one call', async () => {
  const r = await talk({
    during: 'build',
    node: (id, _req, control) => {
      if (id !== 'build') return undefined
      control.send('and round')
      return { status: 401, text: 'no' }
    },
    editor: (n) => (n === 1 ? fixer() : undefined),
  })
  const asked = userOf(r.requests.find((q) => callOf(q) === 'editor') as IChatRequest)
  for (const event of ['node "build" (visit 1) failed', SAID, 'and round']) {
    assert.ok(asked.includes(event), event)
  }
  assert.equal(ofType(r.events, 'orchestrator.edit')[0].trigger, 'failure')
  assert.deepEqual(r.delivered, [`step:${SAID}`, 'step:and round'])
})

test('messages: a decided one keeps its page context, and is in the conversation', async () => {
  const kept: { role: string; content: unknown }[] = []
  const r = await talk(
    {
      node: (id, _req, control) => {
        if (id === 'build') control.send(SAID, { context: { page: 'the shop' } })
        return undefined
      },
    },
    {
      sessionId: 's1',
      memory: {
        load: async () => [],
        append: async (_id: string, m: { role: string; content: unknown }) => void kept.push(m),
        replace: async () => undefined,
        clear: async () => undefined,
      } as unknown as IAgentConfig['memory'],
    },
  )
  assert.deepEqual(r.delivered, [`step:${SAID}`])
  const of = ofType(r.events, 'page.context').filter((e) => e.at === 'message')
  assert.deepEqual(of[0]?.keys, ['page'])
  const at = r.snapshots.find((s) => s.userUpdates?.some((u) => u.reconciled))
  assert.ok(JSON.stringify(at?.pageContext).includes('the shop'))
  // One still queued keeps it too, on the checkpoint and after it.
  const queued = r.snapshots.find((s) => s.orchestrator?.queued) as IRunSnapshot
  assert.deepEqual(queued.orchestrator?.queued, [{ context: { page: 'the shop' } }])
  const again = await talk({ from: queued })
  assert.deepEqual(again.delivered, [`step:${SAID}`])
  assert.deepEqual(ofType(again.events, 'page.context').at(-1)?.keys, ['page'])
  const said = kept.filter((m) => m.role === 'user').map((m) => JSON.stringify(m.content))
  assert.ok(said.some((c) => c.includes(SAID)))
})

test('messages: delivered without persistence too', async () => {
  const r = await talk({ during: 'build' }, { persistence: undefined })
  assert.deepEqual(r.delivered, [`step:${SAID}`])
  assert.deepEqual(r.undelivered, [])
})

test('messages: with steerNodes the message is taken before the editor is asked, as before', async () => {
  const r = await talk(
    { during: 'build', editor: (_n, _c, stop) => stop() },
    { orchestrator: { steerNodes: true } },
  )
  const done = await talk(
    { during: 'build', editor: () => fixer() },
    { orchestrator: { steerNodes: true } },
  )
  const types = done.events.map((e) => e.type)
  assert.ok(types.indexOf('message.delivered') < types.indexOf('orchestrator.edit'))
  assert.equal(r.stopped, true)
  assert.deepEqual(r.delivered, [`step:${SAID}`])
  assert.deepEqual(r.undelivered, [])
})

// ── with the call journal ────────────────────────────────────────────────

test('messages: with a journal, a run stopped after the decision keeps it and the visits before it', async () => {
  const journal: IJournalEntry[] = []
  const first = await talk({
    during: 'build',
    journal,
    editor: (n) => (n === 1 ? fixer() : undefined),
    node: (id, _req, _c, stop) => {
      if (id === 'fixer') stop()
    },
  })
  assert.equal(first.stopped, true)
  assert.deepEqual(first.delivered, [`step:${SAID}`])
  const again = await talk({ from: first.snapshots.at(-1), journal })
  assert.deepEqual(again.calls, ['node:fixer', 'node:ship', 'synthesizer'])
  assert.deepEqual(again.delivered, [])
})

test('messages: the editor answer on record is replayed - the same decision, delivered once', async () => {
  // At the first boundary, or at one after decisions that are on record already.
  for (const earlier of [0, 1, 2]) {
    const journal: IJournalEntry[] = []
    const said = [SAID, 'and round', 'and big'][earlier]
    const ids = ['build', 'ship', 'third', 'last'].slice(0, earlier + 2)
    const first = await talk({
      during: 'build',
      journal,
      editor: (n) => (n === earlier + 1 ? fixer() : undefined),
      node: (id, _req, control) => {
        if (earlier > 0 && id === 'ship') control.send('and round')
        if (earlier > 1 && id === 'third') control.send('and big')
      },
      graph: {
        ...BUILD,
        nodes: ids.map((id) => node(id)),
        edges: ids.slice(1).map((to, i) => ({ from: ids[i], to })),
      },
      onEvent: stopAtAnswer(earlier + 1),
    })
    assert.equal(first.stopped, true)
    assert.deepEqual(first.undelivered, [said])
    const again = await talk({
      from: first.snapshots.at(-1),
      say: first.undelivered,
      journal,
      node: (id, _req, control) => void (id === 'fixer' && control.send('one more')),
    })
    assert.equal(editorsTold(again.requests, said), 0, 'answered from the record')
    // The next call is asked, after the one on record.
    assert.equal(again.calls.filter((c) => c === 'editor').length, 1)
    assert.equal(editorsTold(again.requests, 'one more'), 1)
    assert.equal(ofType(again.events, 'journal.diverged').length, 0)
    assert.deepEqual(again.delivered, [`step:${said}`, 'step:one more'])
    assert.deepEqual(again.undelivered, [])
  }
})

test("messages: a graph's node cannot park the run - the message waits for the editor as ever", async () => {
  const later = tool({
    description: 'Later',
    inputSchema: z.object({}),
    execute: async () => deferResult({ note: 'later' }),
  })
  const r = await talk(
    {
      during: 'build',
      journal: [],
      graph: { ...BUILD, nodes: [node('build', ['later']), node('ship')] },
      node: (id, req) =>
        id === 'build' && !hasToolResult(req)
          ? { toolCalls: [{ name: 'later', args: {} }] }
          : undefined,
    },
    { tools: { later } },
  )
  assert.equal(ofType(r.events, 'run.parked').length, 0)
  assert.equal(editorsTold(r.requests), 1)
  assert.deepEqual(r.delivered, [`step:${SAID}`])
})
