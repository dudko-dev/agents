import assert from 'node:assert/strict'
import test from 'node:test'
import { z } from 'zod'
import {
  createAgent,
  createTaskBoard,
  createTaskDispatcher,
  createGuardedFetch,
  createSubagentTool,
  createWebFetchTool,
  defineTool,
  resolveEgressPolicy,
  type Agent,
  type AgentEvent,
  type IEgressPolicy,
  type RunOptions,
  type RunResult,
  type SiteRunSource,
  type ToolApprovalContext,
  type ToolApprovalDecision,
  type ToolApprovalMode,
  type ToolApprovalRequest,
} from '../dist/index.js'
import { scriptedModel, stageOf, type CallInfo, type Reply } from './helpers/scripted-model.ts'

// `egress.ask`: web_fetch of a host off the allow list is asked of the person instead of refused.
// A security boundary - every test named `guard: ...` fails when its guard is taken out.

const LISTED = 'docs.example.com'

// A fetch that answers every request and records what a page would have been asked to do.
const web = (answer?: (url: string) => Response) => {
  const seen: { url: string; redirect?: string }[] = []
  const fetchImpl = (async (input: unknown, init?: RequestInit) => {
    const url = String(input)
    seen.push({ url, redirect: init?.redirect })
    return (
      answer?.(url) ?? new Response(`page of ${url}`, { headers: { 'content-type': 'text/plain' } })
    )
  }) as typeof fetch
  return { seen, urls: () => seen.map((s) => s.url), fetchImpl }
}

/** A response that says it came from another address, as one a gateway followed there does. */
const cameFrom = (url: string): Response => {
  const res = new Response('followed', { headers: { 'content-type': 'text/plain' } })
  Object.defineProperty(res, 'url', { value: url })
  return res
}

// The executor calls web_fetch round by round: the addresses of one round at once.
const reading =
  (rounds: string[][], extra: Record<string, (info: CallInfo) => Reply> = {}) =>
  (info: CallInfo): Reply => {
    const stage = stageOf(info)
    if (extra[stage]) return extra[stage](info)
    if (stage === 'planner') {
      return { text: JSON.stringify({ thought: 'read', steps: [{ description: 'Read' }] }) }
    }
    if (stage === 'executor') {
      const round = rounds[info.toolResults]
      return round
        ? { toolCalls: round.map((url) => ({ name: 'web_fetch', args: { url } })) }
        : { text: 'Read.' }
    }
    return { text: 'Done.' }
  }

type Answer = (
  req: ToolApprovalRequest,
  n: number,
  ctx: ToolApprovalContext,
) => ToolApprovalDecision | Promise<ToolApprovalDecision>

const once: Answer = () => true
const always: Answer = () => ({ approved: true, remember: true })
const no: Answer = () => false

interface Setup {
  rounds: string[][]
  answer?: Answer
  egress?: Partial<IEgressPolicy>
  mode?: ToolApprovalMode
  rules?: Record<string, 'allow' | 'ask' | 'deny'>
  timeoutMs?: number
  respond?: (url: string) => Response
}

const setup = async (s: Setup) => {
  const net = web(s.respond)
  const asked: ToolApprovalRequest[] = []
  const open = { now: 0, most: 0 }
  const kept: string[] = []
  const answer = s.answer
  const model = scriptedModel(reading(s.rounds))
  const agent = await createAgent({
    model: model.model,
    egress: {
      allow: [LISTED],
      ask: true,
      fetch: net.fetchImpl,
      onAllowHost: (host) => void kept.push(host),
      ...s.egress,
    },
    toolApproval: {
      ...(s.mode ? { mode: s.mode } : {}),
      ...(s.rules ? { rules: s.rules } : {}),
      ...(s.timeoutMs !== undefined ? { timeoutMs: s.timeoutMs } : {}),
      ...(answer
        ? {
            onRequest: async (req, ctx) => {
              asked.push(req)
              open.now += 1
              open.most = Math.max(open.most, open.now)
              try {
                // Long enough for every call of a round to reach its question.
                await new Promise((r) => setTimeout(r, 5))
                return await answer(req, asked.length, ctx)
              } finally {
                open.now -= 1
              }
            },
          }
        : {}),
    },
  })
  return { agent, net, asked, open, kept, model }
}

