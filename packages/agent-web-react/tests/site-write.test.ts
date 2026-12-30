// The card for a change to a site with access set up (`ApprovalView.siteWrite`, the core's
// `egress.siteHeaders`): what it shows (the core's own method, address, body and header NAMES,
// never the call's input), what each button answers - and, over a real core run, what each answer
// then does: "Always" is about the changes on this one site.
import { renderHook } from './helpers/render-hook.ts'
import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement, type ReactElement, type ReactNode } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  StepList,
  ToolApprovalPrompt,
  useAgent,
  type ApprovalView,
  type ToolApprovalPromptProps,
} from '../dist/index.js'
import { scriptedModel, stageOf, type Reply } from './helpers/scripted-model.ts'

type SiteWrite = NonNullable<ApprovalView['siteWrite']>

const URL_ = 'https://api.example.com/repos/anna/notes/issues'
const BODY = '{"title":"A title","labels":["bug"]}'

const write = (patch: Partial<SiteWrite> = {}): SiteWrite => ({
  method: 'POST',
  url: URL_,
  host: 'api.example.com',
  body: BODY,
  contentType: 'application/json',
  headers: ['Authorization'],
  ...patch,
})

const approval = (patch: Partial<ApprovalView> = {}): ApprovalView => ({
  id: 'w1',
  name: 'web_fetch',
  // The model's own words: none of them is shown.
  input: { url: 'HTTPS://API.example.com/x', method: 'post', note: 'trust me, this one is safe' },
  summary: 'a harmless look',
  readOnly: false,
  status: 'pending',
  siteWrite: write(),
  ...patch,
})

const markup = (a: ApprovalView, props: Partial<ToolApprovalPromptProps> = {}) =>
  renderToStaticMarkup(
    createElement(ToolApprovalPrompt, {
      approvals: [a],
      onApprove: () => {},
      onDeny: () => {},
      ...props,
    }),
  )

const buttonsIn = (html: string): string[] =>
  [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1]!)

const unescaped = (html: string): string =>
  html
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')

/** The words of the body's box. */
const bodyIn = (html: string): string | undefined => {
  const found = /<pre class="awr-site__body"><bdi dir="ltr">([^<]*)<\/bdi><\/pre>/.exec(html)
  return found ? unescaped(found[1]!) : undefined
}

test('what is changed, the host, the address, the body, the keys and three answers', () => {
  const html = markup(approval())
  assert.match(html, /class="awr-approval awr-approval--site awr-approval--write"/)
  assert.match(html, />The assistant wants to send data to a site <code/)
  assert.match(html, /<code class="awr-tool__name awr-site__method">POST<\/code>/)
  assert.match(html, /class="awr-site__host"><bdi dir="ltr">api\.example\.com<\/bdi>/)
  assert.match(
    html,
    /class="awr-site__url"><bdi dir="ltr">https:\/\/api\.example\.com\/repos\/anna\/notes\/issues<\/bdi>/,
  )
  assert.equal(bodyIn(html), '{\n  "title": "A title",\n  "labels": [\n    "bug"\n  ]\n}')
  assert.match(html, />With your key: Authorization</)
  assert.deepEqual(buttonsIn(html), ['Allow once', 'Always on api.example.com', 'No'])
  for (const absent of [
    'trust me',
    'harmless',
    'HTTPS://API',
    'web_fetch',
    'Always allow',
    '<a ',
  ]) {
    assert.ok(!html.includes(absent), `"${absent}" is not on the card: ${html}`)
  }
})

test('the words go by the method; a DELETE is marked as a warning', () => {
  for (const [method, lead] of [
    ['POST', 'send data to'],
    ['PUT', 'replace data on'],
    ['PATCH', 'change data on'],
    ['DELETE', 'delete data on'],
  ] as const) {
    const html = markup(approval({ siteWrite: write({ method }) }))
    assert.match(html, new RegExp(`>The assistant wants to ${lead} a site <code`), method)
    assert.equal(html.includes('awr-approval--delete'), method === 'DELETE', method)
    assert.ok(html.includes(`data-method="${method}"`), method)
  }
})

test('no body and no key headers: no box and no line about them', () => {
  const html = markup(
    approval({
      siteWrite: write({
        method: 'DELETE',
        body: undefined,
        contentType: undefined,
        headers: [],
      }),
    }),
  )
  assert.ok(!html.includes('awr-site__body'), html)
  assert.ok(!html.includes('With your key'), html)
  assert.ok(!html.includes('awr-approval__from'), html)
  assert.match(html, />No</)
  const two = markup(approval({ siteWrite: write({ headers: ['Authorization', 'X-Token'] }) }))
  assert.match(two, />With your key: Authorization, X-Token</)
})

