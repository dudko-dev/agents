import assert from 'node:assert/strict'
import test, { type TestContext } from 'node:test'
import { tool, type Tool, type ToolSet } from 'ai'
import { z } from 'zod'
import { createApprovalController } from '../src/approval.ts'
import { runContext, type IRunContext } from '../src/context.ts'
import {
  createAgent,
  createSubagentTool,
  createTaskBoard,
  createTaskDispatcher,
  createWebFetchTool,
  createWebSearchTool,
  markReadOnly,
  type AgentEvent,
  type IAgentConfig,
  type IEgressPolicy,
  type IJournalEntry,
  type IPersistence,
  type IRunSnapshot,
  type IToolApprovalConfig,
  type IToolApprovalRequest,
  type ToolApprovalDecision,
} from '../src/index.ts'
import { createSiteRun } from '../src/site-consent.ts'
import { wrapTool } from '../src/tool-wrap.ts'
import {
  startLocalOpenAI,
  toolResults,
  userOf,
  type IChatRequest,
  type IScriptedReply,
} from './helpers/openai-server.ts'
import { collect, config, ofType, planJson, stageOf, withLlm } from './helpers/loop.ts'
import { publicSites, type ISites } from './helpers/public-sites.ts'

// `egress.ask` end to end: a site off the allow list is put to the person, and every other rule of
// the egress policy holds as it did. Each guard here has a mutation check: break it, and a test
// here fails.

type Answer = (req: IToolApprovalRequest) => ToolApprovalDecision | Promise<ToolApprovalDecision>
type Out = { text: string; url: string }

const yes: Answer = () => true
const always: Answer = () => ({ approved: true, remember: true })
const no: Answer = () => ({ approved: false })

const policyOf = (sites: ISites, extra: IEgressPolicy = {}): IEgressPolicy => ({
  allow: ['listed.example'],
  ask: true,
  ca: sites.cert,
  lookup: sites.lookup,
  ...extra,
})

// The tool as the agent runs it: wrapped, with an approval controller, inside a run.
const harness = (
  policy: IEgressPolicy,
  answer: Answer | undefined,
  approval: Omit<IToolApprovalConfig, 'onRequest'> & {
    sanitize?: (name: string, input: unknown) => Promise<unknown>
  } = {},
) => {
  const events: AgentEvent[] = []
  const asked: IToolApprovalRequest[] = []
  const { sanitize, ...cfg } = approval
  const controller = createApprovalController(
    {
      ...cfg,
      ...(answer
        ? {
            onRequest: (req: IToolApprovalRequest) => {
              asked.push(req)
              return answer(req)
            },
          }
        : {}),
    },
    sanitize ? { sanitize } : {},
  )
  const wrapped = wrapTool('web_fetch', createWebFetchTool({ policy }), {
    approval: controller,
    maxToolOutputChars: 0,
  })
  let calls = 0
  // One run of the agent: its refusals are its own.
  const newRun = (extra: Partial<IRunContext> = {}) => {
    const store: IRunContext = {
      runId: 'r',
      startedAt: 0,
      sandboxDir: '/tmp/none',
      emit: (e) => events.push(e),
      sites: createSiteRun(),
      ...extra,
    }
    return (url: string, signal?: AbortSignal): Promise<Out> =>
      runContext.run(
        store,
        () =>
          (wrapped.execute as (i: unknown, o: unknown) => Promise<Out>)(
            { url },
            { toolCallId: `c${++calls}`, messages: [], ...(signal ? { abortSignal: signal } : {}) },
          ) as Promise<Out>,
      )
  }
  return { events, asked, controller, newRun, fetch: newRun() }
}

const sitesAsked = (asked: IToolApprovalRequest[]) => asked.map((r) => r.site?.url)
const refused = (p: Promise<unknown>, message: RegExp) => assert.rejects(p, message)

test('guard: off by default - an unlisted site is refused as before and nobody is asked', async (t) => {
  const sites = await publicSites(t)
  const { ask: _off, ...policy } = policyOf(sites)
  for (const p of [policy, { ...policy, ask: false }]) {
    const h = harness(p, yes)
    await refused(
      h.fetch('https://a.example/x'),
      /^EgressError: egress denied: a\.example is not on the allow list$/,
    )
    await refused(
      h.fetch('https://listed.example/to?u=https://a.example/'),
      /a\.example is not on the allow list/,
    )
    assert.equal(h.asked.length, 0)
    assert.ok(!sites.seen().some((s) => s.startsWith('a.example')))
  }
})

test('guard: with no allow list there is nothing to ask about - ask changes nothing', async (t) => {
  const sites = await publicSites(t)
  const h = harness(policyOf(sites, { allow: [] }), no)
  assert.equal((await h.fetch('https://a.example/x')).text, 'hello from a.example/x')
  // As without ask: not read-only, so the mode asks - about the call, not about a site.
  const gated = harness(policyOf(sites, { allow: [] }), no, { mode: 'ask-writes' })
  await refused(gated.fetch('https://a.example/y'), /denied by the user/)
  assert.deepEqual(
    gated.asked.map((r) => [r.site, r.readOnly]),
    [[undefined, false]],
  )
})

