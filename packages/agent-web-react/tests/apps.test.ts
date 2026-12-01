import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import type { AgentEvent } from '@dudko.dev/agent-web'
import {
  agentStateReducer,
  appLinkOf,
  AppRequestPrompt,
  createInitialAgentState,
  defaultLabels,
  MCP_APP_REFUSED,
  MCP_APP_RELAY,
  McpAppBridge,
  McpAppFrame,
  mcpAppHostCapabilities,
  McpAppLine,
  MessageList,
  ToolApprovalPrompt,
  type AgentAction,
  type AgentUiState,
  type AppLink,
  type AppView,
  type McpAppBridgeHandlers,
  type McpAppHost,
  type McpAppRpcMessage,
} from '../dist/index.js'

// MCP Apps on the host's side: the frame's policy and shell, the bridge (the extension's
// JSON-RPC, method by method), what the reducer keeps, and the parts as markup. A security
// boundary: every guard has a test named "guard …" here, and e2e/apps.spec.ts proves the same in
// a real browser against a real MCP server and a hostile app.

const event = (state: AgentUiState, e: AgentEvent): AgentUiState =>
  agentStateReducer(state, { type: 'event', event: e } as AgentAction)
const html = (node: Parameters<typeof renderToStaticMarkup>[0]): string =>
  renderToStaticMarkup(node)

test('guard relay: by window, both ways, and never the reserved sandbox-* messages', () => {
  // The relay runs in the shell; play it with stand-ins for the two windows.
  const sent: { to: string; data: unknown }[] = []
  const inner = { postMessage: (data: unknown) => sent.push({ to: 'app', data }) }
  const parent = { postMessage: (data: unknown) => sent.push({ to: 'page', data }) }
  let listener: (e: { source: unknown; data: unknown }) => void = () => {}
  new Function('document', 'addEventListener', 'parent', MCP_APP_RELAY)(
    { getElementById: (id: string) => (id === 'app' ? { contentWindow: inner } : null) },
    (type: string, fn: typeof listener) => {
      if (type === 'message') listener = fn
    },
    parent,
  )
  const msg = { jsonrpc: '2.0', id: 1, method: 'ui/initialize' }
  listener({ source: inner, data: msg })
  listener({ source: parent, data: { jsonrpc: '2.0', id: 1, result: {} } })
  listener({ source: {}, data: msg }) // another window: nothing
  listener({
    source: inner,
    data: { jsonrpc: '2.0', method: 'ui/notifications/sandbox-proxy-ready' },
  })
  listener({
    source: parent,
    data: {
      jsonrpc: '2.0',
      method: 'ui/notifications/sandbox-resource-ready',
      params: { html: 'x' },
    },
  })
  assert.deepEqual(sent, [
    { to: 'page', data: msg },
    { to: 'app', data: { jsonrpc: '2.0', id: 1, result: {} } },
  ])
})

test('guard link: http(s), a host, no credentials, not too long - the host taken apart for the prompt', () => {
  assert.deepEqual(appLinkOf('https://example-air.test/checkout?offer=SL418'), {
    href: 'https://example-air.test/checkout?offer=SL418',
    scheme: 'https://',
    host: 'example-air.test',
    rest: '/checkout?offer=SL418',
  })
  // An internationalised name is shown as the browser will go there: punycode.
  assert.equal(appLinkOf('https://аpple.com/')?.host, 'xn--pple-43d.com')
  for (const bad of [
    'javascript:alert(1)',
    'data:text/html,<script>1</script>',
    'blob:https://x.test/1',
    'file:///etc/passwd',
    'ftp://x.test/',
    'https://user:pass@x.test/',
    'https://x.test@evil.test/',
    'not a url',
    `https://x.test/${'a'.repeat(3000)}`,
    42,
  ]) {
    assert.equal(appLinkOf(bad), undefined, String(bad).slice(0, 40))
  }
})

// ── the bridge ──────────────────────────────────────────────────────────────