const run = async (agent: Agent, opts: RunOptions = {}) => {
  const events: AgentEvent[] = []
  const result = await agent.run('read the pages', { ...opts, onEvent: (e) => events.push(e) })
  return { result, events }
}

const calls = (result: RunResult) =>
  result.trace[0].toolCalls.map((c) => {
    const out = c.output as { message?: string; text?: string } | string
    return {
      url: (c.input as { url: string }).url,
      ok: c.ok,
      said: typeof out === 'string' ? out : (out.message ?? out.text ?? ''),
    }
  })

const read = async (s: Setup) => {
  const x = await setup(s)
  const { result, events } = await run(x.agent)
  return { ...x, result, events, calls: calls(result) }
}

// ── off unless asked for ─────────────────────────────────────────────────────

test('a site the person refused is no failed lookup of a task, one nobody answered for is', async () => {
  const told = async (s: Setup) => {
    const { agent } = await setup(s)
    const board = createTaskBoard({ agent })
    const dispatcher = createTaskDispatcher({ board, tools: () => agent.listTools() })
    const { id } = await dispatcher.execute('task_start', { title: 'Read', instructions: 'Read.' })
    await board.wait(id as string)
    const { task } = await dispatcher.execute('task_status', { id })
    return [task?.trouble, task?.calls.reads.refused, task?.calls.reads.failed]
  }
  const a = 'https://a.example/1'
  assert.deepEqual(await told({ rounds: [[a]], answer: no }), [undefined, 1, 0])
  // Another address of the site, at once and later: refused with it, without a question.
  const more = [[a, 'https://a.example/2'], ['https://a.example/3']]
  assert.deepEqual(await told({ rounds: more, answer: no }), [undefined, 3, 0])
  // What the policy refuses by itself is not the person's.
  assert.deepEqual(await told({ rounds: [[a], ['http://b.example/']], answer: no }), [
    ['failed-lookups'],
    1,
    1,
  ])
  const nobody: Answer = () => new Promise(() => {})
  assert.deepEqual(await told({ rounds: [[a]], answer: nobody, timeoutMs: 50 }), [
    ['failed-lookups'],
    undefined,
    1,
  ])
})

test('guard: without `ask` an unlisted host is refused as ever and nobody is asked', async () => {
  const r = await read({
    rounds: [['https://example.com/']],
    answer: once,
    egress: { ask: undefined },
  })
  assert.equal(r.asked.length, 0)
  assert.deepEqual(r.net.urls(), [])
  assert.match(r.calls[0].said, /^egress denied: example\.com is not on the allow list$/)
})

test('guard: with no allow list `ask` means nothing - the policy is the one without it', async () => {
  assert.equal(resolveEgressPolicy({ ask: true }).ask, false)
  assert.equal(resolveEgressPolicy({ ask: true, allow: [' '] }).ask, false)
  assert.equal(resolveEgressPolicy({ allow: ['a.example'] }).ask, false)
  assert.equal(resolveEgressPolicy({ ask: true, allow: ['a.example'] }).ask, true)
  const r = await read({
    rounds: [['https://example.com/']],
    answer: once,
    egress: { allow: [], followRedirects: true },
  })
  assert.equal(r.asked.length, 0)
  assert.deepEqual(r.net.seen, [{ url: 'https://example.com/', redirect: 'follow' }])
})

// ── what is asked about ──────────────────────────────────────────────────────

test('the question carries the host and the address of the validated URL, not the model’s words', async () => {
  const r = await read({
    rounds: [['HTTPS://Bücher.Example.COM:443/a/../pricing?q=1#frag']],
    answer: once,
  })
  assert.equal(r.asked.length, 1)
  assert.deepEqual(r.asked[0].site, {
    host: 'xn--bcher-kva.example.com',
    url: 'https://xn--bcher-kva.example.com/pricing?q=1',
  })
  assert.equal(r.asked[0].toolName, 'web_fetch')
  // What is fetched is what was shown.
  assert.deepEqual(r.net.urls(), ['https://xn--bcher-kva.example.com/pricing?q=1'])
  const requested = r.events.find((e) => e.type === 'tool.approval-requested')
  assert.ok(requested?.type === 'tool.approval-requested')
  assert.deepEqual(requested.site, r.asked[0].site)
  assert.equal(r.calls[0].ok, true)
})