test('ask: the request names the site; a yes reaches it, and "once" is once', async (t) => {
  const sites = await publicSites(t)
  const h = harness(policyOf(sites), yes)
  const out = await h.fetch('https://A.example/x?q=1#frag')
  assert.equal(out.text, 'hello from a.example/x')
  assert.equal(out.url, 'https://a.example/x?q=1')
  const [req] = h.asked
  assert.equal(req.toolName, 'web_fetch')
  assert.equal(req.readOnly, true)
  assert.equal(req.toolCallId, 'c1')
  assert.deepEqual(req.input, { url: 'https://A.example/x?q=1#frag' })
  assert.deepEqual(req.site, { host: 'a.example', url: 'https://a.example/x?q=1' })
  const [event] = ofType(h.events, 'tool.approval-requested')
  assert.deepEqual(event.site, req.site)
  assert.equal(event.id, req.id)
  await h.fetch('https://a.example/x?q=1')
  assert.equal(h.asked.length, 2, 'asked again')
  // A listed site is never a question.
  await h.fetch('https://listed.example/z')
  assert.equal(h.asked.length, 2)
})

test('guard: "Always" is for that host alone, for the agent’s life, and is no tool grant', async (t) => {
  const sites = await publicSites(t)
  const kept: string[] = []
  const from: unknown[] = []
  const h = harness(
    policyOf(sites, {
      onAllowHost: (host, run) => {
        kept.push(host)
        from.push(run)
        throw new Error('the store is down')
      },
    }),
    always,
  )
  await h.fetch('https://a.example/1')
  await h.fetch('https://a.example/2')
  await h.newRun()('https://a.example/3')
  assert.equal(h.asked.length, 1)
  assert.deepEqual(kept, ['a.example'])
  assert.deepEqual(from, [{ runId: 'r' }], 'the run that asked')
  assert.equal(h.controller.remembered.size, 0, 'never "always allow web_fetch"')
  await h.fetch('https://b.example/1')
  assert.deepEqual(sitesAsked(h.asked), ['https://a.example/1', 'https://b.example/1'])
})

test('guard: a "no" is kept for the run - nothing is sent, and it is not asked again', async (t) => {
  const sites = await publicSites(t)
  const h = harness(policyOf(sites), () => ({ approved: false, reason: 'not that one' }))
  await refused(
    h.fetch('https://a.example/1'),
    /the person declined a\.example: not that one\. Do not retry/,
  )
  await refused(h.fetch('https://a.example/2'), /already declined a\.example in this run/)
  assert.equal(h.asked.length, 1)
  assert.equal(sites.hits.length, 0)
  assert.deepEqual(sites.looked, [], 'not even looked up')
  await refused(h.newRun()('https://a.example/1'), /declined a\.example/)
  assert.equal(h.asked.length, 2, 'another run asks')
})

test('guard: after three "no"s a run asks about no more sites', async (t) => {
  const sites = await publicSites(t)
  const h = harness(policyOf(sites), no)
  for (const host of ['a', 'b', 'c']) {
    await refused(h.fetch(`https://${host}.example/`), /declined/)
  }
  await refused(
    h.fetch('https://d.example/'),
    /declined 3 sites in this run: no more are asked about/,
  )
  assert.equal(h.asked.length, 3)
})

test('guard: nobody to ask, a failed handler and no answer in time are refusals', async (t) => {
  const sites = await publicSites(t)
  const none = harness(policyOf(sites), undefined)
  await refused(none.fetch('https://a.example/'), /there is nobody to ask/)
  const [resolved] = ofType(none.events, 'tool.approval-resolved')
  assert.deepEqual([resolved.approved, resolved.automatic], [false, true])

  const failing = harness(policyOf(sites), () => {
    throw new Error('the UI is gone')
  })
  await refused(failing.fetch('https://a.example/'), /got no answer: approval handler failed/)

  const silent = harness(policyOf(sites), () => new Promise<never>(() => {}), { timeoutMs: 30 })
  await refused(silent.fetch('https://a.example/'), /got no answer: no decision within 30ms/)
  assert.equal(sites.hits.length, 0)

  // A stop of the run while the person decides is a stop, not an answer.
  const waiting = harness(policyOf(sites), () => new Promise<never>(() => {}))
  const ac = new AbortController()
  const call = waiting.fetch('https://a.example/', ac.signal)
  setTimeout(() => ac.abort(new Error('stopped by the host')), 20)
  await refused(call, /stopped by the host/)
})

