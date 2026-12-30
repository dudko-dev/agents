// The card for a site the assistant asks to read (`ApprovalView.site`, the core's `egress.ask`):
// what it shows (the validated host and address, never the call's input, never a link), what each
// button answers - and, over a real core run, what each answer then does: "Always" is about the
// host and records no "always allow web_fetch".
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

const approval = (patch: Partial<ApprovalView> = {}): ApprovalView => ({
  id: 'a1',
  name: 'web_fetch',
  // The model's own words: none of them is shown.
  input: { url: 'HTTPS://Example.COM/pricing', reason: 'trust me, this one is safe' },
  readOnly: true,
  status: 'pending',
  site: { host: 'example.com', url: 'https://example.com/pricing' },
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

const textOf = (node: ReactNode): string =>
  Array.isArray(node) ? node.map(textOf).join('') : typeof node === 'string' ? node : ''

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

test('the lead, the host, the whole address and three answers - nothing of the input, no link', () => {
  const html = markup(approval())
  assert.match(html, /class="awr-approval awr-approval--site"/)
  assert.match(html, />The assistant wants to read a site</)
  assert.match(html, /class="awr-site__host"><bdi dir="ltr">example\.com<\/bdi>/)
  assert.match(html, /class="awr-site__url"><bdi dir="ltr">https:\/\/example\.com\/pricing<\/bdi>/)
  const buttons = [...html.matchAll(/<button[^>]*>([^<]*)<\/button>/g)].map((m) => m[1])
  assert.deepEqual(buttons, ['Once', 'Always', 'No'])
  assert.match(html, /“Always” adds the site to the list in settings\./)
  for (const absent of ['trust me', 'HTTPS://Example.COM', 'web_fetch', 'Always allow', '<a ']) {
    assert.ok(!html.includes(absent), `"${absent}" is not on the card: ${html}`)
  }
  assert.ok(!html.includes('href='), 'the address is never a link')
})

test('a long address is there whole: not cut, not shortened, not markup', () => {
  const host = `${'very-long-label-'.repeat(3)}x.example-of-a-long-host-name.example`
  const url = `https://${host}/${'segment/'.repeat(400)}?q=<b>&end=THE-END`
  const html = markup(approval({ site: { host, url } }))
  const escaped = url.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
  assert.ok(html.includes(`<bdi dir="ltr">${escaped}</bdi>`), 'every character of it')
  assert.ok(html.includes(`<bdi dir="ltr">${host}</bdi>`))
  assert.ok(!html.includes('<b>'))
  assert.ok(!html.includes('…'))
})

test('Once is a yes, Always a yes with remember, No a no', () => {
  const answers: unknown[] = []
  const buttons = buttonsOf({
    approvals: [approval()],
    onApprove: (id, options) => answers.push(['approve', id, options]),
    onDeny: (id, reason) => answers.push(['deny', id, reason]),
  })
  assert.deepEqual([...buttons.keys()], ['Once', 'Always', 'No'])
  buttons.get('Once')!()
  buttons.get('Always')!()
  buttons.get('No')!()
  assert.deepEqual(answers, [
    ['approve', 'a1', undefined],
    ['approve', 'a1', { remember: true }],
    ['deny', 'a1', 'the user declined'],
  ])
})

test('the note goes with showSiteNote or an empty label; "Always" with allowRemember', () => {
  const quiet = markup(approval(), { showSiteNote: false })
  assert.match(quiet, />Always</)
  assert.ok(!quiet.includes('adds the site'), quiet)
  const relabelled = markup(approval(), { labels: { siteAlwaysNote: '' } })
  assert.match(relabelled, />Always</)
  assert.ok(!relabelled.includes('awr-approval__from'), relabelled)
  for (const allowRemember of [false, () => false]) {
    const html = markup(approval(), { allowRemember })
    assert.ok(!html.includes('>Always<'), html)
    assert.ok(!html.includes('adds the site'), 'no note about a button that is not there')
    assert.match(html, />Once</)
    assert.match(html, />No</)
  }
})

test('a helper’s question carries the helper mark; renderApproval gets the card', () => {
  const asked = approval({ subagent: { id: 'h1', depth: 1, role: 'a role the model wrote' } })
  const html = markup(asked)
  assert.match(html, /class="awr-approval awr-approval--site awr-approval--helper"/)
  assert.match(html, /data-subagent="h1"/)
  assert.match(html, /<span class="awr-tool__tag">helper<\/span>/)
  assert.ok(!html.includes('a role the model wrote'))
  const own = markup(asked, { showHelper: false })
  assert.ok(!own.includes('awr-approval--helper') && !own.includes('awr-tool__tag'), own)
  const wrapped = markup(approval(), {
    renderApproval: (a, fallback) =>
      createElement('section', { 'data-mine': a.site?.host }, fallback),
  })
  assert.match(wrapped, /<section data-mine="example\.com"><div class="awr-approval/)
})

test('a decided question names the host on its row in the activity', () => {
  const step = {
    id: 's1',
    step: { id: 's1', description: 'Read the prices' },
    status: 'complete' as const,
    reasoning: '',
    text: '',
    toolCalls: [],
  }
  const rows = renderToStaticMarkup(
    createElement(StepList, {
      steps: [step as never],
      approvals: [
        approval({ id: 'a1', stepId: 's1', status: 'approved' }),
        approval({ id: 'a2', stepId: 's1', status: 'denied', unanswered: true }),
      ],
    }),
  )
  assert.match(rows, /awr-tool--approval-approved awr-tool--site/)
  assert.match(rows, /<bdi dir="ltr">example\.com<\/bdi> · allowed</)
  assert.match(rows, /<bdi dir="ltr">example\.com<\/bdi> · not answered</)
  assert.ok(!rows.includes('trust me'), 'nor on the row is the input')
})

// ── over a real core run ─────────────────────────────────────────────────────

/** A model whose one step reads the addresses in turn, then answers. */
const reading = (urls: string[]) =>
  scriptedModel((info): Reply => {
    switch (stageOf(info)) {
      case 'planner':
        return { text: JSON.stringify({ thought: 'Read.', steps: [{ description: 'Read' }] }) }
      case 'executor': {
        const url = urls[info.results.length]
        return url ? { toolCalls: [{ name: 'web_fetch', args: { url } }] } : { text: 'Read.' }
      }
      case 'replanner':
        return { text: JSON.stringify({ decision: 'finish', reason: 'done' }) }
      default:
        return { text: 'All done.' }
    }
  })

/** The agent with `egress.ask` over a fetch of the test's, driven by the hook's answers. */
const agentReading = async (urls: string[], mode?: 'ask-all') => {
  const fetched: string[] = []
  const allowed: string[] = []
  const { model, calls } = reading(urls)
  const config = {
    model,
    toolMode: 'native' as const,
    // The refusals the test provokes would be warned about.
    logLevel: 'silent' as const,
    egress: {
      allow: ['docs.example.com'],
      ask: true,
      onAllowHost: (host: string) => void allowed.push(host),
      fetch: (async (input: unknown) => {
        fetched.push(String(input))
        return new Response('a page', { headers: { 'content-type': 'text/plain' } })
      }) as typeof fetch,
    },
    // A question a failing test leaves unanswered is denied, so the run ends and the test with it.
    toolApproval: { timeoutMs: 10_000, ...(mode ? { mode } : {}) },
  }
  const hook = renderHook(() => useAgent(config), undefined)
  await hook.settle(() => hook.result.current.status === 'ready', 'the agent')
  const done = hook.result.current.run('Read the prices')
  const asked: string[] = []
  /** The next question, as the card would be drawn from it. */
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
    const questions = hook.result.current.approvals.length
    const told = calls.filter((c) => stageOf(c) === 'executor').at(-1)!.results
    await hook.unmount()
    return { questions, told }
  }
  return { hook, next, finish, fetched, allowed }
}

test('"Once" is that call alone; "No" refuses and the host is not asked about again', async () => {
  const run = await agentReading([
    'https://example.com/one',
    'https://example.com/two',
    'https://example.com/three',
  ])
  const first = await run.next()
  assert.deepEqual(first.site, { host: 'example.com', url: 'https://example.com/one' })
  run.hook.result.current.approve(first.id)
  // The site again: "Once" was about one call.
  const second = await run.next()
  assert.equal(second.site?.url, 'https://example.com/two')
  run.hook.result.current.deny(second.id, 'the user declined')
  const { questions, told } = await run.finish()
  assert.equal(questions, 2, 'the third call is refused without a question')
  assert.deepEqual(run.fetched, ['https://example.com/one'])
  assert.deepEqual(run.allowed, [])
  assert.match(told[1], /the person declined example\.com/)
  assert.match(told[2], /already declined example\.com/)
})

test('"Always" allows the host and nothing else: web_fetch itself is still asked about', async () => {
  const run = await agentReading(
    ['https://example.com/one', 'https://example.com/two', 'https://other.example/three'],
    'ask-all',
  )
  const first = await run.next()
  assert.equal(first.site?.host, 'example.com')
  run.hook.result.current.approve(first.id, { remember: true })
  // Under "ask always" the tool's own consent is still asked, for the very host just allowed.
  const second = await run.next()
  assert.equal(second.name, 'web_fetch')
  assert.equal(second.site, undefined, 'no question about the site any more')
  run.hook.result.current.approve(second.id)
  // Another host is another question.
  const third = await run.next()
  assert.equal(third.site?.host, 'other.example')
  run.hook.result.current.deny(third.id, 'the user declined')
  const { questions } = await run.finish()
  assert.equal(questions, 3)
  assert.deepEqual(run.allowed, ['example.com'])
  assert.deepEqual(run.fetched, ['https://example.com/one', 'https://example.com/two'])
})