test('a public address literal can be asked about', async () => {
  const r = await read({ rounds: [['https://93.184.216.34/x']], answer: once })
  assert.equal(r.asked[0].site?.host, '93.184.216.34')
  assert.equal(r.net.urls().length, 1)
})

test('guard: what would be refused whatever a person says is refused without a question', async () => {
  const refused: [string, RegExp, Partial<IEgressPolicy>?][] = [
    ['https://10.0.0.1/', /non-public|allow list/],
    ['https://127.0.0.1/', /non-public|allow list/],
    ['https://169.254.1.1/', /non-public|allow list/],
    ['https://169.254.169.254/latest/meta-data', /non-public|allow list/],
    ['https://[::1]/', /non-public|allow list/],
    ['https://2130706433/', /non-public|allow list/],
    ['https://localhost/', /internal|allow list/],
    ['https://printer.local/', /internal|allow list/],
    ['https://intranet/', /internal|allow list/],
    // Also where private networks are allowed.
    ['https://10.0.0.1/', /allow list/, { allowPrivateNetwork: true }],
    ['https://printer.local/', /allow list/, { allowPrivateNetwork: true }],
    // Not https - also where the policy permits http.
    ['http://example.com/', /http is not allowed|not on the allow list/],
    ['http://example.com/', /not on the allow list/, { protocols: ['https', 'http'] }],
    ['ftp://example.com/', /only http/],
    ['https://user:secret@example.com/', /credentials/],
    ['https://example.com:8443/', /port 8443/],
    ['https://evil.example.net/', /deny list/, { deny: ['*.example.net'] }],
    // The URL parser takes these in a host; kept by "Always" they would be patterns.
    ['https://*.example.com/', /not on the allow list/],
    ['https://*.com/', /not on the allow list/],
    ['https://a..b/', /not on the allow list/],
    ['not a url', /is not a URL/],
  ]
  for (const [url, message, egress] of refused) {
    const r = await read({ rounds: [[url]], answer: always, egress })
    assert.equal(r.asked.length, 0, url)
    assert.deepEqual(r.net.urls(), [], url)
    assert.equal(r.calls[0].ok, false, url)
    assert.match(r.calls[0].said, message, url)
    assert.deepEqual(r.kept, [], url)
  }
})

// ── once, always, no ─────────────────────────────────────────────────────────

test('guard: "Once" is that one call - the next one is asked again', async () => {
  const r = await read({
    rounds: [['https://example.com/a'], ['https://example.com/a']],
    answer: once,
  })
  assert.equal(r.asked.length, 2)
  assert.equal(r.net.urls().length, 2)
  assert.deepEqual(r.kept, [])
})

test('guard: "Always" is exactly that host, for the agent’s life, and the app is told', async () => {
  const x = await setup({
    rounds: [
      ['https://example.com/a'],
      ['https://example.com/b'],
      ['https://www.example.com/'],
      ['https://com/'],
    ],
    answer: (_req, n) => (n === 1 ? { approved: true, remember: true } : false),
  })
  const first = calls((await run(x.agent)).result)
  assert.deepEqual(
    x.asked.map((a) => a.site?.host),
    ['example.com', 'www.example.com'],
  )
  assert.deepEqual(x.kept, ['example.com'])
  assert.deepEqual(
    first.map((c) => c.ok),
    [true, true, false, false],
  )
  // Another run of the same agent: still allowed, not asked, the app not told again.
  const again = calls((await run(x.agent)).result)
  assert.deepEqual(
    again.map((c) => c.ok),
    [true, true, false, false],
  )
  assert.deepEqual(
    x.asked.slice(2).map((a) => a.site?.host),
    ['www.example.com'],
  )
  assert.deepEqual(x.kept, ['example.com'])
})

test('the app is told which run asked for the site it is to keep', async () => {
  const told: (SiteRunSource | undefined)[] = []
  const x = await setup({
    rounds: [['https://example.com/a']],
    answer: always,
    egress: { onAllowHost: (_host, from) => void told.push(from) },
  })
  await run(x.agent, { sessionId: 'chat-x', runId: 'run-x' })
  assert.deepEqual(told, [{ sessionId: 'chat-x', runId: 'run-x' }])
})