test('guard: no mode and no rule answers the question; a deny leaves nothing to ask', async (t) => {
  const sites = await publicSites(t)
  for (const approval of [
    {},
    { mode: 'autopilot' as const },
    { mode: 'read-only' as const },
    { mode: 'ask-all' as const },
    { rules: { web_fetch: 'allow' as const } },
    { rules: { web_fetch: 'ask' as const } },
  ]) {
    const h = harness(policyOf(sites), yes, approval)
    await h.fetch('https://a.example/')
    // One card: the question about the site is the call's consent too.
    assert.deepEqual(sitesAsked(h.asked), ['https://a.example/'], JSON.stringify(approval))
    const declined = harness(policyOf(sites), no, approval)
    await refused(declined.fetch('https://a.example/'), /declined a\.example/)
    // Already declined: refused at once, with no card about the call either.
    await refused(declined.fetch('https://a.example/'), /already declined a\.example/)
    assert.equal(declined.asked.length, 1)
  }
  const denied = harness(policyOf(sites), yes, { rules: { web_fetch: 'deny' } })
  await refused(denied.fetch('https://a.example/'), /denied by rule "web_fetch"/)
  assert.equal(denied.asked.length, 0)
})

test('guard: what the policy refuses anyway is never a question', async (t) => {
  const sites = await publicSites(t)
  for (const extra of [{}, { allowPrivateNetwork: true }]) {
    const h = harness(policyOf(sites, { deny: ['d.example'], ...extra }), yes)
    for (const url of [
      'http://a.example/',
      'https://user:pw@a.example/',
      'https://a.example:8443/',
      'https://d.example/',
      'https://127.0.0.1/',
      'https://[::1]/',
      'https://10.0.0.5/',
      'https://169.254.169.254/latest/meta-data/',
      'https://localhost/',
      'https://intranet/',
      'https://printer.local/',
      'https://metadata.google.internal/',
      'https://box.home.arpa/',
      'not a url',
    ]) {
      await assert.rejects(h.fetch(url), url)
    }
    assert.equal(h.asked.length, 0)
  }
  assert.equal(sites.hits.length, 0)
})

test('guard: nothing is looked up before the yes; a private answer is refused after it', async (t) => {
  const sites = await publicSites(t)
  const before: number[] = []
  const h = harness(
    // Private networks allowed: a site a person said yes to is still a public one.
    policyOf(sites, { allowPrivateNetwork: true }),
    () => {
      before.push(sites.looked.length)
      return true
    },
  )
  await refused(h.fetch('https://rebind.example/'), /resolves to, a non-public address/)
  assert.deepEqual(before, [0])
  assert.deepEqual(sites.looked, ['rebind.example'])
  assert.equal(sites.hits.length, 0)
})

test('guard: a redirect to a site off the list is asked about like the first', async (t) => {
  const sites = await publicSites(t)
  const answers: Record<string, boolean> = { 'a.example': true, 'b.example': false }
  const h = harness(policyOf(sites), (req) => answers[req.site!.host] ?? true)
  const to = (from: string, target: string) => `https://${from}/to?u=${encodeURIComponent(target)}`

  await refused(h.fetch(to('listed.example', 'https://b.example/secret')), /declined b\.example/)
  assert.deepEqual(sitesAsked(h.asked), ['https://b.example/secret'])
  assert.deepEqual(sites.seen(), ['listed.example/to'])
  assert.deepEqual(h.asked[0].input, { url: to('listed.example', 'https://b.example/secret') })

  sites.hits.length = 0
  h.asked.length = 0
  const out = await h.newRun()(to('listed.example', 'https://a.example/page#x'))
  assert.equal(out.text, 'hello from a.example/page')
  assert.equal(out.url, 'https://a.example/page')
  assert.deepEqual(sitesAsked(h.asked), ['https://a.example/page'])

  // Each further hop to another host again - and the first yes covers the first host only.
  sites.hits.length = 0
  h.asked.length = 0
  const chain = to('a.example', to('c.example', 'https://b.example/end'))
  await refused(h.newRun()(chain), /declined b\.example/)
  assert.deepEqual(
    h.asked.map((r) => r.site!.host),
    ['a.example', 'c.example', 'b.example'],
  )
  assert.deepEqual(sites.seen(), ['a.example/to', 'c.example/to'])

  // Within the hosts of the call: a hop back asks nothing.
  sites.hits.length = 0
  h.asked.length = 0
  await h.newRun()(to('a.example', to('a.example', 'https://a.example/done')))
  assert.equal(h.asked.length, 1)
  assert.deepEqual(sites.seen(), ['a.example/to', 'a.example/to', 'a.example/done'])
})

