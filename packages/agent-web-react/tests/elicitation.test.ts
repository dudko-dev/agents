import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import {
  AgentChat,
  createInitialAgentState,
  ElicitationPrompt,
  type ElicitationView,
  type McpElicitationRequest,
  type McpElicitationResult,
  type McpElicitationSchema,
  type PendingElicitation,
} from '../dist/index.js'
import * as main from '../dist/index.js'

// MCP elicitation, the React side: the queue the hooks hand the core as `onElicitation`, the
// form's fields and checks (the core's own rules, cross-checked against the core's validator),
// the link rule, and the prompt rendered to markup. The flows in a browser - typing, the popup,
// the server's view of the answer - are `e2e/elicitation.spec.ts`.

const html = (el: Parameters<typeof renderToStaticMarkup>[0]) => renderToStaticMarkup(el)

const request = (over: Partial<McpElicitationRequest> = {}): McpElicitationRequest => ({
  id: 'q1',
  server: 'crm',
  tool: 'crm__create_contact',
  mode: 'form',
  message: 'Who is the contact?',
  requestedSchema: {
    type: 'object',
    properties: { name: { type: 'string', title: 'Name' } },
    required: ['name'],
  },
  ...over,
})

test('the queue and the connect options are in ./mcp; the prompt and the form helpers in the main entry', () => {
  for (const name of ['createElicitationQueue', 'elicitationConnectOptions']) {
    assert.equal(name in main, false, `${name} belongs to ./mcp`)
  }
  for (const name of ['ElicitationPrompt', 'elicitationFields', 'elicitationFormAnswer']) {
    assert.equal(typeof (main as Record<string, unknown>)[name], 'function', `${name} is exported`)
  }
})

// ── the form: what each field is drawn as ────────────────────────────────

// The test server's form, as the core hands it to a host (checked, cleaned, capped).
const coreSchema = async (raw: unknown): Promise<McpElicitationSchema> => {
  const { normalizeMcpElicitationSchema } = (await import('@dudko.dev/agent-web/mcp')) as {
    normalizeMcpElicitationSchema: (
      raw: unknown,
    ) => { ok: true; value: McpElicitationSchema } | { ok: false; reason: string }
  }
  const out = normalizeMcpElicitationSchema(raw)
  assert.ok(out.ok, 'the core accepts the form')
  return out.value
}

const profile = async (): Promise<McpElicitationSchema> => {
  const { ELICIT_FORM_SCHEMA } = await import('@dudko.dev/test-servers')
  return coreSchema(ELICIT_FORM_SCHEMA)
}

// ── the prompt ───────────────────────────────────────────────────────────

const pending = (over: Partial<PendingElicitation> = {}): PendingElicitation => ({
  ...request(),
  ...over,
})
const noAnswer = (_id: string, _result: McpElicitationResult) => {}

test("prompt: the host's header says which server asks during which tool; the server's words are text, marked as the server's", () => {
  const out = html(
    createElement(ElicitationPrompt, {
      elicitations: [
        pending({
          message: 'Please <b>confirm</b> <script>alert(1)</script>',
          expiresAt: Date.now() + 240_500,
        }),
      ],
      onAnswer: noAnswer,
    }),
  )
  assert.match(out, /The MCP server “crm” asks for your input/)
  assert.match(out, /during <code class="awr-tool__name">crm__create_contact<\/code>/)
  assert.match(out, /class="awr-elicit__from">From the server “crm”</)
  // Markup from the server is shown as characters, never rendered.
  assert.match(out, /Please &lt;b&gt;confirm&lt;\/b&gt; &lt;script&gt;/)
  assert.doesNotMatch(out, /<script>|<b>/)
  // The server's text sits inside the box that says whose it is.
  assert.ok(out.indexOf('awr-elicit__from') < out.indexOf('Please &lt;b&gt;'))
  assert.match(out, /Cancelled automatically in 4:0\d/)
  // The three outcomes.
  assert.match(out, /<button type="submit"[^>]*>Submit<\/button>/)
  assert.match(out, />Decline<\/button>/)
  assert.match(out, />Cancel<\/button>/)
  // A required field is marked, with a word for assistive technology.
  assert.match(out, /Name<span class="awr-elicit__req"[^>]*><span aria-hidden="true">\*<\/span>/)
  assert.match(out, /\(required\)/)
  assert.doesNotMatch(out, /<a\s/)
})

test('prompt: every control of a form, with the defaults filled in', async () => {
  const out = html(
    createElement(ElicitationPrompt, {
      elicitations: [pending({ requestedSchema: await profile() })],
      onAnswer: noAnswer,
    }),
  )
  assert.match(out, /type="email"/)
  assert.match(out, /type="url"/)
  assert.match(out, /type="date"/)
  assert.match(out, /type="datetime-local"/)
  // Numbers are typed as text, so a value that does not parse can be named, not swallowed.
  assert.match(out, /inputMode="decimal"[^>]*value="5"|value="5"[^>]*inputMode="decimal"/i)
  assert.match(out, /inputMode="numeric"/i)
  assert.match(out, /<select[^>]*>.*<option value="red" selected="">red<\/option>/)
  assert.match(out, /<option value="l">Large<\/option>/)
  assert.match(out, /<legend class="awr-elicit__label">Toppings<\/legend>/)
  assert.match(out, /checked=""[^>]*\/><span>English<\/span>/)
  assert.match(out, /Your name/)
})

test('prompt: several questions are shown one at a time, with a count', () => {
  const out = html(
    createElement(ElicitationPrompt, {
      elicitations: [
        pending({ id: 'a', message: 'First question' }),
        pending({ id: 'b', message: 'Second question' }),
      ],
      onAnswer: noAnswer,
    }),
  )
  assert.match(out, /class="awr-elicit__count">1 of 2</)
  assert.match(out, /First question/)
  assert.doesNotMatch(out, /Second question/)
  assert.equal(out.match(/<section/g)?.length, 1)
})