test('a store of the app’s that fails takes nothing back', async () => {
  for (const onAllowHost of [
    () => {
      throw new Error('quota')
    },
    () => Promise.reject(new Error('quota')),
  ]) {
    const r = await read({
      rounds: [['https://example.com/a'], ['https://example.com/b']],
      answer: always,
      egress: { onAllowHost },
    })
    assert.equal(r.asked.length, 1)
    assert.deepEqual(
      r.calls.map((c) => c.ok),
      [true, true],
    )
  }
})

test('guard: "No" is told to the model and the host is not asked again in that run', async () => {
  const x = await setup({
    rounds: [['https://example.com/a'], ['https://example.com/b']],
    answer: () => ({ approved: false, reason: 'not that one' }),
  })
  const { result, events } = await run(x.agent)
  const got = calls(result)
  assert.equal(x.asked.length, 1)
  assert.deepEqual(x.net.urls(), [])
  assert.match(got[0].said, /the person declined example\.com: not that one\. Do not retry/)
  assert.match(got[1].said, /already declined example\.com in this run/)
  const refused = events.filter((e) => e.type === 'egress.request')
  assert.ok(refused.every((e) => e.type === 'egress.request' && !e.allowed))
  assert.equal(refused.length, 2)
  // The next run asks again.
  await run(x.agent)
  assert.equal(x.asked.length, 2)
})

test('guard: after three "No"s a run asks about no more sites', async () => {
  const r = await read({
    rounds: [
      ['https://a.example/'],
      ['https://b.example/'],
      ['https://c.example/'],
      ['https://d.example/'],
    ],
    answer: no,
  })
  assert.equal(r.asked.length, 3)
  assert.match(r.calls[3].said, /declined 3 sites in this run: no more are asked about/)
  assert.deepEqual(r.net.urls(), [])
})

// ── who answers ──────────────────────────────────────────────────────────────

test('guard: asked in every mode, whatever a rule that allows the tool says', async () => {
  for (const mode of ['autopilot', 'ask-writes', 'ask-all', 'read-only'] as const) {
    const r = await read({ rounds: [['https://example.com/']], answer: once, mode })
    assert.equal(r.asked.length, 1, `${mode}: one card`)
    assert.ok(r.asked[0].site, mode)
    assert.equal(r.calls[0].ok, true, mode)
  }
  const ruled = await read({
    rounds: [['https://example.com/']],
    answer: once,
    rules: { web_fetch: 'allow' },
  })
  assert.ok(ruled.asked[0].site)
})

test('guard: an "always allow" of web_fetch answers no site, and a site’s "Always" grants no tool', async () => {
  const r = await read({
    rounds: [
      [`https://${LISTED}/`],
      ['https://example.com/'],
      [`https://${LISTED}/`],
      ['https://other.example/'],
    ],
    // "Always" on every card: the first is web_fetch's own, the others are sites'.
    answer: always,
    mode: 'ask-all',
  })
  assert.deepEqual(
    r.asked.map((a) => a.site?.host ?? 'web_fetch'),
    ['web_fetch', 'example.com', 'other.example'],
  )
  // The other way round: a site's "Always" leaves the tool's consent where it was.
  const other = await read({
    rounds: [['https://example.com/'], [`https://${LISTED}/`], ['https://example.com/']],
    answer: (_req, n) => (n === 1 ? { approved: true, remember: true } : true),
    mode: 'ask-all',
  })
  assert.deepEqual(
    other.asked.map((a) => a.site?.host ?? 'web_fetch'),
    ['example.com', 'web_fetch', 'web_fetch'],
  )
})

test('guard: a rule or a mode that refuses the tool refuses the call, with no question', async () => {
  const r = await read({
    rounds: [['https://example.com/']],
    answer: once,
    rules: { web_fetch: 'deny' },
  })
  assert.equal(r.asked.length, 0)
  assert.match(r.calls[0].said, /blocked by policy/)
  assert.deepEqual(r.net.urls(), [])
})

test('guard: with nobody to ask the call is refused and says so', async () => {
  const r = await read({ rounds: [['https://example.com/'], ['https://example.com/']] })
  assert.match(r.calls[0].said, /example\.com is not on the allow list, and there is nobody to ask/)
  assert.match(r.calls[1].said, /nobody to ask/)
  assert.deepEqual(r.net.urls(), [])
})