test('guard: a redirect to what is never asked about is refused without a question', async (t) => {
  const sites = await publicSites(t)
  const h = harness(policyOf(sites, { deny: ['d.example'], allowPrivateNetwork: false }), yes)
  for (const [target, why] of [
    ['https://127.0.0.1/', /not on the allow list|non-public/],
    ['https://169.254.169.254/', /not on the allow list|non-public/],
    ['https://db.internal/', /not on the allow list/],
    ['http://a.example/', /may not downgrade/],
    ['https://a.example:8443/', /port 8443 is not allowed/],
    ['https://d.example/', /on the deny list/],
  ] as const) {
    await refused(h.fetch(`https://listed.example/to?u=${encodeURIComponent(target)}`), why)
  }
  assert.equal(h.asked.length, 0)
  assert.ok(sites.seen().every((s) => s === 'listed.example/to'))
})

test('guard: the redirect limit counts over the asked hops', async (t) => {
  const sites = await publicSites(t)
  const to = (from: string, target: string) => `https://${from}/to?u=${encodeURIComponent(target)}`
  const url = to('listed.example', to('a.example', to('b.example', 'https://c.example/')))
  const h = harness(policyOf(sites, { maxRedirects: 2 }), yes)
  await refused(h.fetch(url), /more than 2 redirects/)
  assert.deepEqual(sites.seen(), ['listed.example/to', 'a.example/to', 'b.example/to'])
  assert.deepEqual(
    h.asked.map((r) => r.site!.host),
    ['a.example', 'b.example'],
  )
  sites.hits.length = 0
  assert.equal((await harness(policyOf(sites), yes).fetch(url)).text, 'hello from c.example/')
})

test('guard: "Always" for a redirect’s host is kept and used; parallel calls ask once', async (t) => {
  const sites = await publicSites(t)
  const kept: string[] = []
  // The calls that wait for another's question stop the step's clock as the asking one does.
  let paused = 0
  let resumed = 0
  const h = harness(policyOf(sites, { onAllowHost: (x) => void kept.push(x) }), async () => {
    // Answered once all three wait: the redirected ones need their first answer before that.
    for (let i = 0; i < 500 && paused < 3; i++) {
      await new Promise((r) => setTimeout(r, 10))
    }
    return { approved: true, remember: true }
  })
  const url = 'https://listed.example/to?u=https://a.example/x'
  const clock = { paused: false, pause: () => (paused++, () => void resumed++) }
  const fetch = h.newRun({ state: { clock, toolCalls: 0 } as never })
  const out = await Promise.all([fetch(url), fetch(url), fetch('https://a.example/x')])
  assert.deepEqual([paused, resumed], [3, 3])
  assert.deepEqual(
    out.map((o) => o.text),
    Array(3).fill('hello from a.example/x'),
  )
  assert.equal(h.asked.length, 1)
  assert.deepEqual(kept, ['a.example'])
})

test('guard: a yes to one call’s question about a site still leaves another call to the gate', async (t) => {
  const sites = await publicSites(t)
  const h = harness(
    policyOf(sites),
    async (req) => {
      await new Promise((r) => setTimeout(r, 30))
      return Boolean(req.site)
    },
    { mode: 'ask-all' },
  )
  const [first, second] = await Promise.allSettled([
    h.fetch('https://a.example/x'),
    h.fetch('https://a.example/x'),
  ])
  assert.equal(first.status, 'fulfilled')
  // The second was not asked about the site, so "ask-all" asks about the call itself.
  assert.equal(second.status, 'rejected')
  assert.deepEqual(
    h.asked.map((r) => Boolean(r.site)),
    [true, false],
  )
})

test('guard: the time a person takes is not the fetch’s, nor the step’s', async (t) => {
  const sites = await publicSites(t)
  let paused = 0
  let resumed = 0
  const clock = {
    paused: false,
    pause: () => {
      paused++
      return () => void resumed++
    },
  }
  const h = harness(policyOf(sites, { timeoutMs: 1500 }), async () => {
    await new Promise((r) => setTimeout(r, 1800))
    return true
  })
  const fetch = h.newRun({ state: { clock, toolCalls: 0 } as never })
  const out = await fetch('https://listed.example/to?u=https://a.example/')
  assert.equal(out.text, 'hello from a.example/')
  assert.deepEqual([paused, resumed], [1, 1])
})

test('guard: inputSanitizer covers the address of the question as it covers the input', async (t) => {
  const sites = await publicSites(t)
  const sanitize = async (_name: string, input: unknown): Promise<unknown> =>
    JSON.parse(JSON.stringify(input).replace(/token=[a-z0-9]+/g, 'token=***'))
  const h = harness(policyOf(sites), yes, { sanitize })
  await h.fetch('https://a.example/x?token=s3cret')
  assert.equal(h.asked[0].site!.url, 'https://a.example/x?token=***')
  assert.ok(!JSON.stringify([h.asked, h.events]).includes('s3cret'))
  assert.equal(sites.hits[0].url, '/x?token=s3cret', 'what is fetched is the address itself')

  // Nothing left of the url: the origin is all that is shown.
  const gone = harness(policyOf(sites), yes, { sanitize: async () => '[redacted]' })
  await gone.fetch('https://a.example/x?token=s3cret')
  assert.deepEqual(gone.asked[0].site, { host: 'a.example', url: 'https://a.example/' })
})

