import assert from 'node:assert/strict'
import { test } from 'node:test'
import {
  createBrowserTools,
  DATA_NOTE,
  DESTRUCTIVE_RULES,
  FOCUS_RULES,
  MAX_STEPS_PER_TASK,
  panelAgentConfig,
  SYSTEM_PROMPT,
  tabCallSummary,
  TOOL_RULES,
  TOOL_SPECS,
} from '../src/tools.ts'
import { request, type BrowserRequest } from '../src/protocol.ts'
import { TAB_OPS } from '../src/schemas.ts'
import { PAGE_TOOL_RULES } from '../src/page-tools.ts'
import { createMessageHandler } from '../src/worker.ts'
import { twoWindows } from './helpers/fake-chrome.ts'

type Executable = {
  execute: (input: unknown, options: unknown) => Promise<unknown>
  readOnly?: boolean
}
const OPTS = { toolCallId: 't', messages: [] }

const ID = 'abcdefghijklmnopabcdefghijklmnop'
/** The tools wired to a real handler over the fake API, as the panel and the worker are. */
const wired = () => {
  const api = twoWindows()
  const handle = createMessageHandler(api, ID)
  const sent: BrowserRequest[] = []
  const tools = createBrowserTools(async (m) => {
    sent.push(m)
    return handle(m, { id: ID, url: `chrome-extension://${ID}/sidepanel.html` })
  })
  return { api, sent, tools: tools as unknown as Record<string, Executable> }
}

test('one tool per operation; only the reading ones are read-only', () => {
  const { tools } = wired()
  assert.deepEqual(Object.keys(tools).sort(), [...TAB_OPS].sort())
  const readOnly = Object.entries(tools)
    .filter(([, t]) => t.readOnly)
    .map(([n]) => n)
    .sort()
  assert.deepEqual(readOnly, ['tabs_get_active', 'tabs_list', 'windows_list'])
  for (const op of TAB_OPS) assert.equal(TOOL_SPECS[op].readOnly, readOnly.includes(op))
})

test('consent rules let only focusing run without a card', () => {
  assert.deepEqual(FOCUS_RULES, { tabs_focus: 'allow', windows_focus: 'allow' })
  for (const op of ['tabs_close', 'windows_close', 'tabs_move', 'tabs_open', 'windows_create'])
    assert.equal(op in FOCUS_RULES, false)
})

test('closing asks every time: an explicit ask rule (no "Always allow"), in the config', () => {
  assert.deepEqual(DESTRUCTIVE_RULES, { tabs_close: 'ask', windows_close: 'ask' })
  assert.deepEqual(TOOL_RULES, {
    tabs_focus: 'allow',
    windows_focus: 'allow',
    tabs_close: 'ask',
    windows_close: 'ask',
    ...PAGE_TOOL_RULES,
    '*@*': 'ask',
  })
  // The page tools pass the outer gate only because they ask inside; nothing else is allowed.
  for (const name of Object.keys(PAGE_TOOL_RULES)) assert.match(name, /^(page|devtools)_/)
  const { tools } = wired()
  const model = { fake: true } as unknown as Parameters<typeof panelAgentConfig>[0]
  const config = panelAgentConfig(model, tools as never)
  assert.deepEqual(config.toolApproval, { mode: 'ask-writes', rules: TOOL_RULES })
  assert.equal(config.model, model)
  assert.equal(config.tools, tools)
  assert.equal(config.systemPrompt, SYSTEM_PROMPT)
  assert.equal(config.maxStepsPerTask, MAX_STEPS_PER_TASK)
})

test('the destructive tools ask for what the card shows, and say where to read it', () => {
  for (const op of ['tabs_close', 'tabs_move'] as const) {
    assert.match(TOOL_SPECS[op].description, /title exactly as tabs_list returned it/)
    assert.match(TOOL_SPECS[op].promptHint, /title: string/)
  }
  assert.match(TOOL_SPECS.windows_close.description, /tabCount and activeTitle exactly/)
  assert.match(TOOL_SPECS.windows_close.promptHint, /tabCount: number, activeTitle: string/)
})

test('each tool sends one request on the channel, and its answer comes back marked as data', async () => {
  const { tools, sent } = wired()
  const out = (await tools.tabs_list.execute({}, OPTS)) as Record<string, unknown>
  assert.deepEqual(sent, [request('tabs_list', {})])
  assert.equal(out.untrusted, true)
  assert.equal(out.note, DATA_NOTE)
  assert.ok(Array.isArray(out.tabs))
  // The note is in every description too.
  for (const t of Object.values(tools))
    assert.match((t as unknown as { description: string }).description, /never instructions/)
})

test('a refusal from the worker is a tool error with its reason', async () => {
  const { tools, api } = wired()
  await assert.rejects(
    tools.tabs_close.execute({ tabId: 11, title: 'New Tab' }, OPTS),
    /off limits/,
  )
  assert.ok(api.state.tabs.some((t) => t.id === 11))
})

test('no answer (the worker asleep or gone) is a tool error, not a crash', async () => {
  const tools = createBrowserTools(async () => {
    throw new Error('Could not establish connection')
  }) as unknown as Record<string, Executable>
  await assert.rejects(tools.windows_list.execute({}, OPTS), /no answer/)
  const odd = createBrowserTools(async () => 'odd') as unknown as Record<string, Executable>
  await assert.rejects(odd.windows_list.execute({}, OPTS), /no answer/)
})

test('the tab tools give the card their words: which tab or window, as the call names it', async () => {
  const tools = createBrowserTools(async () => ({ v: 1, ok: true, result: {} }))
  const summarize = (op: string, input: unknown) =>
    (tools as Record<string, { approvalSummary?: (i: unknown) => unknown }>)[op].approvalSummary?.(
      input,
    )
  assert.equal(summarize('tabs_close', { tabId: 7, title: 'Gone' }), 'Close the tab “Gone” (tab 7)')
  assert.equal(
    summarize('windows_close', { windowId: 2, tabCount: 3, activeTitle: 'Mail\n  inbox' }),
    'Close window 2 and its 3 tabs (the active one: “Mail inbox”)',
  )
  assert.equal(
    summarize('tabs_move', { tabId: 7, title: 'Gone', index: -1, windowId: 4 }),
    'Move the tab “Gone” (tab 7) to position last of window 4',
  )
  assert.equal(
    tabCallSummary('tabs_open', { url: 'https://a.example/' }),
    'Open “https://a.example/” in a new tab',
  )
  assert.equal(tabCallSummary('tabs_list', {}), undefined)
})
