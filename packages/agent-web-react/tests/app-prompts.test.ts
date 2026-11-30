// An MCP App's prompts: the input protection of their "yes" buttons (`createPromptArming`,
// `ArmedButton`), which frame a request belongs to (`isApprovalOfApp`), and what `useMcpAppHost`
// hands the gate (the frame, the server's connection). A consent boundary: every guard here has a
// test and a mutation check; `e2e/apps.spec.ts` drives them in a real browser.
import { renderHook } from './helpers/render-hook.ts'
import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  AppRequestPrompt,
  defaultLabels as L,
  ToolApprovalPrompt,
  useMcpAppHost,
  type AppRequestView,
  type ApprovalView,
  type AppView,
} from '../dist/index.js'

// ── the cards ────────────────────────────────────────────────────────────────

const appApproval = (frame?: string): ApprovalView => ({
  id: 'a1',
  name: 'travel__flights_hold',
  input: { flight: 'SL 418' },
  readOnly: false,
  status: 'pending',
  app: {
    server: 'travel',
    tool: 'flights.hold',
    resourceUri: 'ui://travel/results.html',
    ...(frame ? { frame } : {}),
  },
})

const buttonsOf = (markup: string) =>
  [...markup.matchAll(/<button([^>]*)>([^<]*)</g)].map(([, attrs, text]) => ({
    text,
    armed: !/aria-disabled="true"/.test(attrs),
  }))

test('guard cards: an app\'s "yes" buttons are armed buttons - "no" and the agent\'s own cards are not', () => {
  const app = renderToStaticMarkup(
    createElement(ToolApprovalPrompt, {
      approvals: [appApproval('frame-1')],
      onApprove: () => {},
      onDeny: () => {},
    }),
  )
  assert.deepEqual(buttonsOf(app), [
    { text: L.approve, armed: false },
    { text: L.alwaysAllow, armed: false },
    { text: L.deny, armed: true },
  ])
  // The card is the badge's target (focusable, never tabbed to) and names its frame.
  assert.match(
    app,
    /class="awr-approval awr-approval--app"[^>]*data-app="frame-1"[^>]*tabindex="-1"/,
  )
  // The model's own request: plain buttons, as before.
  const model = renderToStaticMarkup(
    createElement(ToolApprovalPrompt, {
      approvals: [{ ...appApproval(), app: undefined }],
      onApprove: () => {},
      onDeny: () => {},
    }),
  )
  assert.ok(buttonsOf(model).every((b) => b.armed))
  // A link, a file, sampling: each "yes" armed, each "no" not.
  const request = (patch: Partial<AppRequestView>): AppRequestView => ({
    id: 'r1',
    appId: 'frame-1',
    server: 'travel',
    kind: 'link',
    link: { href: 'https://a.test/', scheme: 'https://', host: 'a.test', rest: '/' },
    ...patch,
  })
  const requests = renderToStaticMarkup(
    createElement(AppRequestPrompt, {
      requests: [
        request({}),
        request({
          id: 'r2',
          kind: 'download',
          link: undefined,
          download: { name: 'a.csv', size: 10, source: 'embedded' },
        }),
        request({
          id: 'r3',
          kind: 'sampling',
          link: undefined,
          sampling: {
            server: 'travel',
            resourceUri: 'ui://travel/results.html',
            messages: [{ role: 'user', text: 'hi', images: [] }],
            maxTokens: 100,
          } as never,
        }),
        request({ id: 'r4', kind: 'message', link: undefined, text: 'Book it' }),
      ],
      onAnswer: () => {},
    }),
  )
  assert.deepEqual(buttonsOf(requests), [
    { text: L.appLinkOpen, armed: false },
    { text: L.appCancel, armed: true },
    { text: L.appDownloadSave, armed: false },
    { text: L.appCancel, armed: true },
    { text: L.appSamplingAllow, armed: false },
    { text: L.appSamplingAlways, armed: false },
    { text: L.appSamplingDeny, armed: true },
    { text: L.appMessageAccept, armed: false },
    { text: L.appMessageDiscard, armed: true },
  ])
  assert.equal((requests.match(/tabindex="-1"/g) ?? []).length, 4)
})

// ── which frame a request belongs to ─────────────────────────────────────────

const frameOf = (id: string): AppView => ({
  id,
  server: 'travel',
  tool: 'travel__flights_search',
  toolName: 'flights.search',
  resourceUri: 'ui://travel/results.html',
  input: {},
})

test("guard host: the gate is handed the asking frame and the server's connection, and the request is drawn with that frame", async () => {
  const calls: unknown[] = []
  let release: () => void = () => {}
  const connection = {
    readUiResource: async () => ({}) as never,
    appTool: (_server: string, name: string) =>
      name === 'flights.hold'
        ? { key: 'travel__flights_hold', readOnly: false, serverId: 'conn-1' }
        : undefined,
    callAppTool: async () => ({ content: [] }),
  }
  const approve = (call: unknown) => {
    calls.push(call)
    return new Promise<void>((resolve) => {
      release = resolve
    })
  }
  const a = frameOf('frame-a')
  const b = frameOf('frame-b')
  const hook = renderHook(
    (p: { approvals: ApprovalView[] }) =>
      useMcpAppHost({ connection, approve, approvals: p.approvals }),
    { approvals: [] as ApprovalView[] },
  )
  await hook.settle()
  const pending = hook.result.current.callTool(a, 'flights.hold', { flight: 'SL 418' })
  await hook.settle(() => calls.length === 1, 'the gate')
  assert.deepEqual(calls[0], {
    tool: 'travel__flights_hold',
    toolName: 'flights.hold',
    server: 'travel',
    resourceUri: 'ui://travel/results.html',
    input: { flight: 'SL 418' },
    readOnly: false,
    serverId: 'conn-1',
    frame: 'frame-a',
  })
  // The request, as `useAgent` puts it in `pendingApprovals`, belongs to frame a only.
  await hook.commit({ approvals: [appApproval('frame-a')] })
  await hook.settle()
  assert.equal(hook.result.current.pendingFor(a).approvals.length, 1)
  assert.equal(hook.result.current.pendingFor(b).approvals.length, 0)
  assert.equal(hook.result.current.isWaiting(a), true)
  assert.equal(hook.result.current.isWaiting(b), false)
  release()
  await pending
  await hook.unmount()
})