test('guard: a fetch of the host’s own asks nothing, and the tool run outside an agent has nobody to ask', async (t) => {
  const sites = await publicSites(t)
  const own = createWebFetchTool({
    policy: policyOf(sites),
    fetch: async () => new Response('mine', { headers: { 'content-type': 'text/plain' } }),
  })
  const approval = createApprovalController({ onRequest: () => assert.fail('asked') })
  const wrapped = wrapTool('web_fetch', own, { approval, maxToolOutputChars: 0 })
  const options = { toolCallId: 'c', messages: [] }
  const exec = (x: Tool, url: string) =>
    (x.execute as (i: unknown, o: unknown) => Promise<Out>)({ url }, options)
  assert.equal((await exec(wrapped, 'https://a.example/')).text, 'mine')

  const bare = createWebFetchTool({ policy: policyOf(sites) })
  await refused(exec(bare, 'https://a.example/'), /not on the allow list/)
  await refused(
    exec(bare, 'https://listed.example/to?u=https://a.example/'),
    /a\.example is not on the allow list, and there is nobody to ask/,
  )
  // An answerer that gives no answer (and no "Always") leaves the refusal standing.
  await refused(
    (bare.execute as (i: unknown, o: unknown) => Promise<Out>)(
      { url: 'https://listed.example/to?u=https://a.example/' },
      { ...options, egressAsk: async () => undefined },
    ),
    /a\.example is not on the allow list/,
  )
  assert.deepEqual(sites.seen(), ['listed.example/to', 'listed.example/to'])
})

test('web_search: with ask a result off the list is kept, unless a yes could not open it', async () => {
  const results = [
    'https://listed.example/a',
    'https://a.example/b',
    'http://a.example/c',
    'https://10.0.0.1/d',
    'https://db.internal/e',
    'https://d.example/f',
  ].map((url) => ({ title: url, url, snippet: '' }))
  const found = async (egress: IEgressPolicy) => {
    const t = createWebSearchTool({ search: { engine: async () => results }, egress })
    const out = (await (t.execute as (i: unknown, o: unknown) => Promise<unknown>)(
      { query: 'q' },
      { toolCallId: 'c', messages: [] },
    )) as { results: { url: string }[] }
    return out.results.map((r) => r.url)
  }
  const policy = { allow: ['listed.example'], deny: ['d.example'] }
  assert.deepEqual(await found(policy), ['https://listed.example/a'])
  assert.deepEqual(await found({ ...policy, ask: true }), [
    'https://listed.example/a',
    'https://a.example/b',
  ])
})

// ── in a run ─────────────────────────────────────────────────────────────────────────────────────

// The executor fetches `urls` one after another; a helper (its task marked HELPER) its own.
const script =
  (urls: string[], helper: { tool: string; urls: string[] } | undefined = undefined) =>
  (req: IChatRequest): IScriptedReply => {
    const stage = stageOf(req)
    if (stage === 'planner') {
      return { text: planJson([{ id: 's1' }]) }
    }
    if (stage === 'replanner') {
      return { text: JSON.stringify({ mode: 'finish', reason: 'done' }) }
    }
    if (stage !== 'executor') {
      return { text: 'All done.' }
    }
    const child = userOf(req).includes('HELPER-TASK')
    const round = req.messages.filter((m) => m.role === 'assistant').length
    const calls = child ? (helper?.urls ?? []) : urls
    if (round < calls.length) {
      return { toolCalls: [{ name: 'web_fetch', args: { url: calls[round] } }] }
    }
    if (!child && helper && round === calls.length) {
      return { toolCalls: [{ name: helper.tool, args: { task: 'HELPER-TASK' } }] }
    }
    return { text: 'Step done.' }
  }

test('ask in a run: the events, the answer and what the model reads', async (t) => {
  const sites = await publicSites(t)
  await withLlm(script(['https://a.example/x', 'https://b.example/y']), async ({ llm, open }) => {
    const asked: IToolApprovalRequest[] = []
    const agent = await open(
      config(llm.baseURL, {
        egress: policyOf(sites),
        maxStepsPerTask: 6,
        toolApproval: {
          onRequest: (req) => {
            asked.push(req)
            return req.site!.host === 'a.example'
          },
        },
      }),
    )
    const { events, onEvent } = collect()
    const result = await agent.run({ input: 'read', onEvent })
    assert.deepEqual(
      result.trace[0].toolCalls.map((c) => c.ok),
      [true, false],
    )
    assert.deepEqual(sitesAsked(asked), ['https://a.example/x', 'https://b.example/y'])
    assert.equal(asked[0].step?.id, 's1')
    assert.equal(asked[0].runId, ofType(events, 'tool.approval-requested')[0].runId)
    assert.deepEqual(
      ofType(events, 'egress.request').map((e) => [e.url, e.allowed]),
      [
        ['https://a.example/x', true],
        ['https://b.example/y', false],
      ],
    )
    const last = llm.requests.filter((r) => stageOf(r) === 'executor').at(-1)!
    assert.match(toolResults(last).join(' '), /hello from a\.example/)
    assert.match(toolResults(last).join(' '), /the person declined b\.example/)
    assert.match(
      JSON.stringify(llm.requests.find((r) => stageOf(r) === 'executor')),
      /the person is asked about another public https site and may refuse/,
    )
  })
})