test('one card covers both when web_fetch itself needs consent', async () => {
  const r = await read({ rounds: [['https://example.com/']], answer: once, mode: 'ask-all' })
  assert.equal(r.asked.length, 1)
  assert.equal(r.events.filter((e) => e.type === 'tool.approval-requested').length, 1)
  assert.equal(r.calls[0].ok, true)
})

test('guard: the card covers the call that asked; one that waited on it still passes the gate', async () => {
  const url = 'https://example.com/'
  const r = await read({ rounds: [[url, url]], answer: once, mode: 'ask-all' })
  assert.deepEqual(
    r.asked.map((q) => q.site?.host ?? q.toolName),
    ['example.com', 'web_fetch'],
  )
  assert.deepEqual(
    r.calls.map((c) => c.ok),
    [true, true],
  )
})

// ── several calls at once ────────────────────────────────────────────────────

test('guard: calls at once to one address are one question; to two hosts, two', async () => {
  const same = await read({
    rounds: [['https://example.com/a', 'https://example.com/a']],
    answer: once,
  })
  assert.equal(same.asked.length, 1)
  assert.equal(same.net.urls().length, 2)
  const two = await read({
    rounds: [['https://a.example/', 'https://b.example/']],
    answer: once,
  })
  assert.deepEqual(two.asked.map((a) => a.site?.host).sort(), ['a.example', 'b.example'])
})

test('guard: calls at once to one host: "Always" and "No" answer them all with one question', async () => {
  const urls = ['https://example.com/a', 'https://example.com/b', 'https://example.com/c']
  const yes = await read({ rounds: [urls], answer: always })
  assert.equal(yes.asked.length, 1)
  assert.equal(yes.net.urls().length, 3)
  const nope = await read({ rounds: [urls], answer: no })
  assert.equal(nope.asked.length, 1)
  assert.deepEqual(nope.net.urls(), [])
  assert.ok(nope.calls.every((c) => !c.ok))
})

test('guard: "Once" covers only the address shown; another of the host is asked about, one at a time', async () => {
  const r = await read({
    rounds: [['https://example.com/shown', 'https://example.com/?data=secret']],
    answer: (req) => !req.site?.url.includes('secret'),
  })
  assert.deepEqual(
    r.asked.map((a) => a.site?.url),
    ['https://example.com/shown', 'https://example.com/?data=secret'],
  )
  assert.equal(r.open.most, 1, 'never two cards of one host')
  assert.deepEqual(r.net.urls(), ['https://example.com/shown'])
})

test('guard: a call waiting on another’s question still passes the tool’s own consent', async () => {
  const r = await read({
    rounds: [['https://example.com/a', 'https://example.com/b']],
    answer: always,
    mode: 'ask-all',
  })
  assert.deepEqual(
    r.asked.map((a) => (a.site ? 'site' : (a.input as { url: string }).url)),
    ['site', 'https://example.com/b'],
  )
})

test('a question nobody answers in time refuses the calls waiting on it; a later one asks again', async () => {
  const r = await read({
    rounds: [['https://example.com/a', 'https://example.com/b'], ['https://example.com/a']],
    answer: (_req, n) => (n === 1 ? new Promise<ToolApprovalDecision>(() => {}) : true),
    timeoutMs: 30,
  })
  assert.equal(r.asked.length, 2)
  assert.match(r.calls[0].said, /got no answer: no approval decision within 30 ms/)
  assert.match(r.calls[1].said, /got no answer/)
  assert.equal(r.calls[2].ok, true)
})

test('guard: in a run with a grant a site question waits for the person, however long', async () => {
  for (const [toolGrant, beyond] of [
    [[], true],
    [['web_fetch'], false],
  ] as const) {
    const x = await setup({
      rounds: [['https://example.com/a']],
      answer: () => new Promise((resolve) => setTimeout(() => resolve(true), 80)),
      timeoutMs: 20,
    })
    const result = await x.agent.run('read the pages', { toolGrant: [...toolGrant] })
    assert.equal(calls(result)[0].ok, true)
    assert.ok(x.asked.some((r) => r.site))
    assert.ok(x.asked.every((r) => Boolean(r.beyondGrant) === beyond))
  }
})