interface IRig {
  bridge: McpAppBridge
  sent: McpAppRpcMessage[]
  calls: { name: string; args: unknown }[]
  links: AppLink[]
  messages: string[]
  heights: number[]
  answer: (id: number) => McpAppRpcMessage | undefined
  flush: () => Promise<void>
}

const rig = (
  handlers: Partial<McpAppBridgeHandlers> = {},
  extra: { toolResult?: unknown } = { toolResult: { content: [{ type: 'text', text: 'r' }] } },
): IRig => {
  const sent: McpAppRpcMessage[] = []
  const calls: { name: string; args: unknown }[] = []
  const links: AppLink[] = []
  const messages: string[] = []
  const heights: number[] = []
  const bridge = new McpAppBridge({
    post: (m) => sent.push(m),
    handlers: {
      callTool: async (name, args) => {
        calls.push({ name, args })
        return { content: [{ type: 'text', text: `ok:${name}` }] }
      },
      openLink: async (link) => {
        links.push(link)
        return true
      },
      message: async (text) => {
        messages.push(text)
        return true
      },
      resize: (h) => heights.push(h),
      ...handlers,
    },
    hostInfo: { name: 'test-host', version: '1' },
    hostCapabilities: mcpAppHostCapabilities(),
    hostContext: { theme: 'dark' },
    toolInput: { from: 'LIS' },
    ...extra,
  })
  return {
    bridge,
    sent,
    calls,
    links,
    messages,
    heights,
    answer: (id) => sent.find((m) => 'id' in m && m.id === id && !('method' in m)),
    flush: () => new Promise((resolve) => setTimeout(resolve, 0)),
  }
}

const req = (id: number, method: string, params?: unknown) => ({
  jsonrpc: '2.0',
  id,
  method,
  params,
})
const ready = async (r: IRig) => {
  r.bridge.receive(
    req(1, 'ui/initialize', { protocolVersion: '2026-01-26', appInfo: {}, appCapabilities: {} }),
  )
  r.bridge.receive({ jsonrpc: '2.0', method: 'ui/notifications/initialized' })
  await r.flush()
}

test('guard link: a bad URL never reaches the host; a declined one is an error for the app', async () => {
  const r = rig()
  await ready(r)
  r.bridge.receive(req(50, 'ui/open-link', { url: 'javascript:alert(1)' }))
  r.bridge.receive(req(51, 'ui/open-link', {}))
  r.bridge.receive(req(52, 'ui/open-link', { url: 'https://example-air.test/x' }))
  await r.flush()
  assert.equal((r.answer(50) as { error: { code: number } }).error.code, -32602)
  assert.equal((r.answer(51) as { error: { code: number } }).error.code, -32602)
  assert.deepEqual(
    r.links.map((l) => l.host),
    ['example-air.test'],
  )
  assert.deepEqual((r.answer(52) as { result: unknown }).result, {})
  const declined = rig({ openLink: async () => false })
  await ready(declined)
  declined.bridge.receive(req(53, 'ui/open-link', { url: 'https://example-air.test/x' }))
  await declined.flush()
  assert.deepEqual((declined.answer(53) as { error: unknown }).error, {
    code: MCP_APP_REFUSED,
    message: 'Link opening denied by user',
  })
})

// ── the reducer ─────────────────────────────────────────────────────────────

const step = { id: 's1', description: 'Search flights' }
const appEvent = (id = 'mcp-app-1'): AgentEvent => ({
  type: 'mcp.app',
  id,
  server: 'travel',
  tool: 'travel__flights_search',
  toolName: 'flights.search',
  resourceUri: 'ui://travel/results.html',
  input: { from: 'LIS', to: 'VIE' },
  result: { structuredContent: { flights: [] } },
  step,
})

