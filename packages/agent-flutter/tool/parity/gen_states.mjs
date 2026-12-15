// The chat states both sides draw for the look comparison (web | Flutter): written once as events
// the two reducers fold, so the pictures show the same conversation. `node gen_states.mjs` writes
// states.json beside this file.
import { writeFileSync } from 'node:fs'

const step = { id: 's1', description: 'Look up the order', expectedOutcome: 'Its state' }
const step2 = { id: 's2', description: 'Check the warehouse stock for the order and its boxes' }
const step3 = { id: 's3', description: 'Write the answer' }
const usage = {
  inputTokens: 12345,
  outputTokens: 456,
  totalTokens: 12801,
  reasoningTokens: 120,
  cachedInputTokens: 9000,
}
const plan = { thought: 'Three steps.', steps: [step, step2, step3] }
const lookup = { id: 42, fields: ['state', 'warehouse', 'eta'] }

const done = [
  { type: 'run.start', goal: 'Where is my order 42? Please check the warehouse too.' },
  { type: 'plan.created', plan },
  { type: 'step.start', step, index: 1, total: 3, tier: 'light', model: 'gemini-3.5-flash' },
  { type: 'step.reasoning-delta', step, delta: 'The order id is 42.' },
  { type: 'step.tool-call', step, name: 'lookup_order', input: lookup },
  {
    type: 'step.tool-result',
    step,
    name: 'lookup_order',
    ok: true,
    output: { state: 'shipped', warehouse: 'Minsk', eta: '2026-12-12' },
  },
  {
    type: 'step.complete',
    step,
    result: {
      summary: 'Shipped.',
      blocked: false,
      toolCalls: [{ name: 'lookup_order', input: lookup, output: { state: 'shipped' }, ok: true }],
    },
  },
  { type: 'step.start', step: step2, index: 2, total: 3, tier: 'light', model: 'gemini-3.5-flash' },
  { type: 'step.tool-call', step: step2, name: 'warehouse_stock', input: { order: 42 } },
  {
    type: 'step.tool-result',
    step: step2,
    name: 'warehouse_stock',
    ok: false,
    output: 'The warehouse service did not answer.',
  },
  {
    type: 'step.escalated',
    step: step2,
    from: 'light',
    to: 'strong',
    model: 'gemini-3.5-pro',
    reason: 'tool-failed',
  },
  { type: 'step.tool-call', step: step2, name: 'warehouse_stock', input: { order: 42 } },
  { type: 'step.tool-result', step: step2, name: 'warehouse_stock', ok: true, output: { boxes: 2 } },
  {
    type: 'step.complete',
    step: step2,
    result: {
      summary: 'Two boxes in Minsk.',
      blocked: false,
      toolCalls: [
        { name: 'warehouse_stock', input: { order: 42 }, output: 'no answer', ok: false },
        { name: 'warehouse_stock', input: { order: 42 }, output: { boxes: 2 }, ok: true },
      ],
    },
  },
  { type: 'step.start', step: step3, index: 3, total: 3, tier: 'light', model: 'gemini-3.5-flash' },
  {
    type: 'step.complete',
    step: step3,
    result: { summary: 'Answer written.', blocked: false, toolCalls: [] },
  },
  {
    type: 'final',
    text: 'Order 42 is shipped from Minsk in two boxes and arrives on 12 December.',
  },
  { type: 'usage', usage },
]

const running = [
  { type: 'run.start', goal: 'Research two things.', runId: 'run-1' },
  { type: 'plan.created', plan: { thought: 'Two steps.', steps: [step, step2] } },
  { type: 'step.start', step, index: 1, total: 2 },
  { type: 'step.tool-call', step, name: 'lookup_order', input: lookup },
  { type: 'step.tool-result', step, name: 'lookup_order', ok: true, output: { state: 'shipped' } },
  {
    type: 'step.complete',
    step,
    result: {
      summary: 'Shipped.',
      blocked: false,
      toolCalls: [{ name: 'lookup_order', input: lookup, output: { state: 'shipped' }, ok: true }],
    },
  },
  { type: 'step.start', step: step2, index: 2, total: 2 },
  { type: 'step.tool-call', step: step2, name: 'warehouse_stock', input: { order: 42 } },
  {
    type: 'subagent.start',
    id: 'h1',
    name: 'spawn_subagent',
    task: 'Count the boxes of order 42',
    parentId: 'run-1',
    depth: 1,
    dynamic: true,
    role: 'a careful clerk',
    tools: ['lookup_order'],
  },
]

const approval = [
  { type: 'run.start', goal: 'Note: buy milk.' },
  { type: 'step.start', step, index: 1, total: 1 },
  { type: 'step.tool-call', step, name: 'write_note', input: { text: 'buy milk' } },
  {
    type: 'tool.approval-requested',
    id: 'p1',
    name: 'write_note',
    input: { text: 'buy milk' },
    readOnly: false,
    step,
  },
]

const question = {
  id: 'q1',
  question: 'Which colour should the note be?',
  options: [{ label: 'Red' }, { label: 'Blue', description: 'calmer' }, { label: 'Green' }],
  multiple: false,
  allowOther: true,
}

const chats = [
  { id: 'chat-1', title: 'Where is my order 42?', updatedAt: 1700000000000, messageCount: 2 },
  { id: 'chat-2', title: 'A note about milk', updatedAt: 1699990000000, messageCount: 4 },
  {
    id: 'chat-3',
    title: 'A long title of a conversation that does not fit the row',
    updatedAt: 1699900000000,
    messageCount: 12,
  },
]
const files = [
  { path: '/notes/milk.md', text: '# Milk\n\nBuy two litres.\n' },
  { path: '/orders/42.json', text: '{"id": 42, "state": "shipped"}\n' },
  { path: '/report.csv', text: 'a,b\n1,2\n' },
]
const model = {
  label: 'Gemini 3.5 Flash',
  value: 'flash',
  options: [
    { id: 'flash', label: 'Gemini 3.5 Flash', group: 'fast' },
    { id: 'pro', label: 'Gemini 3.5 Pro', group: 'strong' },
  ],
}

/** name → what the page shows. */
const states = {
  empty: { events: [] },
  conversation: { events: done, context: 200000, usage: true },
  running: { events: running, status: 'running', chips: true },
  approval: { events: approval, status: 'running' },
  question: { events: [{ type: 'run.start', goal: 'Write a note.' }], status: 'running', question },
  composer: {
    events: [],
    chips: true,
    attachments: [
      { name: 'report.csv', mediaType: 'text/csv', text: 'a,b\n1,2\n' },
      { name: 'notes.txt', mediaType: 'text/plain', text: 'buy milk\n' },
    ],
  },
  activity: { events: done, activityOpen: true },
  history: { events: done, historyOpen: true },
  files: { events: done, filesOpen: true },
}

writeFileSync(
  new URL('./states.json', import.meta.url),
  JSON.stringify({ states, chats, files, model }, null, 2) + '\n',
)
