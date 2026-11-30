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
  createPromptArming,
  defaultLabels as L,
  isApprovalOfApp,
  PROMPT_ARM_MS,
  ToolApprovalPrompt,
  useMcpAppHost,
  type AppRequestView,
  type ApprovalView,
  type AppView,
} from '../dist/index.js'

// ── arming, pure ─────────────────────────────────────────────────────────────

/** A button shown at `at`, still, sampled every frame until `until`. */
const shownAt = (at: number, until: number, where = '10,20,80,30') => {
  const arming = createPromptArming()
  for (let t = at; t <= until; t += 16) arming.sample(where, t)
  return arming
}

test('guard arming: a "yes" takes no click until it has been shown and still for 500 ms', () => {
  assert.equal(PROMPT_ARM_MS, 500)
  const early = shownAt(0, 480)
  assert.equal(early.armed, false)
  early.pointerDown(480)
  assert.equal(early.click(1, 481), false, 'a click before the arming does nothing')
  const ready = shownAt(0, 520)
  assert.equal(ready.armed, true)
  ready.pointerDown(530)
  assert.equal(ready.click(1, 540), true, 'a real click after the arming counts')
})

test('guard arming: a move, a cover or a hidden page disarms it, and the wait starts again', () => {
  const arming = shownAt(0, 600)
  assert.equal(arming.armed, true)
  // The layout moved it (the frame above grew, the prompt slid under the pointer).
  assert.equal(arming.sample('10,140,80,30', 616), false)
  arming.pointerDown(700)
  assert.equal(arming.click(1, 710), false)
  for (let t = 632; t <= 1100; t += 16) arming.sample('10,140,80,30', t)
  assert.equal(arming.armed, false, 'not yet: 500 ms from the move')
  for (let t = 1116; t <= 1140; t += 16) arming.sample('10,140,80,30', t)
  assert.equal(arming.armed, true)
  // Covered, off screen, the page hidden: not shown.
  assert.equal(arming.sample(undefined, 1160), false)
  assert.equal(arming.sample('10,140,80,30', 1176), false, 'back: the wait starts again')
})

test('guard arming: a press that began before the arming never counts - the double-click on the app', () => {
  // The first click went to the app; the prompt appeared under the pointer; the second press
  // lands on it before it is armed, and its click comes after.
  const arming = createPromptArming()
  arming.sample('10,20,80,30', 0)
  arming.pointerDown(120)
  for (let t = 16; t <= 700; t += 16) arming.sample('10,20,80,30', t)
  assert.equal(arming.armed, true)
  assert.equal(arming.click(1, 710), false)
  // Nor does a click with no press on the button behind it.
  assert.equal(arming.click(1, 720), false)
  // Disarmed between the press and the click (it moved): not counted either.
  arming.pointerDown(730)
  arming.sample('10,22,80,30', 740)
  assert.equal(arming.click(1, 750), false)
})

test('guard arming: a key pressed for the app does not say yes - before the arming, or repeated', () => {
  // Typing went on while the prompt appeared: Enter / Space on it before the arming are swallowed.
  const typing = createPromptArming()
  typing.sample('1,1,1,1', 0)
  assert.equal(typing.keyDown({ key: ' ', repeat: false }, 100), false)
  for (let t = 16; t <= 700; t += 16) typing.sample('1,1,1,1', t)
  assert.equal(typing.click(0, 710), false, 'its click (on keyup) does nothing')
  assert.equal(typing.keyDown({ key: 'Enter', repeat: false }, 50), false)
  // A held key: its repeats never count, armed or not.
  assert.equal(typing.keyDown({ key: 'Enter', repeat: true }, 720), false)
  assert.equal(typing.click(0, 721), false)
  // A fresh key once armed: counts.
  assert.equal(typing.keyDown({ key: 'Enter', repeat: false }, 800), true)
  assert.equal(typing.click(0, 801), true)
  assert.equal(typing.keyDown({ key: ' ', repeat: false }, 900), true)
  assert.equal(typing.click(0, 950), true)
  // Other keys (Tab to it, Escape) are not touched.
  assert.equal(typing.keyDown({ key: 'Tab', repeat: false }, 10), true)
  // Assistive technology activates it with no key and no pointer: only once armed.
  const at = createPromptArming()
  at.sample('1,1,1,1', 0)
  assert.equal(at.click(0, 10), false)
  for (let t = 16; t <= 520; t += 16) at.sample('1,1,1,1', t)
  assert.equal(at.click(0, 530), true)
})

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

test('guard prompts by frame: two frames of one app each have their own requests', () => {
  const a = frameOf('frame-a')
  const b = frameOf('frame-b')
  assert.equal(isApprovalOfApp(appApproval('frame-a'), a), true)
  assert.equal(isApprovalOfApp(appApproval('frame-a'), b), false, 'not the other frame of it')
  // A request that names no frame (a host's own gate): by its server and resource.
  assert.equal(isApprovalOfApp(appApproval(), b), true)
  assert.equal(isApprovalOfApp({ ...appApproval('frame-a'), status: 'approved' }, a), false)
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