const runWithApp = (): AgentUiState => {
  let s = createInitialAgentState()
  s = event(s, { type: 'run.start', goal: 'Find a flight' })
  s = event(s, { type: 'step.start', step, index: 1, total: 1 })
  s = event(s, {
    type: 'step.tool-call',
    step,
    name: 'travel__flights_search',
    input: { from: 'LIS' },
  })
  s = event(s, appEvent())
  s = event(s, appEvent()) // a repeated event is the same app
  s = event(s, {
    type: 'step.tool-result',
    step,
    name: 'travel__flights_search',
    output: 'ok',
    ok: true,
  })
  // The step's result is the authority on its calls: the tag must survive it.
  s = event(s, {
    type: 'step.complete',
    step,
    result: {
      step,
      summary: 'found',
      blocked: false,
      toolCalls: [
        { name: 'travel__flights_search', input: { from: 'LIS' }, output: 'ok', ok: true },
      ],
    },
  } as AgentEvent)
  return s
}

// ── the parts, as markup ────────────────────────────────────────────────────

const L = defaultLabels
const appView: AppView = {
  id: 'mcp-app-1',
  server: 'travel',
  tool: 'travel__flights_search',
  toolName: 'flights.search',
  resourceUri: 'ui://travel/results.html',
  input: {},
}
const host = (patch: Partial<McpAppHost> = {}): McpAppHost => ({
  connected: true,
  read: () => new Promise(() => {}),
  tool: () => undefined,
  callTool: async () => ({}),
  openLink: async () => true,
  message: async () => true,
  requests: [],
  answer: () => {},
  isWaiting: () => false,
  pendingFor: () => ({ approvals: [], requests: [] }),
  ...patch,
})

test('guard chrome: the app’s label and controls are the host’s, outside any frame', () => {
  const markup = html(
    createElement(McpAppFrame, { app: appView, host: host(), onOpenPanel: () => {} }),
  )
  assert.ok(markup.includes(L.appFrom('travel')))
  assert.ok(markup.includes(L.appSandboxed))
  assert.ok(markup.includes(`aria-label="${L.appOpenPanel}"`))
  assert.ok(markup.includes(`aria-label="${L.appMenu}"`))
  // Before the app is read: a loading line, and no frame yet.
  assert.ok(markup.includes(L.appLoading))
  assert.doesNotMatch(markup, /<iframe/)
  // Folded: one line and a button.
  const line = html(
    createElement(McpAppFrame, { app: appView, host: host(), defaultCollapsed: true }),
  )
  assert.ok(line.includes(L.appHidden) && line.includes(`>${L.appShow}</button>`))
  assert.doesNotMatch(line, /<iframe/)
  const waiting = html(
    createElement(McpAppFrame, { app: appView, host: host({ isWaiting: () => true }) }),
  )
  assert.ok(waiting.includes(L.appWaiting) && waiting.includes('is-waiting'))
  const back = html(
    createElement(McpAppLine, {
      app: appView,
      note: L.appInPanel,
      action: L.appBringBack,
      onAction: () => {},
    }),
  )
  assert.ok(back.includes(L.appInPanel) && back.includes(L.appBringBack))
})

test('guard prompts where the app is: in the panel the host draws them in its chrome, above the frame, never inside it', () => {
  const prompt = () =>
    createElement(ToolApprovalPrompt, {
      approvals: [
        {
          id: 'a1',
          name: 'travel__flights_hold',
          input: { flight: 'SL 418' },
          readOnly: false,
          status: 'pending',
          app: { server: 'travel', tool: 'flights.hold', resourceUri: appView.resourceUri },
        },
      ],
      onApprove: () => {},
      onDeny: () => {},
    })
  const waiting = host({ isWaiting: () => true })
  const panel = html(
    createElement(McpAppFrame, {
      app: appView,
      host: waiting,
      variant: 'panel',
      renderPrompts: prompt,
    }),
  )
  const region = panel.indexOf('awr-frame__prompts')
  assert.ok(region > 0, 'drawn in the panel')
  assert.ok(panel.includes(L.approvalLeadApp('travel')))
  // After the host's head, before the app's box (the loading line stands where the well will).
  assert.ok(region > panel.indexOf('awr-frame__head'))
  assert.ok(region < panel.indexOf(L.appLoading))
  assert.doesNotMatch(panel.slice(region), /awr-frame__well[^]*awr-frame__prompts/)
  // The badge is a button: it takes the focus to the prompt.
  assert.match(
    panel,
    new RegExp(`<button[^>]*class="awr-frame__state"[^>]*>${L.appWaiting}</button>`),
  )
  assert.ok(panel.includes(`aria-label="${L.appPromptsLabel('travel')}"`))
  // Inline: the transcript has the prompt, the frame does not draw it.
  const inline = html(
    createElement(McpAppFrame, { app: appView, host: waiting, renderPrompts: prompt }),
  )
  assert.doesNotMatch(inline, /awr-frame__prompts/)
  assert.ok(!inline.includes(L.approvalLeadApp('travel')))
  // Nothing waiting: no region.
  const idle = html(
    createElement(McpAppFrame, {
      app: appView,
      host: host(),
      variant: 'panel',
      renderPrompts: () => null,
    }),
  )
  assert.doesNotMatch(idle, /awr-frame__prompts/)
})