test('guard: a run started inside a run keeps the refusals - an in-process subagent does not ask again', async (t) => {
  const sites = await publicSites(t)
  await withLlm(
    script(['https://a.example/x'], { tool: 'ask_child', urls: ['https://a.example/y'] }),
    async ({ llm, open }) => {
      const asked: string[] = []
      const onRequest = (req: IToolApprovalRequest) => {
        asked.push(req.site!.url)
        return false
      }
      const child = createSubagentTool({
        name: 'ask_child',
        description: 'A helper.',
        isolation: 'in-process',
        config: config(llm.baseURL, { egress: policyOf(sites), toolApproval: { onRequest } }),
      })
      const agent = await open(
        config(llm.baseURL, {
          egress: policyOf(sites),
          tools: { ask_child: markReadOnly(child) },
          maxStepsPerTask: 6,
          toolApproval: { onRequest },
        }),
      )
      const { events, onEvent } = collect()
      await agent.run({ input: 'read', onEvent })
      assert.deepEqual(asked, ['https://a.example/x'])
      assert.match(JSON.stringify(events), /already declined a\.example in this run/)
      // A later run of the same agent asks again.
      await agent.run({ input: 'read', onEvent: () => {} })
      assert.equal(asked.length, 2)
    },
  )
  assert.equal(sites.hits.length, 0)
})

test('guard: a helper the model started asks through the run, marked as the helper, and shares the answers', async (t) => {
  const sites = await publicSites(t)
  await withLlm(
    script(['https://a.example/x'], {
      tool: 'spawn_subagent',
      urls: ['https://a.example/y', 'https://b.example/z'],
    }),
    async ({ llm, open }) => {
      const asked: IToolApprovalRequest[] = []
      const agent = await open(
        config(llm.baseURL, {
          egress: policyOf(sites),
          subagents: { dynamic: true },
          maxStepsPerTask: 8,
          toolApproval: {
            onRequest: (req) => {
              asked.push(req)
              return false
            },
          },
        }),
      )
      await agent.run({ input: 'read' })
      assert.deepEqual(sitesAsked(asked), ['https://a.example/x', 'https://b.example/z'])
      assert.equal(asked[0].subagent, undefined)
      assert.equal(asked[1].subagent?.depth, 1)
    },
  )
  assert.equal(sites.hits.length, 0)
})

test('guard: a worker subagent cannot ask - refused, never silently allowed', async (t) => {
  const sites = await publicSites(t)
  await withLlm(
    script([], { tool: 'ask_worker', urls: ['https://a.invalid/y'] }),
    async ({ llm, open }) => {
      const worker = createSubagentTool({
        name: 'ask_worker',
        description: 'A helper in a thread.',
        isolation: 'worker',
        config: config(llm.baseURL, {
          egress: { allow: ['listed.example'], ask: true },
          toolApproval: { mode: 'autopilot' },
        }),
      })
      let asked = 0
      const agent = await open(
        config(llm.baseURL, {
          tools: { ask_worker: markReadOnly(worker) },
          toolApproval: {
            onRequest: () => {
              asked++
              return true
            },
          },
        }),
      )
      const { events, onEvent } = collect()
      await agent.run({ input: 'read', onEvent })
      assert.match(
        JSON.stringify(events),
        /a\.invalid is not on the allow list, and there is nobody to ask/,
      )
      assert.equal(asked, 0)
    },
  )
})

test('guard: a host web_fetch lent to a worker is judged without a question', async (t) => {
  const sites = await publicSites(t)
  await withLlm(
    script([], {
      tool: 'ask_worker',
      urls: ['https://a.example/y', 'https://listed.example/to?u=https://b.example/'],
    }),
    async ({ llm, open }) => {
      const worker = createSubagentTool({
        name: 'ask_worker',
        description: 'A helper in a thread.',
        isolation: 'worker',
        config: config(llm.baseURL, { maxStepsPerTask: 6 }),
        tools: { web_fetch: createWebFetchTool({ policy: policyOf(sites) }) },
      })
      let asked = 0
      const agent = await open(
        config(llm.baseURL, {
          tools: { ask_worker: markReadOnly(worker) },
          toolApproval: {
            onRequest: () => {
              asked++
              return true
            },
          },
        }),
      )
      const { events, onEvent } = collect()
      await agent.run({ input: 'read', onEvent })
      assert.match(JSON.stringify(events), /a\.example is not on the allow list/)
      assert.match(
        JSON.stringify(events),
        /b\.example is not on the allow list, and there is nobody to ask/,
      )
      assert.equal(asked, 0)
    },
  )
  assert.deepEqual(sites.seen(), ['listed.example/to'])
})

