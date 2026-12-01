import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createBrowserTools, DATA_NOTE, FOCUS_RULES, TOOL_SPECS } from '../src/tools.ts'
import { request, type BrowserRequest } from '../src/protocol.ts'
import { BROWSER_OPS } from '../src/schemas.ts'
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
  assert.deepEqual(Object.keys(tools).sort(), [...BROWSER_OPS].sort())
  const readOnly = Object.entries(tools)
    .filter(([, t]) => t.readOnly)
    .map(([n]) => n)
    .sort()
  assert.deepEqual(readOnly, ['tabs_get_active', 'tabs_list', 'windows_list'])
  for (const op of BROWSER_OPS) assert.equal(TOOL_SPECS[op].readOnly, readOnly.includes(op))
})

test('consent rules let only focusing run without a card', () => {
  assert.deepEqual(FOCUS_RULES, { tabs_focus: 'allow', windows_focus: 'allow' })
  for (const op of ['tabs_close', 'windows_close', 'tabs_move', 'tabs_open', 'windows_create'])
    assert.equal(op in FOCUS_RULES, false)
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
  await assert.rejects(tools.tabs_close.execute({ tabId: 11 }, OPTS), /off limits/)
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