test('guard consent labels: a tool call an app asks for says so, with the server’s own tool name', () => {
  const markup = html(
    createElement(ToolApprovalPrompt, {
      approvals: [
        {
          id: 'a1',
          name: 'travel__flights_book',
          input: { flight: 'SL 418' },
          readOnly: false,
          status: 'pending',
          app: { server: 'travel', tool: 'flights.book', resourceUri: 'ui://travel/results.html' },
        },
      ],
      onApprove: () => {},
      onDeny: () => {},
    }),
  )
  assert.ok(markup.includes(L.approvalLeadApp('travel')))
  assert.ok(markup.includes('<code class="awr-tool__name">flights.book</code>'))
  assert.ok(markup.includes(L.approvalFromApp('travel', false)))
  assert.doesNotMatch(markup, new RegExp(L.approvalLead))
  for (const button of [L.approve, L.alwaysAllow, L.deny]) assert.ok(markup.includes(`>${button}<`))
})

test('guard link prompt: the host is what stands out; the text of a message is text', () => {
  const link = appLinkOf('https://example-air.test/checkout?offer=SL418&x=<b>')!
  const markup = html(
    createElement(AppRequestPrompt, {
      requests: [
        { id: 'r1', appId: 'mcp-app-1', server: 'travel', kind: 'link', link },
        {
          id: 'r2',
          appId: 'mcp-app-1',
          server: 'travel',
          kind: 'message',
          text: '<img src=x onerror=alert(1)>',
        },
      ],
      onAnswer: () => {},
    }),
  )
  assert.ok(markup.includes('https://<b>example-air.test</b>/checkout?offer=SL418&amp;x=%3Cb%3E'))
  assert.ok(markup.includes(L.appLinkLead('travel')) && markup.includes(`>${L.appLinkOpen}<`))
  assert.ok(markup.includes('&lt;img src=x onerror=alert(1)&gt;'))
  assert.doesNotMatch(markup, /<img/)
  assert.ok(
    markup.includes(L.appMessageLead('travel')) && markup.includes(`>${L.appMessageAccept}<`),
  )
})

test('MessageList: an answer’s apps between its activity and its text, counted; none without renderApp', () => {
  const message = { ...runWithApp().messages[1], content: 'Three flights.', pending: false }
  const drawn = html(
    createElement(MessageList, {
      messages: [message],
      renderApp: (app) => createElement('div', { className: 'drawn' }, app.id),
    }),
  )
  assert.ok(drawn.includes('<div class="drawn">mcp-app-1</div>'))
  assert.ok(drawn.indexOf('drawn') < drawn.indexOf('Three flights.'))
  assert.ok(drawn.includes(L.appsCount(1)))
  assert.ok(drawn.includes(`awr-tool__tag--app`))
  const plain = html(createElement(MessageList, { messages: [message] }))
  assert.doesNotMatch(plain, /drawn|1 app\b/)
  const hidden = html(
    createElement(MessageList, {
      messages: [message],
      showApps: false,
      renderApp: () => createElement('div', { className: 'drawn' }),
    }),
  )
  assert.doesNotMatch(hidden, /drawn/)
})