test('a site the person refused is no failed lookup of a task, one nobody answered for is', async (t) => {
  const sites = await publicSites(t)
  // The executor's rounds, each a list of addresses fetched at once.
  const inRounds =
    (rounds: string[][]) =>
    (req: IChatRequest): IScriptedReply => {
      const round = req.messages.filter((m) => m.role === 'assistant').length
      if (stageOf(req) !== 'executor' || !rounds[round]) {
        return script([])(req)
      }
      return { toolCalls: rounds[round].map((url) => ({ name: 'web_fetch', args: { url } })) }
    }
  const told = async (rounds: string[][], onRequest: Onrequest, timeoutMs?: number) => {
    let out: unknown
    await withLlm(inRounds(rounds), async ({ llm, open }) => {
      const agent = await open(
        config(llm.baseURL, {
          egress: policyOf(sites),
          maxStepsPerTask: 6,
          toolApproval: { onRequest, ...(timeoutMs ? { timeoutMs } : {}) },
        }),
      )
      const board = createTaskBoard({ agent })
      const dispatcher = createTaskDispatcher({ board, tools: () => agent.listTools() })
      const { id } = await dispatcher.execute('task_start', {
        title: 'Read',
        instructions: 'Read.',
      })
      await board.wait(id as string)
      const { task } = await dispatcher.execute('task_status', { id })
      out = [task?.trouble, task?.calls.reads.refused, task?.calls.reads.failed]
    })
    return out
  }
  const a = 'https://a.example/1'
  const refuse: Onrequest = () => false
  assert.deepEqual(await told([[a]], refuse), [undefined, 1, 0])
  // Another address of the site, at once and later: refused with it, without a question.
  const more = [[a, 'https://a.example/2'], ['https://a.example/3']]
  assert.deepEqual(await told(more, refuse), [undefined, 3, 0])
  // What the policy refuses by itself is not the person's.
  assert.deepEqual(await told([[a], ['http://b.example/']], refuse), [['failed-lookups'], 1, 1])
  const nobody: Onrequest = () => new Promise<never>(() => {})
  assert.deepEqual(await told([[a]], nobody, 50), [['failed-lookups'], undefined, 1])
  assert.equal(sites.hits.length, 0)
})

// ── parked (persistence.journal) ─────────────────────────────────────────────────────────────────

const journalStore = (): IPersistence => {
  const saved = new Map<string, IRunSnapshot>()
  const journal = new Map<string, IJournalEntry[]>()
  const write = (s: IRunSnapshot) => void saved.set(s.runId, structuredClone(s))
  return {
    onRunStart: write,
    onStepComplete: write,
    onRunResume: write,
    onRunPark: write,
    onRunComplete: write,
    loadRun: (runId) => structuredClone(saved.get(runId) ?? null),
    journal: {
      append: (runId, entry) => {
        const list = journal.get(runId) ?? []
        list.push(JSON.parse(JSON.stringify(entry)) as IJournalEntry)
        journal.set(runId, list)
      },
      load: (runId) => structuredClone(journal.get(runId) ?? []),
    },
  }
}

type Onrequest = NonNullable<IToolApprovalConfig['onRequest']>
const parkable = (
  baseURL: string,
  sites: ISites,
  persistence: IPersistence,
  onRequest: Onrequest,
): IAgentConfig =>
  config(baseURL, {
    persistence,
    egress: policyOf(sites),
    maxStepsPerTask: 6,
    toolApproval: { onRequest },
  })