test('guard: the yes to a run’s tool list is no yes to a site off the allow list', async () => {
  for (const mode of ['autopilot', 'ask-writes'] as const) {
    const x = await setup({ rounds: [['https://example.com/a']], answer: no, mode })
    await x.agent.run('read the pages', { toolGrant: ['web_fetch'], toolGrantApproved: true })
    assert.equal(x.asked.length, 1)
    assert.ok(x.asked[0].site)
    assert.deepEqual(x.net.urls(), [])
  }
})

test('guard: stopping the run ends an open question and the calls waiting on it', async () => {
  const stop = new AbortController()
  const reasons: string[] = []
  const x = await setup({
    rounds: [['https://example.com/a', 'https://example.com/b']],
    answer: (_req, _n, ctx) => {
      setTimeout(() => stop.abort(), 10)
      return new Promise<ToolApprovalDecision>((resolve) => {
        ctx.signal.addEventListener('abort', () => {
          reasons.push((ctx.signal.reason as Error).name)
          resolve(false)
        })
      })
    },
  })
  const result = await x.agent.run('read the pages', { signal: stop.signal })
  assert.equal(result.stopped, true)
  assert.equal(x.asked.length, 1)
  assert.deepEqual(x.net.urls(), [])
  assert.deepEqual(reasons, ['AbortError'])
})

// ── redirects and the granted request ────────────────────────────────────────

test('guard: with `ask` a page follows no redirect, listed hosts included', async () => {
  const r = await read({
    rounds: [['https://example.com/'], [`https://${LISTED}/`]],
    answer: once,
    egress: { followRedirects: true },
  })
  assert.deepEqual(
    r.net.seen.map((s) => s.redirect),
    ['manual', 'manual'],
  )
  // Without it the option still does what it did.
  const plain = web()
  await createGuardedFetch({ allow: [LISTED], followRedirects: true, fetch: plain.fetchImpl })(
    `https://${LISTED}/`,
  )
  assert.equal(plain.seen[0].redirect, 'follow')
})

test('guard: an answer that came from a site nobody was asked about is withheld', async () => {
  for (const followRedirects of [false, true]) {
    for (const url of ['https://example.com/', `https://${LISTED}/`]) {
      const r = await read({
        rounds: [[url]],
        answer: once,
        egress: { followRedirects },
        respond: () => cameFrom('https://elsewhere.example/'),
      })
      assert.equal(r.calls[0].ok, false, `${url} ${followRedirects}`)
      assert.match(r.calls[0].said, /elsewhere\.example is not on the allow list/)
    }
  }
})

test('guard: the request a person allowed reaches public https only, whatever the policy says', async () => {
  const inside = await read({
    rounds: [['https://example.com/']],
    answer: once,
    egress: { allow: [LISTED, '10.0.0.1'], allowPrivateNetwork: true },
    respond: () => cameFrom('https://10.0.0.1/'),
  })
  assert.match(inside.calls[0].said, /non-public address/)
  const plain = await read({
    rounds: [['https://example.com/']],
    answer: once,
    egress: { protocols: ['https', 'http'] },
    respond: () => cameFrom(`http://${LISTED}/`),
  })
  assert.match(plain.calls[0].said, /http is not allowed/)
  // And an "Always" is no grant of http.
  const later = await read({
    rounds: [['https://example.com/'], ['http://example.com/']],
    answer: always,
    egress: { protocols: ['https', 'http'] },
  })
  assert.deepEqual(
    later.calls.map((c) => c.ok),
    [true, false],
  )
})

test('guard: a tool run outside the gate asks nobody and refuses', async () => {
  const net = web()
  const tool = createWebFetchTool({
    policy: { allow: [LISTED], ask: true, fetch: net.fetchImpl },
  }) as unknown as { execute: (i: unknown, o: unknown) => Promise<unknown> }
  await assert.rejects(
    tool.execute({ url: 'https://example.com/' }, { toolCallId: 'c', messages: [] }),
    /not on the allow list/,
  )
  // A verdict for another address grants nothing.
  await assert.rejects(
    tool.execute(
      { url: 'https://example.com/b' },
      {
        toolCallId: 'c',
        messages: [],
        egressSite: { granted: { host: 'example.com', url: 'https://example.com/a' } },
      },
    ),
    /not on the allow list/,
  )
  assert.deepEqual(net.urls(), [])
})