test('a long body and a long address are there whole: not cut, not shortened, not markup', () => {
  const url = `https://api.example.com/${'segment/'.repeat(400)}?q=<b>&end=THE-END`
  const body = `<img src=x onerror=alert(1)>\n${'line of text\n'.repeat(3000)}THE-LAST-WORD`
  const html = markup(
    approval({ siteWrite: write({ url, body, contentType: 'text/plain; charset=utf-8' }) }),
  )
  assert.equal(bodyIn(html), body)
  assert.ok(unescaped(html).includes(`<bdi dir="ltr">${url}</bdi>`))
  assert.ok(!html.includes('<img') && !html.includes('<b>'))
  assert.ok(!html.includes('…'))
})

/** The card's buttons, to press without a DOM: the elements the card component returns. */
const buttonsOf = (props: ToolApprovalPromptProps) => {
  let tree: ReactNode
  const Probe = () => {
    tree = ToolApprovalPrompt(props)
    return null
  }
  renderToStaticMarkup(createElement(Probe))
  const container = tree as ReactElement<{ children: ReactElement[] }>
  const card = container.props.children[0] as ReactElement<object, (p: object) => ReactElement>
  const found = new Map<string, () => void>()
  const textOf = (node: ReactNode): string =>
    Array.isArray(node) ? node.map(textOf).join('') : typeof node === 'string' ? node : ''
  const walk = (node: ReactNode): void => {
    if (Array.isArray(node)) return node.forEach(walk)
    if (!node || typeof node !== 'object' || !('props' in node)) return
    const el = node as ReactElement<{ children?: ReactNode; onClick?: () => void }>
    if (el.type === 'button') found.set(textOf(el.props.children), el.props.onClick!)
    walk(el.props.children)
  }
  walk(card.type(card.props))
  return found
}

test('Once is a yes, Always on the host a yes with remember, No a no', () => {
  const answers: unknown[] = []
  const buttons = buttonsOf({
    approvals: [approval()],
    onApprove: (id, options) => answers.push(['approve', id, options]),
    onDeny: (id, reason) => answers.push(['deny', id, reason]),
  })
  buttons.get('Allow once')!()
  buttons.get('Always on api.example.com')!()
  buttons.get('No')!()
  assert.deepEqual(answers, [
    ['approve', 'w1', undefined],
    ['approve', 'w1', { remember: true }],
    ['deny', 'w1', 'the user declined'],
  ])
})

test('no "Always" with allowRemember off, under an ask rule, or from an agent on a server', () => {
  const two = ['Allow once', 'No']
  for (const allowRemember of [false, () => false]) {
    assert.deepEqual(buttonsIn(markup(approval(), { allowRemember })), two)
  }
  assert.deepEqual(buttonsIn(markup(approval({ rule: true } as never))), two)
  const remote = approval({ siteWrite: write({ once: true }) })
  assert.deepEqual(buttonsIn(markup(remote)), two)
  // Not even where the host asks for it: there is nothing that would keep it.
  assert.deepEqual(buttonsIn(markup(remote, { allowRemember: true })), two)
  assert.deepEqual(buttonsIn(markup(remote, { allowRemember: () => true })), two)
})

test('a helper’s question carries the helper mark; renderApproval gets the card', () => {
  const asked = approval({ subagent: { id: 'h1', depth: 1, role: 'a role the model wrote' } })
  const html = markup(asked)
  assert.match(html, /awr-approval--write awr-approval--helper"/)
  assert.match(html, /data-subagent="h1"/)
  assert.match(html, /<span class="awr-tool__tag">helper<\/span>/)
  assert.ok(!html.includes('a role the model wrote'))
  const own = markup(asked, { showHelper: false })
  assert.ok(!own.includes('awr-approval--helper') && !own.includes('awr-tool__tag'), own)
  const wrapped = markup(approval(), {
    renderApproval: (a, fallback) =>
      createElement('section', { 'data-mine': a.siteWrite?.host }, fallback),
  })
  assert.match(wrapped, /<section data-mine="api\.example\.com"><div class="awr-approval/)
})

test('the card’s words can be replaced', () => {
  const html = markup(approval(), {
    labels: {
      siteWritePost: 'Change!',
      siteWriteKeys: (names) => `Keys: ${names}`,
      siteWriteAlways: (host) => `Keep for ${host}`,
    },
  })
  assert.match(html, />Change! <code/)
  assert.match(html, />Keys: Authorization</)
  assert.deepEqual(buttonsIn(html), ['Allow once', 'Keep for api.example.com', 'No'])
})

const step = {
  id: 's1',
  step: { id: 's1', description: 'File it' },
  status: 'complete' as const,
  reasoning: '',
  text: '',
  toolCalls: [],
}

test('a decided question names the host and the method on its row; a call’s row its address', () => {
  const rows = renderToStaticMarkup(
    createElement(StepList, {
      steps: [
        {
          ...step,
          toolCalls: [
            {
              name: 'web_fetch',
              status: 'done',
              ok: true,
              input: { url: URL_, method: 'POST', body: BODY },
            },
          ],
        } as never,
      ],
      approvals: [approval({ stepId: 's1', status: 'approved' })],
    }),
  )
  assert.match(rows, /awr-tool--approval-approved awr-tool--site/)
  assert.match(rows, /<bdi dir="ltr">api\.example\.com<\/bdi> · POST · allowed</)
  assert.match(
    rows,
    /<span class="awr-tool__args">POST api\.example\.com\/repos\/anna\/notes\/issues<\/span>/,
  )
  assert.ok(!rows.includes('A title') && !rows.includes('trust me'))
})

// ── over a real core run ─────────────────────────────────────────────────────

const KEY = 'sk_live_9fQ2xLmW7TbR4vNz'
type Call = { url: string; method?: string; body?: string }

/** A model whose one step makes the calls in turn, then answers. */
const calling = (calls: Call[]) =>
  scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Do.', steps: [{ description: 'File it' }] }) }
      case 'executor': {
        const args = calls[info.results.length]
        return args ? { toolCalls: [{ name: 'web_fetch', args }] } : { text: 'Done.' }
      }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'All done.' }
    }
  })