test('prompt, link: the host first, the whole address as text, an Open button - and no link to follow', () => {
  const url = 'https://pay.example.com/checkout?session=abc'
  const out = html(
    createElement(ElicitationPrompt, {
      elicitations: [pending({ mode: 'url', url, requestedSchema: undefined })],
      onAnswer: noAnswer,
    }),
  )
  assert.match(out, /class="awr-elicit__host">pay\.example\.com</)
  assert.match(
    out,
    /<code class="awr-elicit__url">https:\/\/pay\.example\.com\/checkout\?session=abc<\/code>/,
  )
  assert.match(out, /Open in a new tab<\/button>/)
  // "Finished" comes only after the user opened it.
  assert.doesNotMatch(out, /I have finished there/)
  assert.doesNotMatch(out, /<a\s|href=/)
})

test('prompt, link: anything but https (http on loopback) has no Open action', () => {
  for (const url of ['http://pay.example.com/', 'javascript:alert(1)']) {
    const out = html(
      createElement(ElicitationPrompt, {
        elicitations: [pending({ mode: 'url', url, requestedSchema: undefined })],
        onAnswer: noAnswer,
      }),
    )
    assert.doesNotMatch(out, /Open in a new tab/, url)
    assert.match(out, /not a secure \(https\) address/, url)
    assert.match(out, />Decline<\/button>/)
  }
})

const outcome = (over: Partial<ElicitationView>): ElicitationView => ({
  id: 'q9',
  server: 'crm',
  tool: 'crm__create_contact',
  mode: 'form',
  message: 'Who?',
  status: 'cancelled',
  ...over,
})

test("prompt: a question nobody answered says so, with the core's reason; one the user decided does not", () => {
  const out = html(
    createElement(ElicitationPrompt, {
      elicitations: [],
      onAnswer: noAnswer,
      outcomes: [
        outcome({ id: 't', automatic: true, reason: 'timeout' }),
        outcome({ id: 'd', status: 'declined', automatic: false }),
        outcome({ id: 'p', status: 'pending' }),
      ],
    }),
  )
  assert.equal(out.match(/class="awr-elicit-outcome"/g)?.length, 1)
  assert.match(
    out,
    /A question from the MCP server “crm” was answered automatically, and its tool call did not finish: nobody answered in time\./,
  )
  assert.match(out, /data-reason="timeout"/)
  assert.match(out, /aria-label="Dismiss"/)
  // Hidden on request; nothing at all when there is nothing to show.
  assert.equal(
    html(
      createElement(ElicitationPrompt, {
        elicitations: [],
        onAnswer: noAnswer,
        outcomes: [outcome({ automatic: true, reason: 'timeout' })],
        showOutcomes: false,
      }),
    ),
    '',
  )
  assert.equal(html(createElement(ElicitationPrompt, { elicitations: [], onAnswer: noAnswer })), '')
})

test('prompt: relabelled, replaced, the expiry note hidden; a helper that asks is named', () => {
  const relabelled = html(
    createElement(ElicitationPrompt, {
      elicitations: [pending({ subagent: { id: 'h1', depth: 1 } })],
      outcomes: [
        outcome({
          id: 'q1',
          status: 'pending',
          subagent: { id: 'h1', depth: 1, role: 'Researcher' },
        }),
      ],
      onAnswer: noAnswer,
      showExpiry: false,
      labels: { elicitationSubmit: 'Senden', elicitationErrors: { required: (f) => `${f}!` } },
    }),
  )
  assert.match(relabelled, />Senden<\/button>/)
  assert.match(relabelled, /a call by the helper “Researcher”/)
  assert.match(relabelled, /data-subagent="h1"/)
  assert.doesNotMatch(relabelled, /awr-elicit__expiry/)

  const replaced = html(
    createElement(ElicitationPrompt, {
      elicitations: [pending()],
      onAnswer: noAnswer,
      renderElicitation: (e, fallback, answer) =>
        createElement(
          'div',
          { 'data-mine': e.id, onClick: () => answer({ action: 'cancel' }) },
          fallback,
        ),
    }),
  )
  assert.match(replaced, /<div data-mine="q1"><section/)
})

test('AgentChat shows the prompt beside the consent cards, and hides it on request', () => {
  const controller = {
    ...createInitialAgentState(),
    pendingApprovals: [],
    approvalMode: 'autopilot',
    isRunning: true,
    isReady: true,
    run: async () => undefined,
    stop: () => {},
    send: () => false,
    stopSubagent: () => false,
    forgetSkill: async () => false,
    sendUndelivered: () => {},
    discardUndelivered: () => {},
    reset: () => {},
    reload: () => {},
    approve: () => {},
    deny: () => {},
    setApprovalMode: () => {},
    compact: async () => undefined,
    sessionId: 's',
    loadChat: () => {},
    agent: undefined,
  } as unknown as Parameters<typeof AgentChat>[0]['controller']
  const props = {
    controller,
    elicitations: [pending()],
    onElicitationAnswer: noAnswer,
    composer: false as const,
  }
  const shown = html(createElement(AgentChat, props))
  assert.match(shown, /class="awr-elicit awr-elicit--form"/)
  assert.match(shown, /The MCP server “crm” asks for your input/)
  assert.doesNotMatch(
    html(createElement(AgentChat, { ...props, showElicitation: false })),
    /awr-elicit/,
  )
  // Without the hook's answer callback there is nothing to answer with: no prompt.
  assert.doesNotMatch(
    html(createElement(AgentChat, { ...props, onElicitationAnswer: undefined })),
    /awr-elicit/,
  )
})