test('the model is told the person is asked, only when there is somebody to ask about', () => {
  const describe = (policy: IEgressPolicy) => String(createWebFetchTool({ policy }).description)
  assert.match(describe({ allow: [LISTED], ask: true }), /the person is asked about another/)
  assert.doesNotMatch(describe({ allow: [LISTED] }), /person is asked/)
  assert.doesNotMatch(describe({ ask: true }), /person is asked/)
})

// ── the run's other hands ────────────────────────────────────────────────────

test('guard: a helper asks through the same gate, marked as a helper, and a "No" holds for it too', async () => {
  const net = web()
  const asked: ToolApprovalRequest[] = []
  const model = scriptedModel((info) => {
    const helper = /GOAL: \[\[helper\]\]/.test(info.user)
    if (stageOf(info) === 'planner') {
      return { text: JSON.stringify({ thought: 't', steps: [{ description: 'Read' }] }) }
    }
    if (stageOf(info) !== 'executor') return { text: 'Done.' }
    if (helper) {
      const round = [['https://example.com/h'], ['https://helper.example/']][info.toolResults]
      return round
        ? { toolCalls: round.map((url) => ({ name: 'web_fetch', args: { url } })) }
        : { text: 'Read.' }
    }
    if (info.toolResults === 0) {
      return { toolCalls: [{ name: 'web_fetch', args: { url: 'https://example.com/' } }] }
    }
    if (info.toolResults === 1) {
      return {
        toolCalls: [
          { name: 'spawn_subagent', args: { task: '[[helper]] read', tools: ['web_fetch'] } },
        ],
      }
    }
    return { text: 'Read.' }
  })
  const agent = await createAgent({
    model: model.model,
    subagents: { dynamic: true },
    egress: { allow: [LISTED], ask: true, fetch: net.fetchImpl },
    toolApproval: {
      onRequest: (req) => {
        asked.push(req)
        return req.site?.host === 'helper.example'
      },
    },
  })
  const { events } = await run(agent)
  assert.deepEqual(
    asked.map((a) => [a.site?.host, Boolean(a.subagent)]),
    [
      ['example.com', false],
      ['helper.example', true],
    ],
  )
  assert.equal(asked[1].subagent?.depth, 1)
  assert.deepEqual(net.urls(), ['https://helper.example/'])
  const relayed = events.find(
    (e) => e.type === 'subagent.event' && e.event.type === 'tool.approval-requested',
  )
  assert.ok(relayed?.type === 'subagent.event' && relayed.event.type === 'tool.approval-requested')
  assert.equal(relayed.event.site?.host, 'helper.example')
})

const delegate = (info: CallInfo): Reply => {
  if (stageOf(info) === 'planner') {
    return { text: JSON.stringify({ thought: 't', steps: [{ description: 'Delegate' }] }) }
  }
  if (stageOf(info) !== 'executor') return { text: 'Done.' }
  if (info.toolResults === 0) {
    return { toolCalls: [{ name: 'web_fetch', args: { url: 'https://example.com/' } }] }
  }
  return info.toolResults === 1
    ? { toolCalls: [{ name: 'research', args: { task: 'look it up' } }] }
    : { text: 'Delegated.' }
}

test('guard: a subagent’s host tool is asked about by the parent, once, and keeps the run’s "No"', async () => {
  const net = web()
  const asked: ToolApprovalRequest[] = []
  const childAsked: ToolApprovalRequest[] = []
  const policy = { allow: [LISTED], ask: true, fetch: net.fetchImpl }
  const child = scriptedModel(reading([['https://example.com/c'], ['https://child.example/']]))
  const agent = await createAgent({
    model: scriptedModel(delegate).model,
    egress: policy,
    tools: {
      research: createSubagentTool({
        name: 'research',
        description: 'Research',
        config: {
          model: child.model,
          // A handler of the child's own is not asked about a host tool: the parent's gate is.
          toolApproval: {
            onRequest: (req) => {
              childAsked.push(req)
              return true
            },
          },
        },
        tools: { web_fetch: createWebFetchTool({ policy }) },
      }),
    },
    toolApproval: {
      mode: 'ask-all',
      onRequest: (req) => {
        asked.push(req)
        return req.site?.host !== 'example.com'
      },
    },
  })
  await run(agent)
  assert.deepEqual(
    asked.map((a) => a.site?.host ?? a.toolName),
    ['example.com', 'research', 'child.example'],
  )
  assert.deepEqual(childAsked, [])
  assert.deepEqual(net.urls(), ['https://child.example/'])
})