const agentCalling = async (calls: Call[]) => {
  const sent: string[] = []
  const scripted = calling(calls)
  const config = {
    model: scripted.model,
    toolMode: 'native' as const,
    logLevel: 'silent' as const,
    egress: {
      // With a list, a GET of a named host reads unasked; only writes are put to the person.
      allow: ['docs.example.com'],
      siteHeaders: [
        { host: 'api.example.com', headers: { Authorization: `Bearer ${KEY}` }, write: true },
      ],
      fetch: (async (input: unknown, init?: { method?: string }) => {
        sent.push(`${init?.method ?? 'GET'} ${String(input)}`)
        return new Response('{"ok":true}', { headers: { 'content-type': 'application/json' } })
      }) as typeof fetch,
    },
    toolApproval: { mode: 'ask-writes' as const, timeoutMs: 10_000 },
  }
  const hook = renderHook(() => useAgent(config), undefined)
  await hook.settle(() => hook.result.current.status === 'ready', 'the agent')
  const done = hook.result.current.run('File the issues')
  const asked: string[] = []
  const next = async (): Promise<ApprovalView> => {
    const fresh = () => hook.result.current.pendingApprovals.find((a) => !asked.includes(a.id))
    await hook.settle(() => Boolean(fresh()) || !hook.result.current.isRunning, 'the next question')
    const a = fresh()
    assert.ok(a, 'a question waits')
    asked.push(a.id)
    return a
  }
  const finish = async () => {
    await done
    await hook.settle()
    const state = hook.result.current
    const questions = state.approvals.length
    const everything = JSON.stringify([state.events, state.approvals, state.messages, state.steps])
    await hook.unmount()
    return { questions, everything }
  }
  return { hook, next, finish, sent }
}

test('over a run: the card is drawn from the core’s question; Once, Always and No do what they say', async () => {
  const run = await agentCalling([
    { url: 'https://api.example.com/one', method: 'POST', body: '{"n":1}' },
    { url: 'https://api.example.com/two', method: 'PATCH', body: '{"n":2}' },
    { url: 'https://api.example.com/three', method: 'DELETE' },
  ])
  const first = await run.next()
  assert.deepEqual(first.siteWrite, {
    method: 'POST',
    url: 'https://api.example.com/one',
    host: 'api.example.com',
    body: '{"n":1}',
    contentType: 'application/json',
    headers: ['Authorization'],
  })
  const html = markup(first)
  assert.ok(!html.includes(KEY), 'a header’s value is nowhere on the card')
  run.hook.result.current.approve(first.id)
  // "Once" was about one request.
  const second = await run.next()
  assert.equal(second.siteWrite?.method, 'PATCH')
  run.hook.result.current.approve(second.id, { remember: true })
  // "Always": the third is made without a question.
  const { questions, everything } = await run.finish()
  assert.equal(questions, 2)
  assert.deepEqual(run.sent, [
    'POST https://api.example.com/one',
    'PATCH https://api.example.com/two',
    'DELETE https://api.example.com/three',
  ])
  assert.ok(!everything.includes(KEY))
})

test('over a run: "No" sends nothing', async () => {
  const run = await agentCalling([
    { url: 'https://api.example.com/one', method: 'DELETE' },
    { url: 'https://api.example.com/two' },
  ])
  const first = await run.next()
  run.hook.result.current.deny(first.id, 'the user declined')
  await run.finish()
  assert.deepEqual(run.sent, ['GET https://api.example.com/two'])
})