test('park: a question about a site waits in the journal; its answer is for that site alone', async (t) => {
  // Where `/moving` leads: it changes between the park and the resume.
  let target = 'https://b.example/one'
  const sites = await publicSites(t, (_req, res, hit) => {
    if (hit.path !== '/moving') return false
    res.writeHead(302, { location: target }).end()
    return true
  })
  await withLlm(script(['https://listed.example/moving']), async ({ llm, open }) => {
    const persistence = journalStore()
    const asked: IToolApprovalRequest[] = []
    const onRequest: Onrequest = (req) => {
      asked.push(req)
      return { park: true }
    }
    const first = await open(parkable(llm.baseURL, sites, persistence, onRequest))
    const parked = await first.run({ input: 'read' })
    const item = parked.parked!.items[0]
    assert.equal(item.kind, 'approval')
    const { request } = item as { request: IToolApprovalRequest }
    assert.deepEqual(request.site, { host: 'b.example', url: 'https://b.example/one' })

    // The page now leads elsewhere: the yes given for b.example opens nothing else.
    target = 'https://c.example/two'
    const second = await open(parkable(llm.baseURL, sites, persistence, onRequest))
    const again = await second.run({
      input: '',
      resumeFromRunId: parked.parked!.runId,
      answers: { [item.id]: true },
    })
    const next = again.parked!.items[0] as { id: string; request: IToolApprovalRequest }
    assert.notEqual(next.id, item.id)
    assert.equal(next.request.site!.host, 'c.example')
    assert.ok(!sites.seen().some((s) => s.startsWith('c.example')))

    const third = await open(parkable(llm.baseURL, sites, persistence, onRequest))
    const done = await third.run({
      input: '',
      resumeFromRunId: parked.parked!.runId,
      answers: { [next.id]: true },
    })
    assert.equal(done.parked, undefined)
    assert.equal(done.trace[0].toolCalls[0].ok, true)
    assert.equal(sites.seen().filter((s) => s === 'c.example/two').length, 1)
  })
})

test('guard: under the journal the "no"s of a run still count', async (t) => {
  const sites = await publicSites(t)
  const urls = ['a', 'b', 'c', 'd'].map((h) => `https://${h}.example/`)
  await withLlm(script(urls), async ({ llm, open }) => {
    const asked: string[] = []
    const onRequest: Onrequest = (req) => {
      asked.push(req.site!.host)
      return false
    }
    const agent = await open(parkable(llm.baseURL, sites, journalStore(), onRequest))
    const { events, onEvent } = collect()
    await agent.run({ input: 'read', onEvent })
    assert.deepEqual(asked, ['a.example', 'b.example', 'c.example'])
    assert.match(JSON.stringify(events), /declined 3 sites in this run/)
  })
})

test('guard: under the journal every call asks its own question, so each answer is its own', async (t) => {
  const sites = await publicSites(t)
  const urls = ['https://a.example/x', 'https://a.example/x']
  const both = (req: IChatRequest): IScriptedReply =>
    stageOf(req) === 'executor' && !req.messages.some((m) => m.role === 'assistant')
      ? { toolCalls: urls.map((url) => ({ name: 'web_fetch', args: { url } })) }
      : script([])(req)
  await withLlm(both, async ({ llm, open }) => {
    const persistence = journalStore()
    const onRequest: Onrequest = () => ({ park: true })
    const first = await open(parkable(llm.baseURL, sites, persistence, onRequest))
    const parked = await first.run({ input: 'read' })
    const [one, two] = parked.parked!.items.map((i) => i.id)
    assert.ok(one && two && one !== two, 'two questions')

    const second = await open(parkable(llm.baseURL, sites, persistence, onRequest))
    const done = await second.run({
      input: '',
      resumeFromRunId: parked.parked!.runId,
      answers: { [one]: true, [two]: false },
    })
    assert.equal(done.parked, undefined)
    // One yes, one no: each call got its own, whichever asked first.
    assert.deepEqual(done.trace[0].toolCalls.map((c) => c.ok).sort(), [false, true])
    assert.equal(sites.hits.length, 1, 'the call answered "no" sent nothing')
  })
})

// A schedule's run is given its tools with the person's yes (toolGrantApproved). That yes is to a
// list of names: a site off the allow list is still the person's to open, and nobody may be
// watching, so the question has no time limit.
test('guard: the yes to a run’s tool list is no yes to a site off the allow list', async (t) => {
  const sites = await publicSites(t)
  for (const mode of ['autopilot', 'ask-writes'] as const) {
    const h = harness(policyOf(sites), no, { mode })
    const granted = h.newRun({
      state: { toolGrant: new Set(['web_fetch']), toolGrantApproved: true } as never,
    })
    await refused(granted('https://a.example/x'), /./)
    assert.deepEqual(sitesAsked(h.asked), ['https://a.example/x'])
    assert.equal(h.asked[0].beyondGrant, undefined)
    assert.ok(!sites.seen().some((s) => s.startsWith('a.example')))
  }
})

test('guard: in a run with a grant a site question waits for the person, however long', async (t) => {
  const sites = await publicSites(t)
  const late = () => new Promise<boolean>((done) => setTimeout(done, 80, true))
  for (const [granted, beyond] of [
    [[], true],
    [['web_fetch'], undefined],
  ] as const) {
    const h = harness(policyOf(sites), late, { timeoutMs: 20 })
    const fetch = h.newRun({ state: { toolGrant: new Set<string>(granted) } as never })
    assert.equal((await fetch('https://a.example/x')).text, 'hello from a.example/x')
    assert.equal(h.asked[0].beyondGrant, beyond)
    assert.equal(ofType(h.events, 'tool.approval-requested')[0].beyondGrant, beyond)
  }
})