test('guard: a subagent with a web_fetch of its own and nobody to ask is refused', async () => {
  const net = web()
  const child = scriptedModel(reading([['https://child.example/']]))
  const asked: ToolApprovalRequest[] = []
  const agent = await createAgent({
    model: scriptedModel((info) =>
      stageOf(info) === 'executor' && info.toolResults === 0
        ? { toolCalls: [{ name: 'research', args: { task: 'look it up' } }] }
        : delegate({ ...info, toolResults: 2 }),
    ).model,
    tools: {
      research: createSubagentTool({
        name: 'research',
        description: 'Research',
        config: {
          model: child.model,
          egress: { allow: [LISTED], ask: true, fetch: net.fetchImpl },
        },
      }),
    },
    toolApproval: {
      onRequest: (req) => {
        asked.push(req)
        return true
      },
    },
  })
  await run(agent)
  assert.deepEqual(asked, [])
  assert.deepEqual(net.urls(), [])
  assert.ok(child.calls.some((c) => JSON.stringify(c.options.prompt).includes('nobody to ask')))
})

test('guard: a subagent’s own web_fetch keeps the run’s "No": its handler is not asked again', async () => {
  const net = web()
  const childAsked: ToolApprovalRequest[] = []
  const child = scriptedModel(reading([['https://example.com/c']]))
  const agent = await createAgent({
    model: scriptedModel(delegate).model,
    egress: { allow: [LISTED], ask: true, fetch: net.fetchImpl },
    tools: {
      research: createSubagentTool({
        name: 'research',
        description: 'Research',
        config: {
          model: child.model,
          egress: { allow: [LISTED], ask: true, fetch: net.fetchImpl },
          toolApproval: {
            onRequest: (req) => {
              childAsked.push(req)
              return true
            },
          },
        },
      }),
    },
    toolApproval: { onRequest: (req) => req.site === undefined },
  })
  await run(agent)
  assert.deepEqual(childAsked, [])
  assert.deepEqual(net.urls(), [])
  assert.ok(child.calls.some((c) => JSON.stringify(c.options.prompt).includes('already declined')))
})

test('a tool of your own named web_fetch is left alone', async () => {
  const mine = defineTool({
    description: 'mine',
    inputSchema: z.object({ url: z.string() }),
    readOnly: true,
    execute: async () => ({ text: 'from my own tool' }),
  })
  const asked: ToolApprovalRequest[] = []
  const agent = await createAgent({
    model: scriptedModel(reading([['https://example.com/']])).model,
    egress: { allow: [LISTED], ask: true },
    tools: { web_fetch: mine },
    toolApproval: {
      onRequest: (req) => {
        asked.push(req)
        return true
      },
    },
  })
  await run(agent)
  assert.deepEqual(asked, [])
})

// ── the whole loop ───────────────────────────────────────────────────────────

test('integration: a scripted model is asked about a site - Once, then Always, then No', async () => {
  const script = [
    ['https://once.example/pricing'],
    ['https://always.example/'],
    ['https://no.example/'],
  ]
  const r = await read({
    rounds: script,
    answer: (req) =>
      req.site?.host === 'no.example'
        ? false
        : { approved: true, remember: req.site?.host === 'always.example' },
  })
  assert.deepEqual(
    r.calls.map((c) => [c.ok, c.url]),
    [
      [true, 'https://once.example/pricing'],
      [true, 'https://always.example/'],
      [false, 'https://no.example/'],
    ],
  )
  assert.equal(r.calls[0].said, 'page of https://once.example/pricing')
  assert.match(r.calls[2].said, /the person declined no\.example/)
  assert.deepEqual(r.kept, ['always.example'])
  assert.deepEqual(r.net.urls(), ['https://once.example/pricing', 'https://always.example/'])
  assert.deepEqual(
    r.events
      .filter((e) => e.type === 'tool.approval-resolved')
      .map((e) => e.type === 'tool.approval-resolved' && [e.approved, e.automatic]),
    [
      [true, false],
      [true, false],
      [false, false],
    ],
  )
  // The model read each answer in its next round.
  const last = r.model.calls.filter((c) => stageOf(c) === 'executor').at(-1)
  assert.match(JSON.stringify(last?.options.prompt), /the person declined no\.example/)
})
